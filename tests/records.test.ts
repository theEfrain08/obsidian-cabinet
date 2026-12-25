import { describe, expect, it } from 'vitest'

import {
  buildRecordFormView,
  buildSearchIndexEntry,
  compareNumericValues,
  computeFieldProtectionStatus,
  countFieldReferences,
  countTemplateReferences,
  DirectoryLanguageSchema,
  FIELD_KIND_SPECS,
  formatNumericValue,
  generateRecordId,
  getCompiledSchema,
  getTableCellValue,
  hasRawFieldReference,
  isRecordWritable,
  matchesSearchQuery,
  mergeTemplateEditIntoSchema,
  parseDirectorySettings,
  parseJsonConfig,
  parseSchemaConfig,
  parseViewsConfig,
  RECORD_TYPE,
  RECORD_VERSION,
  resolveTableColumns,
  resolveTemplateFields,
  validateFieldValue,
  validateRecordIdentity,
  validateRequiredFields,
  validateSchema
} from '@/records'
import type {
  ExactNumberValue,
  FieldKind,
  ParsedRecord,
  SchemaConfig,
  StoredFieldEntry
} from '@/records'

import { loadExampleSchema, loadExampleViews } from './fixtures/examples'

function exact(raw: string): ExactNumberValue {
  return { kind: 'exact-number', raw }
}

function makeRecord(overrides: Partial<ParsedRecord> = {}): ParsedRecord {
  const recordId = overrides.recordId ?? '7f3a9c2d84b64fe883dd64da052bad13'
  return {
    path: overrides.path ?? `records/${recordId.slice(0, 12)}.md`,
    recordId,
    recordType: overrides.recordType ?? RECORD_TYPE,
    recordVersion: overrides.recordVersion ?? RECORD_VERSION,
    templateId: overrides.templateId ?? 't2',
    fields: overrides.fields ?? {},
    unknownProperties: overrides.unknownProperties ?? {},
    localFields: overrides.localFields ?? [],
    issues: overrides.issues ?? []
  }
}

function cloneSchema(schema: SchemaConfig): SchemaConfig {
  return structuredClone(schema)
}

function assertNoBigInt(value: unknown, trail = 'root', seen = new WeakSet<object>()): void {
  expect(typeof value, `Unexpected bigint at ${trail}`).not.toBe('bigint')
  if (typeof value !== 'object' || value === null) return
  if (seen.has(value)) return
  seen.add(value)
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertNoBigInt(value[i], `${trail}[${i}]`, seen)
    }
    return
  }
  for (const [key, entry] of Object.entries(value)) {
    assertNoBigInt(entry, `${trail}.${key}`, seen)
  }
}

const ALL_FIELD_KINDS: readonly FieldKind[] = [
  'text',
  'number',
  'url',
  'platform',
  'email',
  'phone',
  'choice',
  'boolean',
  'date',
  'password',
  'totp'
]

describe('example configs', () => {
  it('loads and validates schema.json and views.json fixtures', () => {
    const schema = loadExampleSchema()
    const views = loadExampleViews()

    expect(schema.format).toBe('template-records')
    expect(schema.version).toBe(1)
    expect(validateSchema(schema)).toEqual([])

    expect(views.version).toBe(1)
    expect(views.defaultView).toBe('v1')
    expect(views.views).toHaveLength(1)
    const view = views.views[0]
    expect(view).toBeDefined()
    for (const templateId of view?.templates ?? []) {
      expect(Object.hasOwn(schema.templates, templateId)).toBe(true)
    }
    for (const [templateId, layout] of Object.entries(view?.tables ?? {})) {
      const resolvedIds = new Set(
        resolveTemplateFields(schema, templateId).map((field) => field.fieldId)
      )
      for (const col of layout.columns) {
        expect(resolvedIds.has(col)).toBe(true)
      }
    }
    for (const col of view?.merged?.columns ?? []) {
      expect(Object.hasOwn(schema.fields, col)).toBe(true)
    }
  })
})

describe('FIELD_KIND_SPECS', () => {
  it('defines all 11 v1 field kinds with expected encryption and list metadata', () => {
    expect(Object.keys(FIELD_KIND_SPECS).toSorted()).toEqual(ALL_FIELD_KINDS.toSorted())

    for (const kind of ALL_FIELD_KINDS) {
      const spec = FIELD_KIND_SPECS[kind]
      expect(spec.alwaysEncrypted).toBe(kind === 'password' || kind === 'totp')
      expect(spec.isEmpty(undefined)).toBe(true)
      expect(spec.isEmpty('')).toBe(true)
      expect(spec.isEmpty('   ')).toBe(true)
      expect(spec.isEmpty([])).toBe(true)
    }

    expect(FIELD_KIND_SPECS.platform.listKind).toBe('platform')
    expect(FIELD_KIND_SPECS.choice.listKind).toBe('choice')
    expect(FIELD_KIND_SPECS.phone.listKind).toBe('phone')
    expect(FIELD_KIND_SPECS.text.listKind).toBeUndefined()
    expect(FIELD_KIND_SPECS.password.listKind).toBeUndefined()
    expect(FIELD_KIND_SPECS.totp.listKind).toBeUndefined()

    expect(FIELD_KIND_SPECS.number.isEmpty(Number.NaN)).toBe(true)
    expect(FIELD_KIND_SPECS.number.isEmpty(Number.POSITIVE_INFINITY)).toBe(true)
    expect(FIELD_KIND_SPECS.password.toSearchStrings('secret')).toEqual([])
    expect(FIELD_KIND_SPECS.totp.toSearchStrings('123456')).toEqual([])
    expect(FIELD_KIND_SPECS.boolean.toSearchStrings(false)).toEqual([])
    expect(FIELD_KIND_SPECS.boolean.toSearchStrings(true)).toEqual([])
    expect(FIELD_KIND_SPECS.choice.toSearchStrings(['Production', 'Test'])).toEqual([
      'Production',
      'Test'
    ])
    expect(FIELD_KIND_SPECS.number.toSearchStrings(0)).toEqual(['0'])
    expect(FIELD_KIND_SPECS.number.toSearchStrings(-0)).toEqual(['0'])
    expect(FIELD_KIND_SPECS.number.toSearchStrings(exact('9007199254740993'))).toEqual([
      '9007199254740993'
    ])
  })

  it('treats 0 and false as non-empty valid values across all domain checks', () => {
    expect(FIELD_KIND_SPECS.number.isEmpty(0)).toBe(false)
    expect(FIELD_KIND_SPECS.number.isEmpty(-0)).toBe(false)
    expect(FIELD_KIND_SPECS.number.isEmpty(exact('0'))).toBe(false)
    expect(FIELD_KIND_SPECS.boolean.isEmpty(false)).toBe(false)
    expect(FIELD_KIND_SPECS.boolean.isEmpty(true)).toBe(false)

    const schema: SchemaConfig = {
      format: 'template-records',
      version: 1,
      options: {},
      lists: {},
      fields: {
        num: { name: 'Port', kind: 'number', property: 'port' },
        flag: { name: 'Enabled', kind: 'boolean', property: 'enabled' },
        oldNum: { name: 'Old count', kind: 'number', property: 'old_count' },
        oldFlag: { name: 'Old toggle', kind: 'boolean', property: 'old_flag' }
      },
      templates: {
        t_req: {
          name: 'Test Template',
          enabled: true,
          fields: [
            { id: 'num', required: true },
            { id: 'flag', required: true }
          ]
        }
      }
    }

    expect(validateRequiredFields(schema, 't_req', { num: 0, flag: false })).toEqual([])
    expect(validateRequiredFields(schema, 't_req', { num: undefined, flag: undefined })).toEqual([
      { fieldId: 'num', label: 'Port' },
      { fieldId: 'flag', label: 'Enabled' }
    ])

    const record = makeRecord({
      templateId: 't_req',
      fields: {
        num: { fieldId: 'num', state: 'public', value: 0 },
        flag: { fieldId: 'flag', state: 'public', value: false },
        oldNum: { fieldId: 'oldNum', state: 'public', value: 0 },
        oldFlag: { fieldId: 'oldFlag', state: 'public', value: false }
      }
    })

    const formView = buildRecordFormView(schema, record)
    assertNoBigInt(formView)
    expect(formView.removedFields.map((item) => item.fieldId)).toEqual(['oldNum', 'oldFlag'])
    expect(formView.removedFields[0]?.value).toBe(0)
    expect(formView.removedFields[1]?.value).toBe(false)
    expect(formView.removedFields.every((item) => item.status === 'public')).toBe(true)

    expect(countFieldReferences(schema, [record], 'oldNum')).toEqual({
      templateRefs: 0,
      recordRefs: 1,
      recordRefPaths: ['records/7f3a9c2d84b6.md'],
      scanComplete: true,
      unverifiablePaths: [],
      canDelete: false
    })
    expect(countFieldReferences(schema, [record], 'oldFlag')).toEqual({
      templateRefs: 0,
      recordRefs: 1,
      recordRefPaths: ['records/7f3a9c2d84b6.md'],
      scanComplete: true,
      unverifiablePaths: [],
      canDelete: false
    })
  })
})

describe('numeric and date comparisons', () => {
  it('orders exact integers, scientific notation, hex literals, and signed zero accurately', () => {
    const ordered = [
      exact('-9007199254740993'),
      -9007199254740991,
      0,
      443,
      9007199254740991,
      exact('9007199254740992'),
      exact('9007199254740993')
    ]

    for (let i = 0; i < ordered.length - 1; i += 1) {
      const left = ordered[i]
      const right = ordered[i + 1]
      if (left === undefined || right === undefined) continue
      expect(compareNumericValues(left, right)).toBe(-1)
      expect(compareNumericValues(right, left)).toBe(1)
      expect(compareNumericValues(left, left)).toBe(0)
    }

    expect(compareNumericValues(exact('9.007199254740993e15'), exact('9007199254740992'))).toBe(1)
    expect(compareNumericValues(exact('0xFF'), 255)).toBe(0)
    expect(compareNumericValues(-0, 0)).toBe(0)
    expect(formatNumericValue(-0)).toBe('0')
    expect(
      compareNumericValues(exact('0.123456789012345678901'), exact('0.123456789012345678902'))
    ).toBe(-1)

    const unsorted = [
      exact('9007199254740993'),
      443,
      exact('-9007199254740993'),
      0,
      exact('9007199254740992'),
      9007199254740991,
      -9007199254740991
    ]
    expect(unsorted.toSorted(compareNumericValues)).toEqual(ordered)
  })

  it('compares date instants across timezones and keeps empty values last', () => {
    expect(
      FIELD_KIND_SPECS.date.compareValues('2027-06-01 00:30 UTC+08:00', '2027-05-31 16:30 UTC')
    ).toBe(0)
    expect(
      FIELD_KIND_SPECS.date.compareValues('2027-06-01 00:29 UTC+08:00', '2027-05-31 16:30 UTC')
    ).toBe(-1)
    expect(
      FIELD_KIND_SPECS.date.compareValues('2027-06-01 00:31 UTC+08:00', '2027-05-31 16:30 UTC')
    ).toBe(1)
    expect(FIELD_KIND_SPECS.date.compareValues(undefined, '2027-06-01')).toBe(1)
    expect(FIELD_KIND_SPECS.date.compareValues('2027-06-01', undefined)).toBe(-1)
    expect(FIELD_KIND_SPECS.number.compareValues(undefined, 0)).toBe(1)
  })
})

describe('validateSchema', () => {
  it('detects duplicate template field, case-insensitive duplicate property, reserved property, record_enc_ prefix, and mismatched list kind', () => {
    const base = loadExampleSchema()
    const invalid: SchemaConfig = {
      ...base,
      fields: {
        ...base.fields,
        dupProp: { name: 'Duplicate property', kind: 'text', property: 'Platform' },
        reserved: { name: 'Reserved property', kind: 'text', property: 'record_id' },
        encPrefix: { name: 'Ciphertext prefix', kind: 'text', property: 'record_enc_custom' },
        wrongList: { name: 'Mismatched list', kind: 'choice', property: 'wrong_list', list: 'l1' }
      },
      templates: {
        ...base.templates,
        t1: {
          ...base.templates.t1!,
          fields: [...base.templates.t1!.fields, { id: 'p7' }]
        }
      }
    }

    const errors = validateSchema(invalid)
    const codes = errors.map((error) => error.code)

    expect(codes).toContain('duplicate-template-field')
    expect(codes).toContain('duplicate-property')
    expect(codes).toContain('reserved-property')
    expect(codes).toContain('encrypted-prefix-property')
    expect(codes).toContain('mismatched-list-kind')
  })
})

describe('Record identity, field values and presentation', () => {
  it('config edits keep stored values and removedFields includes only non-empty values', () => {
    const schema = cloneSchema(loadExampleSchema())
    const mutated: SchemaConfig = {
      ...schema,
      options: {
        ...schema.options,
        o1: { value: 'Aliyun' },
        o6: { value: 'Huawei Cloud' }
      },
      lists: {
        ...schema.lists,
        l2: {
          name: 'Cloud Providers',
          kind: 'platform',
          items: [{ id: 'o1', enabled: false }, { id: 'o5' }, { id: 'o6' }]
        }
      },
      fields: {
        ...schema.fields,
        p7: { ...schema.fields.p7!, name: 'Provider' },
        extraCount: { name: 'Count', kind: 'number', property: 'extra_count' },
        extraFlag: { name: 'Flag', kind: 'boolean', property: 'extra_flag' },
        extraSecret: { name: 'Old secret', kind: 'password' },
        extraEmpty: { name: 'Empty old field', kind: 'text', property: 'extra_empty' }
      },
      templates: {
        ...schema.templates,
        t2: {
          ...schema.templates.t2!,
          fields: schema.templates
            .t2!.fields.filter((usage) => usage.id !== 'e4')
            .map((usage) =>
              usage.id === 'p7' ? Object.assign({}, usage, { label: 'Provider' }) : usage
            )
        }
      }
    }

    const withValues = makeRecord({
      fields: {
        p7: { fieldId: 'p7', state: 'public', value: 'Aliyun' },
        e4: { fieldId: 'e4', state: 'public', value: ['Production'] },
        s3: { fieldId: 's3', state: 'encrypted', encrypted: '<ciphertext-placeholder>' },
        extraCount: { fieldId: 'extraCount', state: 'public', value: 0 },
        extraFlag: { fieldId: 'extraFlag', state: 'public', value: false },
        extraSecret: { fieldId: 'extraSecret', state: 'encrypted', encrypted: '<old-ciphertext>' },
        extraEmpty: { fieldId: 'extraEmpty', state: 'empty' }
      }
    })

    const view = buildRecordFormView(mutated, withValues)
    assertNoBigInt(view)
    expect(view.templateFields.find((field) => field.fieldId === 'p7')?.value).toBe('Aliyun')
    expect(view.templateFields.find((field) => field.fieldId === 'p7')?.label).toBe('Provider')
    expect(view.removedFields.map((field) => field.fieldId).toSorted()).toEqual(
      ['e4', 'extraCount', 'extraFlag', 'extraSecret'].toSorted()
    )

    const emptyRemoved = makeRecord({
      fields: {
        p7: { fieldId: 'p7', state: 'public', value: 'Aliyun' },
        e4: { fieldId: 'e4', state: 'public', value: [] },
        extraEmpty: { fieldId: 'extraEmpty', state: 'empty' }
      }
    })
    expect(buildRecordFormView(mutated, emptyRemoved).removedFields).toEqual([])
  })

  it('generateRecordId extends shortId beyond 12 characters on collision', () => {
    const bytes = Uint8Array.from([
      0x7f, 0x3a, 0x9c, 0x2d, 0x84, 0xb6, 0x4f, 0xe8, 0x83, 0xdd, 0x64, 0xda, 0x05, 0x2b, 0xad, 0x13
    ])
    const fullId = '7f3a9c2d84b64fe883dd64da052bad13'
    const fixed = () => bytes

    const first = generateRecordId(new Set(), fixed)
    expect(first).toEqual({ recordId: fullId, shortId: fullId.slice(0, 12) })

    const collidedOnce = generateRecordId(new Set([fullId.slice(0, 12)]), fixed)
    expect(collidedOnce).toEqual({ recordId: fullId, shortId: fullId.slice(0, 13) })

    const collidedTwice = generateRecordId(
      new Set([fullId.slice(0, 12), fullId.slice(0, 13)]),
      fixed
    )
    expect(collidedTwice).toEqual({ recordId: fullId, shortId: fullId.slice(0, 14) })

    const randomGenerated = generateRecordId()
    expect(randomGenerated.recordId).toMatch(/^[0-9a-f]{32}$/)
    expect(randomGenerated.shortId).toBe(randomGenerated.recordId.slice(0, 12))
  })

  it('resolveTableColumns handles merged aliases, same-name disambiguation, and removed fields', () => {
    const schema = cloneSchema(loadExampleSchema())

    const splitT1 = resolveTableColumns(schema, ['t1'], false)
    const splitT2 = resolveTableColumns(schema, ['t2'], false)
    expect(splitT1.find((col) => col.fieldId === 'p7')?.label).toBe('Platform')
    expect(splitT2.find((col) => col.fieldId === 'p7')?.label).toBe('Cloud Platform')

    const merged = resolveTableColumns(schema, ['t1', 't2'], true)
    const p7Cols = merged.filter((col) => col.fieldId === 'p7')
    expect(p7Cols).toHaveLength(1)
    expect(p7Cols[0]?.label).toBe('Platform')
    expect(p7Cols[0]?.aliases).toEqual([
      { templateId: 't1', templateName: 'Login Account', label: 'Platform' },
      { templateId: 't2', templateName: 'Access Key', label: 'Cloud Platform' }
    ])

    const withSameName: SchemaConfig = {
      ...schema,
      fields: {
        ...schema.fields,
        projA: { name: 'Project', kind: 'text', property: 'project_a' },
        projB: { name: 'Project', kind: 'text', property: 'project_b' }
      },
      templates: {
        ...schema.templates,
        t1: {
          ...schema.templates.t1!,
          fields: [...schema.templates.t1!.fields, { id: 'projA' }]
        },
        t2: {
          ...schema.templates.t2!,
          fields: [...schema.templates.t2!.fields, { id: 'projB' }]
        }
      }
    }
    const disambiguated = resolveTableColumns(withSameName, ['t1', 't2'], true)
    const projCols = disambiguated.filter((col) => col.label === 'Project')
    expect(projCols).toHaveLength(2)
    expect(projCols.map((col) => col.disambiguatedLabel)).toEqual([
      'Project（Login Account）',
      'Project（Access Key）'
    ])

    const withoutEnvInT2: SchemaConfig = {
      ...schema,
      templates: {
        ...schema.templates,
        t2: {
          ...schema.templates.t2!,
          fields: schema.templates.t2!.fields.filter((usage) => usage.id !== 'e4')
        }
      }
    }
    const record = makeRecord({
      fields: {
        e4: { fieldId: 'e4', state: 'public', value: ['Production'] }
      }
    })
    expect(getTableCellValue(withoutEnvInT2, record, 'e4')).toBeNull()
    expect(
      resolveTableColumns(withoutEnvInT2, ['t1', 't2'], true).some((col) => col.fieldId === 'e4')
    ).toBe(false)
  })

  it('matchesSearchQuery filters public/local fields, excludes encrypted/pending/conflict, and prevents cross-field concatenation', () => {
    const schema = cloneSchema(loadExampleSchema())
    const withPendingEnv: SchemaConfig = {
      ...schema,
      templates: {
        ...schema.templates,
        t2: {
          ...schema.templates.t2!,
          fields: schema.templates.t2!.fields.map((usage) =>
            usage.id === 'e4' ? Object.assign({}, usage, { protection: 'encrypted' }) : usage
          )
        }
      }
    }

    const demo001 = makeRecord({
      fields: {
        p7: { fieldId: 'p7', state: 'public', value: 'Aliyun' },
        a2: { fieldId: 'a2', state: 'public', value: 'DEMO-001' },
        e4: { fieldId: 'e4', state: 'public', value: ['Production'] },
        s3: { fieldId: 's3', state: 'encrypted', encrypted: 'CIPHER_SECRET_TOKEN' },
        n6: { fieldId: 'n6', state: 'public', value: 'Sample deployment' }
      },
      localFields: [
        { id: 'x9', name: 'Ticket ID', kind: 'text', value: 'OPS-42' },
        { id: 'x10', name: 'Internal code', kind: 'text', encrypted: 'LOCAL_CIPHER_TOKEN' }
      ]
    })

    const publicEntry = buildSearchIndexEntry(schema, demo001)
    assertNoBigInt(publicEntry)
    expect(matchesSearchQuery(publicEntry, 'Aliyun Production')).toBe(true)
    expect(matchesSearchQuery(publicEntry, 'Aliyun ops-42')).toBe(true)
    expect(matchesSearchQuery(publicEntry, 'OPS-42 Aliyun')).toBe(true)
    expect(matchesSearchQuery(publicEntry, 'Tencent Cloud Production')).toBe(false)
    expect(matchesSearchQuery(publicEntry, 'Ayun')).toBe(false)
    expect(matchesSearchQuery(publicEntry, 'CIPHER_SECRET_TOKEN')).toBe(false)
    expect(matchesSearchQuery(publicEntry, 'LOCAL_CIPHER_TOKEN')).toBe(false)
    expect(matchesSearchQuery(publicEntry, 'yunDEMO')).toBe(false)

    const pendingEntry = buildSearchIndexEntry(withPendingEnv, demo001)
    expect(matchesSearchQuery(pendingEntry, 'Production')).toBe(false)
    expect(getTableCellValue(withPendingEnv, demo001, 'e4')).toEqual({
      status: 'pending-encryption'
    })
  })

  it('choice field preserves stored array value when multiple changes from true to false', () => {
    const base = loadExampleSchema()
    const singleChoiceSchema: SchemaConfig = {
      ...base,
      fields: {
        ...base.fields,
        e4: { ...base.fields.e4!, multiple: false }
      }
    }
    const record = makeRecord({
      fields: {
        e4: { fieldId: 'e4', state: 'public', value: ['Production', 'Test'] }
      }
    })

    const formView = buildRecordFormView(singleChoiceSchema, record)
    const envField = formView.templateFields.find((field) => field.fieldId === 'e4')
    expect(envField?.multiple).toBe(false)
    expect(envField?.value).toEqual(['Production', 'Test'])
    expect(getTableCellValue(singleChoiceSchema, record, 'e4')).toEqual({
      status: 'public',
      value: ['Production', 'Test']
    })
  })

  it('template list override supersedes field default list', () => {
    const schema = loadExampleSchema()
    const t1Platform = resolveTemplateFields(schema, 't1').find((field) => field.fieldId === 'p7')
    const t2Platform = resolveTemplateFields(schema, 't2').find((field) => field.fieldId === 'p7')

    expect(t1Platform?.listId).toBe('l1')
    expect(t2Platform?.listId).toBe('l2')
  })

  it('enforces protection status transitions and 100-record remove-field reference counts', () => {
    const base = loadExampleSchema()
    const encryptedEnvSchema: SchemaConfig = {
      ...base,
      templates: {
        ...base.templates,
        t2: {
          ...base.templates.t2!,
          fields: base.templates.t2!.fields.map((usage) =>
            usage.id === 'e4'
              ? Object.assign({}, usage, { required: true, protection: 'encrypted' })
              : usage
          )
        }
      }
    }
    const removedEnvSchema: SchemaConfig = {
      ...base,
      templates: {
        ...base.templates,
        t2: {
          ...base.templates.t2!,
          fields: base.templates.t2!.fields.filter((usage) => usage.id !== 'e4')
        }
      }
    }

    const plainEntry: StoredFieldEntry = { fieldId: 'e4', state: 'public', value: ['Production'] }
    const encryptedEntry: StoredFieldEntry = {
      fieldId: 'e4',
      state: 'encrypted',
      encrypted: '<ciphertext-placeholder>'
    }
    const conflictEntry: StoredFieldEntry = {
      fieldId: 'e4',
      state: 'conflict',
      value: ['Production'],
      encrypted: '<ciphertext-placeholder>'
    }

    expect(computeFieldProtectionStatus(encryptedEnvSchema, 't2', 'e4', plainEntry)).toBe(
      'pending-encryption'
    )
    expect(computeFieldProtectionStatus(base, 't2', 'e4', encryptedEntry)).toBe('encrypted')
    expect(computeFieldProtectionStatus(removedEnvSchema, 't2', 'e4', encryptedEntry)).toBe(
      'encrypted'
    )
    expect(computeFieldProtectionStatus(base, 't2', 'e4', conflictEntry)).toBe('conflict')
    expect(computeFieldProtectionStatus(removedEnvSchema, 't2', 'e4', plainEntry)).toBe('public')

    const refSchema: SchemaConfig = {
      ...base,
      fields: {
        ...base.fields,
        legacy: { name: 'Ticket ID', kind: 'text', property: 'legacy_ticket' },
        unused: { name: 'Unused', kind: 'text', property: 'unused_prop' }
      }
    }

    const records: ParsedRecord[] = Array.from({ length: 100 }, (_, idx) => {
      const hex = idx.toString(16).padStart(32, '0')
      const hasLegacyValue = idx < 30
      const legacyEntry: StoredFieldEntry | undefined = !hasLegacyValue
        ? undefined
        : idx % 3 === 0
          ? { fieldId: 'legacy', state: 'public', value: 0 }
          : idx % 3 === 1
            ? { fieldId: 'legacy', state: 'public', value: false }
            : { fieldId: 'legacy', state: 'encrypted', encrypted: `<cipher-${idx}>` }

      return makeRecord({
        recordId: hex,
        fields: legacyEntry ? { legacy: legacyEntry } : {},
        localFields: [{ id: `loc-${idx}`, name: 'Unused', kind: 'text', value: `LOCAL-${idx}` }]
      })
    })

    expect(countFieldReferences(refSchema, records, 'legacy')).toEqual({
      templateRefs: 0,
      recordRefs: 30,
      recordRefPaths: ['records/000000000000.md'],
      scanComplete: true,
      unverifiablePaths: [],
      canDelete: false
    })
    expect(countFieldReferences(refSchema, records, 'unused')).toEqual({
      templateRefs: 0,
      recordRefs: 0,
      recordRefPaths: [],
      scanComplete: true,
      unverifiablePaths: [],
      canDelete: true
    })
    expect(countFieldReferences(refSchema, records, 'unused', { scanComplete: false })).toEqual({
      templateRefs: 0,
      recordRefs: 0,
      recordRefPaths: [],
      scanComplete: false,
      unverifiablePaths: [],
      canDelete: false
    })
    expect(countTemplateReferences(records, 't2', { scanComplete: false })).toEqual({
      recordRefs: 100,
      recordRefPaths: ['records/000000000000.md'],
      scanComplete: false,
      unverifiablePaths: [],
      canDelete: false
    })
  })
})

describe('Configuration structure and cross-reference validation', () => {
  it('validates schema structure before references for templates.t2.fields[2].required', () => {
    const valid = cloneSchema(loadExampleSchema())
    const t2Valid = valid.templates.t2
    if (!t2Valid) throw new Error('Missing template t2')
    const validFields = t2Valid.fields.map((usage, idx) =>
      idx === 2 ? Object.assign({}, usage, { required: false }) : usage
    )
    const validCandidate: SchemaConfig = {
      ...valid,
      templates: {
        ...valid.templates,
        t2: { ...t2Valid, fields: validFields }
      }
    }
    const okResult = parseSchemaConfig(validCandidate, '_config/schema.json')
    expect(okResult.ok).toBe(true)

    // String "false" PLUS a bad reference in t1 -> must stop at stage: 'structure' without running reference checks
    const invalidRaw: Record<string, unknown> = {
      ...validCandidate,
      templates: {
        ...validCandidate.templates,
        t1: {
          ...validCandidate.templates.t1,
          fields: [{ id: 'missing-field-ref' }]
        },
        t2: {
          ...t2Valid,
          fields: t2Valid.fields.map((usage, idx) =>
            idx === 2 ? Object.assign({}, usage, { required: 'false' }) : usage
          )
        }
      }
    }
    const badResult = parseSchemaConfig(invalidRaw, '_config/schema.json')
    if (badResult.ok) throw new Error('Expected schema parse failure for string required')
    expect(badResult.stage).toBe('structure')
    expect(badResult.file).toBe('_config/schema.json')
    expect(
      badResult.issues.some((issue) => issue.path.includes('templates.t2.fields[2].required'))
    ).toBe(true)
    expect(badResult.issues.some((issue) => issue.code === 'unknown-field')).toBe(false)
  })

  it('distinguishes unknown field kind (structure) from nonexistent field reference (reference) with zero TypeError', () => {
    const base = cloneSchema(loadExampleSchema())
    const p7 = base.fields.p7
    if (!p7) throw new Error('Missing field p7')
    const badKindRaw: Record<string, unknown> = {
      ...base,
      fields: {
        ...base.fields,
        p7: { ...p7, kind: 'unknown-kind' }
      }
    }
    const badKind = parseSchemaConfig(badKindRaw, '_config/schema.json')
    if (badKind.ok) throw new Error('Expected schema parse failure for unknown field kind')
    expect(badKind.stage).toBe('structure')
    expect(badKind.issues.some((issue) => issue.path.includes('fields.p7.kind'))).toBe(true)

    const t2 = base.templates.t2
    if (!t2) throw new Error('Missing template t2')
    const badRefIndex = t2.fields.length
    const badRefRaw: SchemaConfig = {
      ...base,
      templates: {
        ...base.templates,
        t2: {
          ...t2,
          fields: [...t2.fields, { id: 'nonexistent-field-id' }]
        }
      }
    }
    const badRef = parseSchemaConfig(badRefRaw, '_config/schema.json')
    if (badRef.ok) throw new Error('Expected schema parse failure for nonexistent field reference')
    expect(badRef.stage).toBe('reference')
    expect(
      badRef.issues.some(
        (issue) =>
          issue.code === 'unknown-field' &&
          issue.path.includes(`templates.t2.fields[${badRefIndex}].id`)
      )
    ).toBe(true)
  })

  it('validates DirectoryLanguageSchema strictly for auto, zh-CN, and en', () => {
    expect(DirectoryLanguageSchema.safeParse('auto').success).toBe(true)
    expect(DirectoryLanguageSchema.safeParse('zh-CN').success).toBe(true)
    expect(DirectoryLanguageSchema.safeParse('en').success).toBe(true)
    for (const invalid of ['zh', 'zh_CN', 'EN', 'fr', 'ja', '', null, undefined, 1]) {
      expect(
        DirectoryLanguageSchema.safeParse(invalid).success,
        `Expected DirectoryLanguageSchema to reject ${String(invalid)}`
      ).toBe(false)
    }
  })

  it('validates field values strictly per kind with structured codes and never echoes secret strings', () => {
    const secretSentinel = 'SUPER_SECRET_DO_NOT_ECHO_9876'

    expect(validateFieldValue('number', 0)).toEqual({ ok: true, value: 0 })
    expect(validateFieldValue('number', -42.5)).toEqual({ ok: true, value: -42.5 })
    expect(validateFieldValue('number', exact('9007199254740993'))).toEqual({
      ok: true,
      value: exact('9007199254740993')
    })
    for (const invalidNum of ['abc', '123', false]) {
      const res = validateFieldValue('number', invalidNum)
      expect(res, `Expected number to reject ${String(invalidNum)}`).toMatchObject({
        ok: false,
        code: 'invalid-number'
      })
    }
    for (const nonFinite of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const res = validateFieldValue('number', nonFinite)
      expect(res, `Expected number to reject ${String(nonFinite)}`).toMatchObject({
        ok: false,
        code: 'non-finite-number'
      })
    }
    for (const badExact of [
      { kind: 'exact-number', raw: 'not-a-number' },
      { kind: 'exact-number', raw: '123', extra: true }
    ]) {
      expect(validateFieldValue('number', badExact)).toMatchObject({
        ok: false,
        code: 'invalid-exact-number'
      })
    }
    const secretNumErr = validateFieldValue('number', secretSentinel)
    if (secretNumErr.ok) throw new Error('Expected number validation failure for secret string')
    expect(secretNumErr.code).toBe('invalid-number')
    expect(secretNumErr.detail).not.toContain(secretSentinel)

    expect(validateFieldValue('boolean', false)).toEqual({ ok: true, value: false })
    expect(validateFieldValue('boolean', true)).toEqual({ ok: true, value: true })
    expect(validateFieldValue('boolean', 'false')).toMatchObject({
      ok: false,
      code: 'invalid-boolean'
    })
    expect(validateFieldValue('boolean', 0)).toMatchObject({
      ok: false,
      code: 'invalid-boolean'
    })

    expect(validateFieldValue('choice', ['Production'])).toEqual({
      ok: true,
      value: ['Production']
    })
    expect(validateFieldValue('choice', 'Production')).toMatchObject({
      ok: false,
      code: 'invalid-choice'
    })
    expect(validateFieldValue('choice', ['Production', 42])).toMatchObject({
      ok: false,
      code: 'invalid-choice-item'
    })
    const secretChoiceErr = validateFieldValue('choice', secretSentinel)
    if (secretChoiceErr.ok) throw new Error('Expected choice validation failure for secret string')
    expect(secretChoiceErr.code).toBe('invalid-choice')
    expect(secretChoiceErr.detail).not.toContain(secretSentinel)

    const secretPwErr = validateFieldValue('password', [secretSentinel])
    if (secretPwErr.ok) throw new Error('Expected password validation failure for string array')
    expect(secretPwErr.code).toBe('invalid-string')
    expect(secretPwErr.detail).not.toContain(secretSentinel)
    expect(validateFieldValue('text', 123)).toMatchObject({
      ok: false,
      code: 'invalid-string'
    })
  })

  it('rejects invalid views.json, settings.json, and malformed JSON with structured paths', () => {
    const validViews = loadExampleViews()
    expect(parseViewsConfig(validViews, '_config/views.json').ok).toBe(true)

    const badViews = parseViewsConfig(
      {
        version: 1,
        defaultView: 'v1',
        views: [{ id: 'v1', name: 'Cloud Services', templates: 't1', tables: {} }]
      },
      '_config/views.json'
    )
    if (badViews.ok) throw new Error('Expected views validation failure')
    expect(badViews.stage).toBe('structure')
    expect(badViews.file).toBe('_config/views.json')
    expect(badViews.issues.some((issue) => issue.path.includes('views[0].templates'))).toBe(true)

    const badSettings = parseDirectorySettings(
      { version: 1, language: 'en', requireSystemAuth: 'false' },
      '_config/settings.json'
    )
    if (badSettings.ok) throw new Error('Expected settings validation failure')
    expect(badSettings.stage).toBe('structure')
    expect(badSettings.file).toBe('_config/settings.json')
    expect(badSettings.issues.some((issue) => issue.path.includes('requireSystemAuth'))).toBe(true)

    const badJson = parseJsonConfig('{oops', parseSchemaConfig, '_config/schema.json')
    if (badJson.ok) throw new Error('Expected JSON parse failure')
    expect(badJson.stage).toBe('json')
    expect(badJson.file).toBe('_config/schema.json')
  })
})

describe('Record ordering, identity and indexing', () => {
  it('orders mixed pure dates and timezone-aware timestamps identically across all 6 permutations', () => {
    const compare = FIELD_KIND_SPECS.date.compareValues
    const a = '2027-06-01 00:30 UTC+08:00' // 2027-05-31T16:30:00.000Z
    const b = '2027-06-01' // pure date string
    const c = '2027-05-31 23:00 UTC-08:00' // 2027-06-01T07:00:00.000Z
    const d = '2027-05-31 16:30 UTC' // same instant as a

    expect(compare(a, d)).toBe(0)
    expect(compare(a, b)).toBeLessThan(0)
    expect(compare(b, c)).toBeLessThan(0)
    expect(compare(a, c)).toBeLessThan(0)

    const permutations = [
      [a, b, c],
      [a, c, b],
      [b, a, c],
      [b, c, a],
      [c, a, b],
      [c, b, a]
    ]
    for (const perm of permutations) {
      expect(perm.toSorted(compare)).toEqual([a, b, c])
    }
  })

  it('validates record identity, blocks writes on invalid/missing-template records, and marks corrupt records unverifiable in reference counts', () => {
    const schema = cloneSchema(loadExampleSchema())
    const validRec = makeRecord({ templateId: 't2' })
    expect(validateRecordIdentity(validRec).ok).toBe(true)
    expect(isRecordWritable(validRec)).toBe(true)

    const badVersion = makeRecord({ recordVersion: 2 })
    expect(validateRecordIdentity(badVersion).ok).toBe(false)
    expect(isRecordWritable(badVersion)).toBe(false)

    const blankId = makeRecord({ recordId: '   ' })
    expect(validateRecordIdentity(blankId).ok).toBe(false)
    expect(isRecordWritable(blankId)).toBe(false)

    const missingTpl = makeRecord({
      issues: [{ kind: 'missing-template', message: 'Missing template' }]
    })
    expect(isRecordWritable(missingTpl)).toBe(false)

    const corruptYaml = makeRecord({
      path: 'records/corrupt.md',
      issues: [{ kind: 'invalid-frontmatter', fieldId: 'legacy', message: 'bad: [' }]
    })
    expect(isRecordWritable(corruptYaml)).toBe(false)
    expect(countFieldReferences(schema, [validRec, corruptYaml], 'unused')).toEqual({
      templateRefs: 0,
      recordRefs: 0,
      recordRefPaths: [],
      scanComplete: true,
      unverifiablePaths: ['records/corrupt.md'],
      canDelete: false
    })
    expect(countTemplateReferences([validRec, corruptYaml], 't1')).toEqual({
      recordRefs: 0,
      recordRefPaths: [],
      scanComplete: true,
      unverifiablePaths: ['records/corrupt.md'],
      canDelete: false
    })
  })

  it('caches CompiledSchema per reference, invalidates on new schema object, and pre-lowercases SearchIndexEntry', () => {
    const schemaA = cloneSchema(loadExampleSchema())
    const fieldsA1 = resolveTemplateFields(schemaA, 't2')
    const fieldsA2 = resolveTemplateFields(schemaA, 't2')
    expect(fieldsA1).toBe(fieldsA2)
    expect(getCompiledSchema(schemaA)).toBe(getCompiledSchema(schemaA))

    const schemaB: SchemaConfig = {
      ...schemaA,
      templates: {
        ...schemaA.templates,
        t2: {
          ...schemaA.templates.t2!,
          fields: schemaA.templates.t2!.fields.filter((f) => f.id !== 'n6')
        }
      }
    }
    expect(getCompiledSchema(schemaB)).not.toBe(getCompiledSchema(schemaA))
    expect(resolveTemplateFields(schemaB, 't2').length).toBe(fieldsA1.length - 1)

    const rec = makeRecord({
      templateId: 't2',
      fields: { p7: { fieldId: 'p7', state: 'public', value: 'AliCloud OPS' } }
    })
    const entry = buildSearchIndexEntry(schemaA, rec)
    expect(entry.loweredValues).toContain('alicloud ops')
    expect(matchesSearchQuery(entry, 'alicloud ops')).toBe(true)
    expect(matchesSearchQuery(entry, 'nonexistent')).toBe(false)
  })
})

describe('Field references and concurrent template changes', () => {
  it('counts valid false/0, type-mismatched historical values, corrupt record-data, and extra unverifiable paths', () => {
    const base = cloneSchema(loadExampleSchema())
    const schema: SchemaConfig = {
      ...base,
      fields: {
        ...base.fields,
        f_bool: { name: 'Flag', kind: 'boolean', property: 'flag' },
        f_num: { name: 'Count', kind: 'number', property: 'count' },
        f_choice: { name: 'Tags', kind: 'choice', property: 'tags' }
      }
    }
    const quotedBoolRec = makeRecord({
      path: 'records/bool-str.md',
      fields: { f_bool: { fieldId: 'f_bool', state: 'public', value: 'false' } }
    })
    const validBoolFalse = makeRecord({
      path: 'records/bool-false.md',
      fields: { f_bool: { fieldId: 'f_bool', state: 'public', value: false } }
    })
    const strOnNum = makeRecord({
      path: 'records/num-str.md',
      fields: { f_num: { fieldId: 'f_num', state: 'public', value: 'not-a-number' } }
    })
    const validNumZero = makeRecord({
      path: 'records/num-zero.md',
      fields: { f_num: { fieldId: 'f_num', state: 'public', value: 0 } }
    })
    const scalarOnChoice = makeRecord({
      path: 'records/choice-scalar.md',
      fields: { f_choice: { fieldId: 'f_choice', state: 'public', value: 'prod' } }
    })
    const corruptDataRec = makeRecord({
      path: 'records/corrupt-data.md',
      issues: [{ kind: 'corrupt-record-data', message: 'bad json' }]
    })

    expect(hasRawFieldReference(schema, quotedBoolRec.fields.f_bool)).toBe(true)
    expect(
      buildRecordFormView(schema, quotedBoolRec).removedFields.map((f) => f.fieldId)
    ).toContain('f_bool')
    expect(
      countFieldReferences(schema, [quotedBoolRec, validBoolFalse, corruptDataRec], 'f_bool', {
        extraUnverifiablePaths: ['records/unreadable.md']
      })
    ).toEqual({
      templateRefs: 0,
      recordRefs: 2,
      recordRefPaths: ['records/bool-false.md', 'records/bool-str.md'],
      scanComplete: true,
      unverifiablePaths: ['records/corrupt-data.md', 'records/unreadable.md'],
      canDelete: false
    })
    expect(countFieldReferences(schema, [strOnNum, validNumZero], 'f_num').recordRefPaths).toEqual([
      'records/num-str.md',
      'records/num-zero.md'
    ])
    expect(countFieldReferences(schema, [scalarOnChoice], 'f_choice').recordRefPaths).toEqual([
      'records/choice-scalar.md'
    ])
  })

  it('merges concurrent template protection, order, additions, deletions, and rejects conflicts', () => {
    const base = cloneSchema(loadExampleSchema())
    const t2Base = base.templates.t2!
    const draftRename: SchemaConfig = {
      ...base,
      templates: {
        ...base.templates,
        t2: { ...t2Base, name: 'JustName' }
      }
    }
    const latestTightened: SchemaConfig = {
      ...base,
      templates: {
        ...base.templates,
        t2: {
          ...t2Base,
          fields: t2Base.fields.map((f) =>
            f.id === 'p7' ? Object.assign({}, f, { protection: 'encrypted' as const }) : f
          )
        }
      }
    }
    const merged = mergeTemplateEditIntoSchema(base, latestTightened, draftRename, 't2')
    expect(merged.ok).toBe(true)
    if (!merged.ok) throw new Error('Expected clean 3-way merge')
    expect(merged.schema.templates.t2?.name).toBe('JustName')
    expect(merged.schema.templates.t2?.fields.find((f) => f.id === 'p7')?.protection).toBe(
      'encrypted'
    )

    // Draft reorders while latest adds a new field -> both preserved
    const [first, second, ...rest] = t2Base.fields
    if (!first || !second) throw new Error('Expected at least 2 fields in t2')
    const draftReorder: SchemaConfig = {
      ...base,
      templates: {
        ...base.templates,
        t2: { ...t2Base, fields: [second, first, ...rest] }
      }
    }
    const latestAdd: SchemaConfig = {
      ...base,
      fields: {
        ...base.fields,
        f_extra_latest: { name: 'Extra', kind: 'text', property: 'cb_extra_latest' }
      },
      templates: {
        ...base.templates,
        t2: { ...t2Base, fields: [...t2Base.fields, { id: 'f_extra_latest' }] }
      }
    }
    const mergedOrder = mergeTemplateEditIntoSchema(base, latestAdd, draftReorder, 't2')
    expect(mergedOrder.ok).toBe(true)
    if (!mergedOrder.ok) throw new Error('Expected order + add merge')
    const orderIds = mergedOrder.schema.templates.t2?.fields.map((f) => f.id) ?? []
    expect(orderIds.slice(0, 2)).toEqual([second.id, first.id])
    expect(orderIds).toContain('f_extra_latest')

    // Deleted template externally -> never resurrect
    const latestDeleted: SchemaConfig = { ...base, templates: { t1: base.templates.t1! } }
    expect(mergeTemplateEditIntoSchema(base, latestDeleted, draftRename, 't2').ok).toBe(false)

    // Same property changed differently -> conflict
    const draftPublic: SchemaConfig = {
      ...base,
      templates: {
        ...base.templates,
        t2: {
          ...t2Base,
          fields: t2Base.fields.map((f) =>
            f.id === 'p7' ? Object.assign({}, f, { protection: 'public' as const }) : f
          )
        }
      }
    }
    expect(mergeTemplateEditIntoSchema(base, latestTightened, draftPublic, 't2').ok).toBe(false)
  })
})

describe('Three-way merge of template field order', () => {
  const base = loadExampleSchema()
  const template = base.templates.t2!
  const a = template.fields[0]!.id
  const b = template.fields[1]!.id
  const c = template.fields[2]!.id
  function schema(ids: string[]): SchemaConfig {
    return {
      ...base,
      fields: {
        ...base.fields,
        x: { kind: 'text', name: 'X', property: 'extra_x' },
        y: { kind: 'text', name: 'Y', property: 'extra_y' }
      },
      templates: { ...base.templates, t2: { ...template, fields: ids.map((id) => ({ id })) } }
    }
  }
  it.each([
    { latest: [a, b, c], draft: ['x', a, b, c], expected: ['x', a, b, c] },
    { latest: [a, b, c], draft: [a, 'x', 'y', b, c], expected: [a, 'x', 'y', b, c] },
    { latest: [a, b, c], draft: [a, b, c, 'x'], expected: [a, b, c, 'x'] },
    { latest: [a, c], draft: [a, 'x', b, c], expected: [a, 'x', c] },
    { latest: ['x', a, b, c], draft: [a, 'y', b, c], expected: ['x', a, 'y', b, c] },
    { latest: [a, 'x', b, c], draft: [a, 'x', b, c], expected: [a, 'x', b, c] }
  ])('keeps insertions stable for $expected', ({ latest, draft, expected }) => {
    const merged = mergeTemplateEditIntoSchema(
      schema([a, b, c]),
      schema(latest),
      schema(draft),
      't2'
    )
    if (!merged.ok) throw new Error(merged.detail)
    expect(merged.schema.templates.t2?.fields.map((f) => f.id)).toEqual(expected)
    const repeated = mergeTemplateEditIntoSchema(
      schema([a, b, c]),
      merged.schema,
      schema(draft),
      't2'
    )
    expect(repeated).toEqual(merged)
  })
  it('rejects incompatible reorders and contradictory insertion anchors', () => {
    const original = schema([a, b, c])
    expect(
      mergeTemplateEditIntoSchema(original, schema([c, a, b]), schema([a, c, b]), 't2').ok
    ).toBe(false)
    expect(
      mergeTemplateEditIntoSchema(original, schema([b, a, c]), schema([a, 'x', b, c]), 't2').ok
    ).toBe(false)
  })
})
