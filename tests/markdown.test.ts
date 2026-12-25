import { describe, expect, it } from 'vitest'

import {
  applyRecordPatch,
  createRecordMarkdown,
  findRecordDataBlocks,
  parseRecordMarkdown,
  RecordConflictError,
  RecordCorruptError,
  RecordWriteError,
  splitMarkdownBlocks,
  StaleNoteError
} from '@/markdown'
import {
  compileRecordFormSubmission,
  createInitialRecordFormState,
  recordFormReducer
} from '@/record-form'
import {
  buildRecordFormView,
  buildSearchIndexEntry,
  compareNumericValues,
  createSingleFieldEncryptPatch,
  FieldValidationError,
  isExactNumberValue,
  parseNumberDraftInput,
  RECORD_TYPE,
  RECORD_VERSION
} from '@/records'
import type { ExactNumberValue, SchemaConfig } from '@/records'

import { loadExampleRecordMarkdown, loadExampleSchema } from './fixtures/examples'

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

function exact(raw: string): ExactNumberValue {
  return { kind: 'exact-number', raw }
}

function makeNumericSchema(base: SchemaConfig): SchemaConfig {
  const t2 = base.templates.t2
  if (!t2) throw new Error('Missing template t2')
  return {
    ...base,
    fields: {
      ...base.fields,
      port: { name: 'Port', kind: 'number', property: 'port' },
      identifier: { name: 'ID', kind: 'text', property: 'identifier' },
      safe_max: { name: 'Maximum safe integer', kind: 'number', property: 'safe_max' },
      safe_min: { name: 'Minimum safe integer', kind: 'number', property: 'safe_min' },
      first_unsafe: { name: 'First unsafe integer', kind: 'number', property: 'first_unsafe' },
      precise: { name: 'Exact integer', kind: 'number', property: 'precise' }
    },
    templates: {
      ...base.templates,
      t2: {
        ...t2,
        fields: [
          ...t2.fields,
          { id: 'port' },
          { id: 'identifier' },
          { id: 'safe_max' },
          { id: 'safe_min' },
          { id: 'first_unsafe' },
          { id: 'precise' }
        ]
      }
    }
  }
}

const NUMERIC_FIDELITY_NOTE = `---
record_type: record
record_id: "7f3a9c2d84b64fe883dd64da052bad13"
record_template: t2
record_version: 1
port: 443
identifier: "00123"
safe_max: 9007199254740991
safe_min: -9007199254740991
first_unsafe: 9007199254740992
precise: 9007199254740993
unknown:
  nested: [9007199254740993, -9007199254740993]
  original: 0xFF # Preserve this unknown property
  decimal: 0.123456789012345678901
  scientific: 9.007199254740993e15
record_enc_s3: "<ciphertext-placeholder>"
memo: "Before edit"
---

Keep this unrelated body text.

\`\`\`json
{"note": "unrelated json fence", "fake": "\`\`\`record-data"}
\`\`\`

\`\`\`record-data
{
  "local": [
    {"id":"x9","name":"Ticket ID","kind":"text","value":"OPS-42"}
  ]
}
\`\`\`
`

function captureError(fn: () => unknown): unknown {
  try {
    fn()
    return undefined
  } catch (error) {
    return error
  }
}

describe('Parsing Markdown records and preserving YAML values', () => {
  it('parses the Markdown fixture 7f3a9c2d84b6.md verbatim', () => {
    const schema = loadExampleSchema()
    const raw = loadExampleRecordMarkdown()
    const { record, snapshot } = parseRecordMarkdown(raw, schema, {
      path: 'records/7f3a9c2d84b6.md',
      mtime: 100
    })

    expect(record.recordType).toBe(RECORD_TYPE)
    expect(record.recordVersion).toBe(RECORD_VERSION)
    expect(typeof record.recordVersion).toBe('number')
    expect(record.recordId).toBe('7f3a9c2d84b64fe883dd64da052bad13')
    expect(record.templateId).toBe('t2')
    expect(record.issues).toEqual([])
    expect(record.unknownProperties).toEqual({})
    expect(record.fields.p7).toEqual({ fieldId: 'p7', state: 'public', value: 'Aliyun' })
    expect(record.fields.a2).toEqual({ fieldId: 'a2', state: 'public', value: 'DEMO-001' })
    expect(record.fields.e4).toEqual({ fieldId: 'e4', state: 'public', value: ['Production'] })
    expect(record.fields.d5).toEqual({ fieldId: 'd5', state: 'public', value: '2027-06-01' })
    expect(record.fields.s3).toEqual({
      fieldId: 's3',
      state: 'encrypted',
      encrypted: '<ciphertext-placeholder>'
    })
    expect(record.fields.n6).toEqual({ fieldId: 'n6', state: 'public', value: 'Sample deployment' })
    expect(record.localFields).toEqual([
      { id: 'x9', name: 'Ticket ID', kind: 'text', value: 'OPS-42' }
    ])
    expect(snapshot.encryptedValues).toEqual({ s3: '<ciphertext-placeholder>' })
    expect(snapshot.localEncryptedValues).toEqual({})
    expect(snapshot.rawContent).toBe(raw)
    assertNoBigInt(record)
    assertNoBigInt(snapshot)
  })

  it('preserves safe numbers, exact unsafe integers, quoted strings, unknown literals, and zero bigint across boundaries', () => {
    const schema = makeNumericSchema(loadExampleSchema())
    const { record, snapshot } = parseRecordMarkdown(NUMERIC_FIDELITY_NOTE, schema, {
      path: 'records/7f3a9c2d84b6.md',
      mtime: 100
    })

    expect(record.issues).toEqual([])
    expect(record.recordVersion).toBe(1)
    expect(typeof record.recordVersion).toBe('number')
    expect(record.fields.port?.value).toBe(443)
    expect(record.fields.safe_max?.value).toBe(9007199254740991)
    expect(record.fields.safe_min?.value).toBe(-9007199254740991)
    expect(record.fields.identifier?.value).toBe('00123')
    expect(typeof record.fields.identifier?.value).toBe('string')
    expect(record.fields.first_unsafe?.value).toEqual(exact('9007199254740992'))
    expect(record.fields.precise?.value).toEqual(exact('9007199254740993'))
    expect(record.unknownProperties.unknown).toEqual({
      nested: [exact('9007199254740993'), exact('-9007199254740993')],
      original: exact('0xFF'),
      decimal: exact('0.123456789012345678901'),
      scientific: exact('9.007199254740993e15')
    })

    const formView = buildRecordFormView(schema, record)
    const searchEntry = buildSearchIndexEntry(schema, record)

    assertNoBigInt(record)
    assertNoBigInt(snapshot)
    assertNoBigInt(formView)
    assertNoBigInt(searchEntry)
    expect(() => JSON.stringify(record)).not.toThrow()
    expect(JSON.parse(JSON.stringify(record))).toEqual(record)

    const beforeBlocks = splitMarkdownBlocks(NUMERIC_FIDELITY_NOTE)
    const updated = applyRecordPatch({
      currentContent: NUMERIC_FIDELITY_NOTE,
      currentMtime: 100,
      snapshot,
      schema,
      patch: { fields: { n6: { op: 'set', value: 'After edit' } } }
    })

    expect(updated.changed).toBe(true)
    const afterBlocks = splitMarkdownBlocks(updated.content)
    expect(afterBlocks.bodyRaw).toBe(beforeBlocks.bodyRaw)
    expect(afterBlocks.frontmatterRaw).toContain('memo: "After edit"')
    expect(afterBlocks.frontmatterRaw).not.toContain('memo: "Before edit"')
    expect(afterBlocks.frontmatterRaw).not.toContain('!')
    expect(afterBlocks.frontmatterRaw).not.toContain('exact-number')
    expect(afterBlocks.frontmatterRaw).not.toContain('kind:')

    for (const token of [
      '9007199254740991',
      '-9007199254740991',
      '9007199254740992',
      'precise: 9007199254740993',
      '9007199254740993',
      '-9007199254740993',
      '0xFF',
      '# Preserve this unknown property',
      '0.123456789012345678901',
      '9.007199254740993e15',
      'identifier: "00123"',
      'record_enc_s3: "<ciphertext-placeholder>"',
      'nested: [9007199254740993, -9007199254740993]'
    ]) {
      expect(afterBlocks.frontmatterRaw).toContain(token)
    }
  })
})

describe('applyRecordPatch block-scoped updates', () => {
  it('edits only localFields while keeping frontmatter byte-for-byte identical and preserving unrelated json fence', () => {
    const schema = makeNumericSchema(loadExampleSchema())
    const initial = parseRecordMarkdown(NUMERIC_FIDELITY_NOTE, schema, {
      path: 'records/7f3a9c2d84b6.md',
      mtime: 100
    })
    const initialBlocks = splitMarkdownBlocks(NUMERIC_FIDELITY_NOTE)

    const updated = applyRecordPatch({
      currentContent: NUMERIC_FIDELITY_NOTE,
      currentMtime: 100,
      snapshot: initial.snapshot,
      schema,
      patch: {
        local: [
          { op: 'upsert', entry: { id: 'x9', name: 'Ticket ID', kind: 'text', value: 'OPS-43' } },
          {
            op: 'upsert',
            entry: { id: 'x10', name: 'Contact', kind: 'text', value: 'On-call team' }
          }
        ]
      }
    })
    const updatedBlocks = splitMarkdownBlocks(updated.content)
    expect(updated.changed).toBe(true)
    expect(updatedBlocks.frontmatterRaw).toBe(initialBlocks.frontmatterRaw)
    expect(updated.content).toContain('{"note": "unrelated json fence", "fake": "```record-data"}')
    expect(updated.content).toContain('Keep this unrelated body text.')
    expect(updated.record.localFields).toEqual([
      { id: 'x9', name: 'Ticket ID', kind: 'text', value: 'OPS-43' },
      { id: 'x10', name: 'Contact', kind: 'text', value: 'On-call team' }
    ])

    const emptied = applyRecordPatch({
      currentContent: updated.content,
      currentMtime: 100,
      snapshot: updated.snapshot,
      schema,
      patch: {
        local: [
          { op: 'remove', id: 'x9' },
          { op: 'remove', id: 'x10' }
        ]
      }
    })
    expect(emptied.changed).toBe(true)
    expect(splitMarkdownBlocks(emptied.content).frontmatterRaw).toBe(initialBlocks.frontmatterRaw)
    expect(findRecordDataBlocks(splitMarkdownBlocks(emptied.content).bodyRaw)).toEqual([])
    expect(emptied.content).toContain('Keep this unrelated body text.')
    expect(emptied.content).toContain('{"note": "unrelated json fence", "fake": "```record-data"}')
    expect(emptied.record.localFields).toEqual([])
  })

  it('edits both YAML and localFields atomically while preserving untouched fields, ciphertexts, unknown props, and prose', () => {
    const schema = makeNumericSchema(loadExampleSchema())
    const initial = parseRecordMarkdown(NUMERIC_FIDELITY_NOTE, schema, {
      path: 'records/7f3a9c2d84b6.md',
      mtime: 100
    })

    const updated = applyRecordPatch({
      currentContent: NUMERIC_FIDELITY_NOTE,
      currentMtime: 100,
      snapshot: initial.snapshot,
      schema,
      patch: {
        fields: { n6: { op: 'set', value: 'Updated together' } },
        local: [
          { op: 'upsert', entry: { id: 'x9', name: 'Ticket ID', kind: 'text', value: 'OPS-99' } }
        ]
      }
    })

    expect(updated.changed).toBe(true)
    expect(updated.content).toContain('memo: "Updated together"')
    expect(updated.content).toContain('original: 0xFF # Preserve this unknown property')
    expect(updated.content).toContain('record_enc_s3: "<ciphertext-placeholder>"')
    expect(updated.content).toContain('identifier: "00123"')
    expect(updated.content).toContain('OPS-99')
    expect(updated.content).toContain('Keep this unrelated body text.')
    expect(updated.content).toContain('{"note": "unrelated json fence", "fake": "```record-data"}')
  })

  it('returns changed: false and exact original string for a no-op patch', () => {
    const schema = loadExampleSchema()
    const raw = loadExampleRecordMarkdown()
    const initial = parseRecordMarkdown(raw, schema, { path: 'records/7f3a9c2d84b6.md', mtime: 10 })

    const result = applyRecordPatch({
      currentContent: raw,
      currentMtime: 10,
      snapshot: initial.snapshot,
      schema,
      patch: {
        fields: { n6: { op: 'set', value: 'Sample deployment' } },
        local: [
          { op: 'upsert', entry: { id: 'x9', name: 'Ticket ID', kind: 'text', value: 'OPS-42' } }
        ]
      }
    })

    expect(result.changed).toBe(false)
    expect(result.content).toBe(raw)
  })
})

describe('protection guards, stale checks, corrupt record-data, creation, and CRLF', () => {
  it('swaps plaintext to ciphertext atomically and refuses overwrites on conflict or already-encrypted fields', () => {
    const schema = loadExampleSchema()
    const raw = loadExampleRecordMarkdown()
    const initial = parseRecordMarkdown(raw, schema, { path: 'records/7f3a9c2d84b6.md', mtime: 1 })
    const initialBlocks = splitMarkdownBlocks(raw)

    const encrypted = applyRecordPatch({
      currentContent: raw,
      currentMtime: 1,
      snapshot: initial.snapshot,
      schema,
      patch: createSingleFieldEncryptPatch('e4', '<environment-ciphertext>')
    })

    expect(encrypted.changed).toBe(true)
    expect(splitMarkdownBlocks(encrypted.content).bodyRaw).toBe(initialBlocks.bodyRaw)
    expect(encrypted.content).toContain('record_enc_e4: "<environment-ciphertext>"')
    expect(encrypted.content).not.toContain('\nenvironment:')
    expect(encrypted.content).toContain('record_enc_s3: "<ciphertext-placeholder>"')
    expect(encrypted.content).toContain('platform: "Aliyun"')
    expect(encrypted.record.fields.e4).toEqual({
      fieldId: 'e4',
      state: 'encrypted',
      encrypted: '<environment-ciphertext>'
    })

    // Plain set refused even though template t2 keeps e4 public
    expect(() =>
      applyRecordPatch({
        currentContent: encrypted.content,
        currentMtime: 1,
        snapshot: encrypted.snapshot,
        schema,
        patch: { fields: { e4: { op: 'set', value: ['Test'] } } }
      })
    ).toThrow(RecordConflictError)

    // Manual single-field encryption refused when already encrypted
    expect(() =>
      applyRecordPatch({
        currentContent: encrypted.content,
        currentMtime: 1,
        snapshot: encrypted.snapshot,
        schema,
        patch: createSingleFieldEncryptPatch('e4', '<replacement-ciphertext>')
      })
    ).toThrow(RecordConflictError)

    // Manual single-field encryption refused when field is empty
    const emptyEnvNote = raw.replace('environment: ["Production"]\n', '')
    const emptyEnvParsed = parseRecordMarkdown(emptyEnvNote, schema, {
      path: 'records/7f3a9c2d84b6.md',
      mtime: 1
    })
    expect(() =>
      applyRecordPatch({
        currentContent: emptyEnvNote,
        currentMtime: 1,
        snapshot: emptyEnvParsed.snapshot,
        schema,
        patch: createSingleFieldEncryptPatch('e4', '<empty-field-ciphertext>')
      })
    ).toThrow(RecordConflictError)

    // Regular set-encrypted (without expectState) still allows updating an already-encrypted value
    const rotated = applyRecordPatch({
      currentContent: encrypted.content,
      currentMtime: 1,
      snapshot: encrypted.snapshot,
      schema,
      patch: { fields: { e4: { op: 'set-encrypted', ciphertext: '<updated-ciphertext>' } } }
    })
    expect(rotated.changed).toBe(true)
    expect(rotated.record.fields.e4).toEqual({
      fieldId: 'e4',
      state: 'encrypted',
      encrypted: '<updated-ciphertext>'
    })

    // Manual single-field encryption refused when in conflict
    const conflictNote = raw.replace(
      'environment: ["Production"]\n',
      'environment: ["Production"]\nrecord_enc_e4: "<conflicting-ciphertext>"\n'
    )
    const conflictParsed = parseRecordMarkdown(conflictNote, schema, {
      path: 'records/7f3a9c2d84b6.md',
      mtime: 1
    })
    expect(conflictParsed.record.issues.some((issue) => issue.kind === 'field-conflict')).toBe(true)
    expect(() =>
      applyRecordPatch({
        currentContent: conflictNote,
        currentMtime: 1,
        snapshot: conflictParsed.snapshot,
        schema,
        patch: createSingleFieldEncryptPatch('e4', '<new-ciphertext>')
      })
    ).toThrow(RecordConflictError)
  })

  it('throws StaleNoteError for mtime, content, identity, template, and ciphertext changes', () => {
    const schema = loadExampleSchema()
    const raw = loadExampleRecordMarkdown()
    const { snapshot } = parseRecordMarkdown(raw, schema, {
      path: 'records/7f3a9c2d84b6.md',
      mtime: 100
    })
    const patch = { fields: { n6: { op: 'set' as const, value: 'New memo' } } }

    const cases: readonly {
      readonly reason: StaleNoteError['reason']
      readonly run: () => unknown
    }[] = [
      {
        reason: 'mtime-changed',
        run: () =>
          applyRecordPatch({ currentContent: raw, currentMtime: 101, snapshot, schema, patch })
      },
      {
        reason: 'content-changed',
        run: () =>
          applyRecordPatch({
            currentContent: raw.replace('Sample deployment', 'External edit'),
            currentMtime: 100,
            snapshot,
            schema,
            patch
          })
      },
      {
        reason: 'identity-changed',
        run: () =>
          applyRecordPatch({
            currentContent: raw.replace(
              '7f3a9c2d84b64fe883dd64da052bad13',
              '00000000000000000000000000000000'
            ),
            currentMtime: 100,
            snapshot,
            schema,
            patch
          })
      },
      {
        reason: 'template-changed',
        run: () =>
          applyRecordPatch({
            currentContent: raw.replace('record_template: t2', 'record_template: t1'),
            currentMtime: 100,
            snapshot,
            schema,
            patch
          })
      },
      {
        reason: 'ciphertext-changed',
        run: () =>
          applyRecordPatch({
            currentContent: raw.replace('<ciphertext-placeholder>', '<external-ciphertext>'),
            currentMtime: 100,
            snapshot,
            schema,
            patch
          })
      }
    ]

    for (const testCase of cases) {
      const error = captureError(testCase.run)
      expect(error).toBeInstanceOf(StaleNoteError)
      expect(error).toMatchObject({ reason: testCase.reason })
    }
  })

  it('flags corrupt and duplicate record-data, preserves corrupt body on YAML edit, and rejects local edits', () => {
    const schema = loadExampleSchema()
    const baseFrontmatter = loadExampleRecordMarkdown().split('```record-data')[0] ?? ''
    const corrupt = `${baseFrontmatter}\`\`\`record-data\n{invalid json\n\`\`\`\n`
    const parsedCorrupt = parseRecordMarkdown(corrupt, schema, { path: 'records/corrupt.md' })

    expect(parsedCorrupt.record.issues.some((issue) => issue.kind === 'corrupt-record-data')).toBe(
      true
    )

    const yamlOnly = applyRecordPatch({
      currentContent: corrupt,
      snapshot: parsedCorrupt.snapshot,
      schema,
      patch: { fields: { n6: { op: 'set', value: 'Memo only' } } }
    })
    expect(splitMarkdownBlocks(yamlOnly.content).bodyRaw).toBe(splitMarkdownBlocks(corrupt).bodyRaw)
    expect(() =>
      applyRecordPatch({
        currentContent: corrupt,
        snapshot: parsedCorrupt.snapshot,
        schema,
        patch: {
          local: [{ op: 'upsert', entry: { id: 'x9', name: 'Ticket', kind: 'text', value: '1' } }]
        }
      })
    ).toThrow(RecordCorruptError)

    const duplicate =
      `${baseFrontmatter}\`\`\`record-data\n{"local":[]}\n\`\`\`\n\n` +
      `\`\`\`record-data\n{"local":[]}\n\`\`\`\n`
    const parsedDup = parseRecordMarkdown(duplicate, schema, { path: 'records/dup.md' })
    expect(parsedDup.record.issues.some((issue) => issue.kind === 'duplicate-record-data')).toBe(
      true
    )
    expect(() =>
      applyRecordPatch({
        currentContent: duplicate,
        snapshot: parsedDup.snapshot,
        schema,
        patch: { local: [{ op: 'remove', id: 'x9' }] }
      })
    ).toThrow(RecordCorruptError)
  })

  it('creates records with random IDs, enforces required (accepting 0/false), rejects plaintext secrets, and omits empty record-data', () => {
    const base = loadExampleSchema()
    const t2 = base.templates.t2
    if (!t2) throw new Error('Missing template t2')
    const schema: SchemaConfig = {
      ...base,
      fields: {
        ...base.fields,
        port: { name: 'Port', kind: 'number', property: 'port' },
        enabled: { name: 'Enabled', kind: 'boolean', property: 'enabled' }
      },
      templates: {
        ...base.templates,
        t2: {
          ...t2,
          fields: [...t2.fields, { id: 'port', required: true }, { id: 'enabled', required: true }]
        }
      }
    }

    const created = createRecordMarkdown({
      schema,
      templateId: 't2',
      values: { p7: 'Aliyun', port: 0, enabled: false },
      encryptedValues: { s3: '<initial-ciphertext>' }
    })

    expect(created.record.recordId).toMatch(/^[0-9a-f]{32}$/)
    expect(created.record.fields.port?.value).toBe(0)
    expect(created.record.fields.enabled?.value).toBe(false)
    expect(created.record.fields.s3).toEqual({
      fieldId: 's3',
      state: 'encrypted',
      encrypted: '<initial-ciphertext>'
    })
    expect(created.content).not.toContain('```record-data')
    expect(created.record.localFields).toEqual([])
    assertNoBigInt(created.record)

    expect(() =>
      createRecordMarkdown({
        schema,
        templateId: 't2',
        values: { p7: 'Aliyun', enabled: false },
        encryptedValues: { s3: '<initial-ciphertext>' }
      })
    ).toThrow(RecordWriteError)

    expect(() =>
      createRecordMarkdown({
        schema,
        templateId: 't2',
        values: { p7: 'Aliyun', port: 0, enabled: false, s3: 'plaintext-secret' }
      })
    ).toThrow(RecordConflictError)
  })

  it('preserves CRLF line endings across YAML-only and local-only edits', () => {
    const schema = loadExampleSchema()
    const crlf = loadExampleRecordMarkdown().replace(/\r?\n/g, '\r\n')
    const initial = parseRecordMarkdown(crlf, schema, { path: 'records/crlf.md', mtime: 5 })

    const yamlEdited = applyRecordPatch({
      currentContent: crlf,
      currentMtime: 5,
      snapshot: initial.snapshot,
      schema,
      patch: { fields: { n6: { op: 'set', value: 'CRLF memo' } } }
    })
    expect(yamlEdited.content).not.toMatch(/(?<!\r)\n/)
    expect(splitMarkdownBlocks(yamlEdited.content).bodyRaw).toBe(splitMarkdownBlocks(crlf).bodyRaw)

    const localEdited = applyRecordPatch({
      currentContent: yamlEdited.content,
      currentMtime: 5,
      snapshot: yamlEdited.snapshot,
      schema,
      patch: {
        local: [
          { op: 'upsert', entry: { id: 'x9', name: 'Ticket ID', kind: 'text', value: 'OPS-50' } }
        ]
      }
    })
    expect(localEdited.content).not.toMatch(/(?<!\r)\n/)
    expect(splitMarkdownBlocks(localEdited.content).frontmatterRaw).toBe(
      splitMarkdownBlocks(yamlEdited.content).frontmatterRaw
    )
  })
})

function makeValidationSchema(base: SchemaConfig): SchemaConfig {
  const t2 = base.templates.t2
  if (!t2) throw new Error('Missing template t2')
  return {
    ...base,
    fields: {
      ...base.fields,
      port: { name: 'Port', kind: 'number', property: 'port' },
      retries: { name: 'Retries', kind: 'number', property: 'retries' },
      enabled: { name: 'Enabled', kind: 'boolean', property: 'enabled' }
    },
    templates: {
      ...base.templates,
      t2: {
        ...t2,
        fields: [
          ...t2.fields,
          { id: 'port', required: true },
          { id: 'retries', required: false },
          { id: 'enabled', required: true }
        ]
      }
    }
  }
}

describe('Zod write-path validation and historical-value preservation', () => {
  it('accepts required number: 0 and boolean: false on both create and patch', () => {
    const schema = makeValidationSchema(loadExampleSchema())
    const created = createRecordMarkdown({
      schema,
      templateId: 't2',
      values: { p7: 'Aliyun', port: 0, enabled: false, n6: 'Initial memo' },
      encryptedValues: { s3: '<ciphertext-placeholder>' }
    })
    expect(created.record.fields.port?.value).toBe(0)
    expect(created.record.fields.enabled?.value).toBe(false)

    const patched = applyRecordPatch({
      currentContent: created.content,
      snapshot: created.snapshot,
      schema,
      patch: {
        fields: {
          port: { op: 'set', value: 0 },
          enabled: { op: 'set', value: false },
          n6: { op: 'set', value: 'Updated memo' }
        }
      }
    })
    expect(patched.record.fields.port?.value).toBe(0)
    expect(patched.record.fields.enabled?.value).toBe(false)
    expect(patched.record.fields.n6?.value).toBe('Updated memo')
  })

  it('rejects "abc" on required, optional, and local number fields and "false" on boolean without applying sibling memo edit', () => {
    const schema = makeValidationSchema(loadExampleSchema())
    const created = createRecordMarkdown({
      schema,
      templateId: 't2',
      values: { p7: 'Aliyun', port: 443, retries: 3, enabled: true, n6: 'Original memo' },
      encryptedValues: { s3: '<ciphertext-placeholder>' }
    })

    // createRecordMarkdown: required number, optional number, local number, boolean
    const createCases: readonly {
      readonly expectedFieldId: string
      readonly expectedPath: string
      readonly run: () => unknown
    }[] = [
      {
        expectedFieldId: 'port',
        expectedPath: 'fields.port',
        run: () =>
          createRecordMarkdown({
            schema,
            templateId: 't2',
            values: { port: 'abc', enabled: false },
            encryptedValues: { s3: '<ciphertext-placeholder>' }
          })
      },
      {
        expectedFieldId: 'retries',
        expectedPath: 'fields.retries',
        run: () =>
          createRecordMarkdown({
            schema,
            templateId: 't2',
            values: { port: 0, retries: 'abc', enabled: false },
            encryptedValues: { s3: '<ciphertext-placeholder>' }
          })
      },
      {
        expectedFieldId: 'loc_num',
        expectedPath: 'local[0].value',
        run: () =>
          createRecordMarkdown({
            schema,
            templateId: 't2',
            values: { port: 0, enabled: false },
            encryptedValues: { s3: '<ciphertext-placeholder>' },
            localFields: [{ id: 'loc_num', name: 'Temporary number', kind: 'number', value: 'abc' }]
          })
      },
      {
        expectedFieldId: 'enabled',
        expectedPath: 'fields.enabled',
        run: () =>
          createRecordMarkdown({
            schema,
            templateId: 't2',
            values: { port: 0, enabled: 'false' },
            encryptedValues: { s3: '<ciphertext-placeholder>' }
          })
      }
    ]
    for (const tc of createCases) {
      const err = captureError(tc.run)
      if (!(err instanceof FieldValidationError)) {
        throw new Error(`Expected FieldValidationError for ${tc.expectedFieldId}`)
      }
      expect(err.fieldId).toBe(tc.expectedFieldId)
      expect(err.path).toBe(tc.expectedPath)
      expect(err.message).toContain(tc.expectedPath)
    }

    // applyRecordPatch: sibling memo edit must NOT be written and invalid input is never treated as clear
    const patchCases: readonly {
      readonly expectedFieldId: string
      readonly expectedPath: string
      readonly run: () => unknown
    }[] = [
      {
        expectedFieldId: 'port',
        expectedPath: 'fields.port',
        run: () =>
          applyRecordPatch({
            currentContent: created.content,
            snapshot: created.snapshot,
            schema,
            patch: {
              fields: {
                n6: { op: 'set', value: 'Must not be written' },
                port: { op: 'set', value: 'abc' }
              }
            }
          })
      },
      {
        expectedFieldId: 'retries',
        expectedPath: 'fields.retries',
        run: () =>
          applyRecordPatch({
            currentContent: created.content,
            snapshot: created.snapshot,
            schema,
            patch: {
              fields: {
                n6: { op: 'set', value: 'Must not be written' },
                retries: { op: 'set', value: 'abc' }
              }
            }
          })
      },
      {
        expectedFieldId: 'loc_num',
        expectedPath: 'local[0].value',
        run: () =>
          applyRecordPatch({
            currentContent: created.content,
            snapshot: created.snapshot,
            schema,
            patch: {
              fields: { n6: { op: 'set', value: 'Must not be written' } },
              local: [
                {
                  op: 'upsert',
                  entry: { id: 'loc_num', name: 'Temporary number', kind: 'number', value: 'abc' }
                }
              ]
            }
          })
      },
      {
        expectedFieldId: 'enabled',
        expectedPath: 'fields.enabled',
        run: () =>
          applyRecordPatch({
            currentContent: created.content,
            snapshot: created.snapshot,
            schema,
            patch: {
              fields: {
                n6: { op: 'set', value: 'Must not be written' },
                enabled: { op: 'set', value: 'false' }
              }
            }
          })
      }
    ]
    for (const tc of patchCases) {
      const err = captureError(tc.run)
      if (!(err instanceof FieldValidationError)) {
        throw new Error(`Expected FieldValidationError for ${tc.expectedFieldId}`)
      }
      expect(err.fieldId).toBe(tc.expectedFieldId)
      expect(err.path).toBe(tc.expectedPath)
      expect(err.message).toContain(tc.expectedPath)
    }

    const reparsed = parseRecordMarkdown(created.content, schema, { path: created.record.path })
    expect(reparsed.record.fields.n6?.value).toBe('Original memo')
    expect(reparsed.record.fields.port?.value).toBe(443)
    expect(reparsed.record.fields.retries?.value).toBe(3)
    expect(reparsed.record.fields.enabled?.value).toBe(true)
  })

  it('preserves historical multi-choice, ciphertext, unknown props, and body when editing only memo after schema tightening', () => {
    const baseSchema = loadExampleSchema()
    const created = createRecordMarkdown({
      schema: baseSchema,
      templateId: 't2',
      values: { p7: 'Aliyun', e4: ['Production', 'Test'], n6: 'Old memo' },
      encryptedValues: { s3: '<original-ciphertext>' }
    })
    const noteWithExtras = created.content
      .replace('\n---\n', '\nextra_unknown:\n  raw_hex: 0xFF # Keep this comment\n---\n')
      .concat('\nThis paragraph stays unchanged.\n')

    const t2 = baseSchema.templates.t2
    const e4 = baseSchema.fields.e4
    const l3 = baseSchema.lists.l3
    if (!t2 || !e4 || !l3) throw new Error('Missing fixture entries in schema.json')

    const tightenedSchema: SchemaConfig = {
      ...baseSchema,
      lists: {
        ...baseSchema.lists,
        l3: {
          ...l3,
          items: l3.items.map((item) =>
            item.id === 'o3' ? Object.assign({}, item, { enabled: false }) : item
          )
        }
      },
      fields: {
        ...baseSchema.fields,
        e4: { ...e4, multiple: false },
        owner: { name: 'Owner', kind: 'text', property: 'owner' }
      },
      templates: {
        ...baseSchema.templates,
        t2: {
          ...t2,
          fields: [...t2.fields, { id: 'owner', required: true }]
        }
      }
    }

    const initial = parseRecordMarkdown(noteWithExtras, tightenedSchema, {
      path: 'records/history.md',
      mtime: 10
    })
    const beforeBody = splitMarkdownBlocks(noteWithExtras).bodyRaw

    const patched = applyRecordPatch({
      currentContent: noteWithExtras,
      currentMtime: 10,
      snapshot: initial.snapshot,
      schema: tightenedSchema,
      patch: { fields: { n6: { op: 'set', value: 'Memo only' } } }
    })

    expect(patched.record.fields.e4?.value).toEqual(['Production', 'Test'])
    expect(patched.record.fields.s3).toEqual({
      fieldId: 's3',
      state: 'encrypted',
      encrypted: '<original-ciphertext>'
    })
    expect(patched.record.fields.n6?.value).toBe('Memo only')
    expect(patched.content).toContain('raw_hex: 0xFF # Keep this comment')
    expect(patched.content).toContain('record_enc_s3: "<original-ciphertext>"')
    expect(splitMarkdownBlocks(patched.content).bodyRaw).toBe(beforeBody)

    // Creating a new record missing the newly required field still fails
    expect(() =>
      createRecordMarkdown({
        schema: tightenedSchema,
        templateId: 't2',
        values: { p7: 'Aliyun', e4: ['Test'], n6: 'Missing owner' },
        encryptedValues: { s3: '<new-ciphertext>' }
      })
    ).toThrow(RecordWriteError)
  })

  it('writes ExactNumberValue as an unquoted YAML integer scalar on create (never an object)', () => {
    const base = loadExampleSchema()
    const t2 = base.templates.t2
    if (!t2) throw new Error('Missing template t2')
    const schema: SchemaConfig = {
      ...base,
      fields: {
        ...base.fields,
        big_id: { name: 'Large integer', kind: 'number', property: 'big_id' }
      },
      templates: {
        ...base.templates,
        t2: { ...t2, fields: [...t2.fields, { id: 'big_id' }] }
      }
    }

    const created = createRecordMarkdown({
      schema,
      templateId: 't2',
      values: { p7: 'Aliyun', big_id: exact('9007199254740993') },
      encryptedValues: { s3: '<ciphertext>' }
    })

    const fm = splitMarkdownBlocks(created.content).frontmatterRaw
    expect(fm).toContain('big_id: 9007199254740993')
    expect(fm).not.toContain('exact-number')
    expect(fm).not.toContain('kind:')
    expect(created.record.fields.big_id?.value).toEqual(exact('9007199254740993'))
    assertNoBigInt(created.record)
    expect(() => JSON.stringify(created.record)).not.toThrow()
  })

  it('flags structurally invalid record-data JSON via RecordDataBlockSchema', () => {
    const schema = loadExampleSchema()
    const baseFrontmatter = loadExampleRecordMarkdown().split('```record-data')[0] ?? ''
    const badShape = `${baseFrontmatter}\`\`\`record-data\n{"local":[{"id":"x1","name":"Invalid type","kind":"unknown-kind","value":"v"}]}\n\`\`\`\n`
    const parsed = parseRecordMarkdown(badShape, schema, { path: 'records/bad-shape.md' })

    const issue = parsed.record.issues.find((item) => item.kind === 'corrupt-record-data')
    expect(issue).toBeDefined()
    expect(issue?.message).toContain('local[0].kind')
  })

  it('flags invalid-identity on unsupported version, missing record_id, or bad record_type and rejects YAML and local-only patches', () => {
    const schema = loadExampleSchema()
    const base = loadExampleRecordMarkdown()
    const cases = [
      { label: 'version 2', content: base.replace('record_version: 1', 'record_version: 2') },
      { label: 'missing record_id', content: base.replace(/^record_id:.*\r?\n/m, '') },
      {
        label: 'wrong record_type',
        content: base.replace('record_type: record', 'record_type: other')
      }
    ]

    for (const item of cases) {
      const parsed = parseRecordMarkdown(item.content, schema, {
        path: `records/${item.label}.md`
      })
      expect(
        parsed.record.issues.some((i) => i.kind === 'invalid-identity'),
        `Expected invalid-identity for ${item.label}`
      ).toBe(true)

      expect(() =>
        applyRecordPatch({
          currentContent: item.content,
          snapshot: parsed.snapshot,
          schema,
          patch: { fields: { n6: { op: 'set', value: 'blocked' } } }
        })
      ).toThrow(RecordCorruptError)

      expect(() =>
        applyRecordPatch({
          currentContent: item.content,
          snapshot: parsed.snapshot,
          schema,
          patch: {
            local: [
              { op: 'upsert', entry: { id: 'x_bypass', name: 'Bypass', kind: 'text', value: 'v' } }
            ]
          }
        })
      ).toThrow(RecordCorruptError)
    }

    const badYaml = base.replace('record_template: t2', 'record_template: t2\nbad: [')
    const badParsed = parseRecordMarkdown(badYaml, schema, { path: 'records/bad-yaml.md' })
    expect(badParsed.record.issues.some((i) => i.kind === 'invalid-frontmatter')).toBe(true)
    expect(() =>
      applyRecordPatch({
        currentContent: badYaml,
        snapshot: badParsed.snapshot,
        schema,
        patch: {
          local: [{ op: 'upsert', entry: { id: 'x_ok', name: 'Local', kind: 'text', value: 'v' } }]
        }
      })
    ).toThrow(RecordCorruptError)
  })

  it('preserves YAML numeric precision (.123 and !!float), record-data JSON extensions, blocks unclosed fences, and keeps combined conflicts atomic', () => {
    const schema = loadExampleSchema()
    const yamlSamples = [
      'leading_dot: .123456789012345678901',
      'tagged: !!float 0.123456789012345678901',
      'decimal: 0.123456789012345678901',
      'bigint_like: 123456789012345678901'
    ]
    const md = [
      '---',
      'record_type: record',
      'record_version: 1',
      'record_id: "7f3a9c2d84b64fe883dd64da052bad13"',
      'record_template: t2',
      'memo: "before"',
      ...yamlSamples,
      '---',
      '',
      '```record-data',
      '{',
      '  "future_root": 42,',
      '  "local": [',
      '    { "id": "x9", "name": "Ticket ID", "kind": "text", "value": "OPS-42", "future_nested": true }',
      '  ]',
      '}',
      '```',
      ''
    ].join('\n')

    const parsed = parseRecordMarkdown(md, schema, { path: 'records/p108.md' })
    expect(parsed.record.unknownProperties.leading_dot).toEqual({
      kind: 'exact-number',
      raw: '.123456789012345678901'
    })
    expect(parsed.record.unknownProperties.tagged).toEqual({
      kind: 'exact-number',
      raw: '0.123456789012345678901'
    })

    // 1. Memo-only patch preserves all 4 YAML numeric literals verbatim & leaves body untouched
    const memoPatched = applyRecordPatch({
      currentContent: md,
      snapshot: parsed.snapshot,
      schema,
      patch: { fields: { n6: { op: 'set', value: 'after' } } }
    })
    expect(memoPatched.changed).toBe(true)
    for (const line of yamlSamples) {
      expect(memoPatched.content).toContain(line)
    }
    expect(splitMarkdownBlocks(memoPatched.content).bodyRaw).toBe(splitMarkdownBlocks(md).bodyRaw)

    // 2. Local-only add preserves YAML byte-for-byte + future_root + future_nested
    const addedLocal = applyRecordPatch({
      currentContent: memoPatched.content,
      snapshot: memoPatched.snapshot,
      schema,
      patch: {
        local: [
          { op: 'upsert', entry: { id: 'x10', name: 'Region', kind: 'text', value: 'cn-hz' } }
        ]
      }
    })
    expect(splitMarkdownBlocks(addedLocal.content).frontmatterRaw).toBe(
      splitMarkdownBlocks(memoPatched.content).frontmatterRaw
    )
    const rawAfterAdd: unknown = JSON.parse(
      findRecordDataBlocks(splitMarkdownBlocks(addedLocal.content).bodyRaw)[0]?.content ?? '{}'
    )
    expect(rawAfterAdd).toMatchObject({
      future_root: 42,
      local: expect.arrayContaining([
        expect.objectContaining({ id: 'x9', future_nested: true }),
        expect.objectContaining({ id: 'x10', value: 'cn-hz' })
      ])
    })

    // 3. Rename & edit x9 preserves future_nested; remove last local keeps block because future_root exists
    const renamedLocal = applyRecordPatch({
      currentContent: addedLocal.content,
      snapshot: addedLocal.snapshot,
      schema,
      patch: {
        local: [
          { op: 'upsert', entry: { id: 'x9', name: 'Ticket', kind: 'text', value: 'OPS-99' } }
        ]
      }
    })
    const rawAfterRename: unknown = JSON.parse(
      findRecordDataBlocks(splitMarkdownBlocks(renamedLocal.content).bodyRaw)[0]?.content ?? '{}'
    )
    expect(rawAfterRename).toMatchObject({
      future_root: 42,
      local: expect.arrayContaining([
        { id: 'x9', name: 'Ticket', kind: 'text', value: 'OPS-99', future_nested: true }
      ])
    })

    const removedAll = applyRecordPatch({
      currentContent: renamedLocal.content,
      snapshot: renamedLocal.snapshot,
      schema,
      patch: {
        local: [
          { op: 'remove', id: 'x9' },
          { op: 'remove', id: 'x10' }
        ]
      }
    })
    const rawAfterRemove: unknown = JSON.parse(
      findRecordDataBlocks(splitMarkdownBlocks(removedAll.content).bodyRaw)[0]?.content ?? '{}'
    )
    expect(rawAfterRemove).toEqual({ future_root: 42, local: [] })

    // 4. Unclosed ```js and ~~~ fences block appending a new record-data block
    for (const fence of ['```js\nconst x = 1', '~~~yaml\na: 1']) {
      const unclosedMd = [
        '---',
        'record_type: record',
        'record_version: 1',
        'record_id: "7f3a9c2d84b64fe883dd64da052bad13"',
        'record_template: t2',
        'memo: "ok"',
        '---',
        '',
        fence
      ].join('\n')
      const unclosedParsed = parseRecordMarkdown(unclosedMd, schema, {
        path: 'records/unclosed.md'
      })
      expect(() =>
        applyRecordPatch({
          currentContent: unclosedMd,
          snapshot: unclosedParsed.snapshot,
          schema,
          patch: {
            local: [{ op: 'upsert', entry: { id: 'x1', name: 'New', kind: 'text', value: 'v' } }]
          }
        })
      ).toThrow(RecordCorruptError)
    }

    // 5. Combined YAML + local patch where local fails commits neither
    const unclosedWithMemo = [
      '---',
      'record_type: record',
      'record_version: 1',
      'record_id: "7f3a9c2d84b64fe883dd64da052bad13"',
      'record_template: t2',
      'memo: "stay-unchanged"',
      '---',
      '',
      '```js\nconst x = 1'
    ].join('\n')
    const combinedParsed = parseRecordMarkdown(unclosedWithMemo, schema, {
      path: 'records/combined.md'
    })
    expect(() =>
      applyRecordPatch({
        currentContent: unclosedWithMemo,
        snapshot: combinedParsed.snapshot,
        schema,
        patch: {
          fields: { n6: { op: 'set', value: 'must-not-commit' } },
          local: [{ op: 'upsert', entry: { id: 'x1', name: 'New', kind: 'text', value: 'v' } }]
        }
      })
    ).toThrow(RecordCorruptError)
  })

  it('preserves record-data root/item big integers & extensions and rejects duplicate local IDs', () => {
    const schema = loadExampleSchema()
    const baseFm = loadExampleRecordMarkdown().split('```record-data')[0] ?? ''
    const md = `${baseFm}\`\`\`record-data\n{\n  "future_root": 9007199254740993,\n  "local": [\n    { "id": "x1", "name": "Keep", "kind": "text", "value": "v1", "ext": 9007199254740993 },\n    { "id": "x2", "name": "EditMe", "kind": "text", "value": "v2", "nested": { "k": true } }\n  ]\n}\n\`\`\`\n`
    const parsed = parseRecordMarkdown(md, schema, { path: 'records/rd-bigint.md' })
    const edited = applyRecordPatch({
      currentContent: md,
      snapshot: parsed.snapshot,
      schema,
      patch: {
        local: [
          { op: 'upsert', entry: { id: 'x2', name: 'Edited', kind: 'text', value: 'v2-new' } }
        ]
      }
    })
    const blockText =
      findRecordDataBlocks(splitMarkdownBlocks(edited.content).bodyRaw)[0]?.content ?? ''
    expect(blockText).toContain('"future_root": 9007199254740993')
    expect(blockText).toContain('"ext": 9007199254740993')
    expect(blockText).toContain('"k": true')
    expect(blockText).toContain('"Edited"')

    // Deleting last local item preserves block if root extensions exist; removes block if none
    const delBoth = applyRecordPatch({
      currentContent: edited.content,
      snapshot: edited.snapshot,
      schema,
      patch: {
        local: [
          { op: 'remove', id: 'x1' },
          { op: 'remove', id: 'x2' }
        ]
      }
    })
    const delBothText =
      findRecordDataBlocks(splitMarkdownBlocks(delBoth.content).bodyRaw)[0]?.content ?? ''
    expect(delBothText).toContain('"future_root": 9007199254740993')
    expect(delBothText).toContain('"local": []')

    const cleanMd = `${baseFm}\`\`\`record-data\n{"local":[{"id":"x1","name":"Only","kind":"text","value":"v1"}]}\n\`\`\`\n`
    const cleanParsed = parseRecordMarkdown(cleanMd, schema, { path: 'records/rd-clean.md' })
    const delClean = applyRecordPatch({
      currentContent: cleanMd,
      snapshot: cleanParsed.snapshot,
      schema,
      patch: { local: [{ op: 'remove', id: 'x1' }] }
    })
    expect(findRecordDataBlocks(splitMarkdownBlocks(delClean.content).bodyRaw)).toHaveLength(0)

    // Duplicate local IDs rejected as corrupt-record-data with 0 writes
    const dupMd = `${baseFm}\`\`\`record-data\n{"local":[{"id":"dup","name":"A","kind":"text","value":"1"},{"id":"dup","name":"B","kind":"text","value":"2"}]}\n\`\`\`\n`
    const dupParsed = parseRecordMarkdown(dupMd, schema, { path: 'records/dup-local.md' })
    expect(dupParsed.record.issues.some((i) => i.kind === 'corrupt-record-data')).toBe(true)
    expect(() =>
      applyRecordPatch({
        currentContent: dupMd,
        snapshot: dupParsed.snapshot,
        schema,
        patch: {
          local: [{ op: 'upsert', entry: { id: 'x3', name: 'C', kind: 'text', value: '3' } }]
        }
      })
    ).toThrow(RecordCorruptError)
  })

  it('preserves untouched tagged/quoted/raw YAML numerics verbatim and round-trips legal numeric edits', () => {
    const base = loadExampleSchema()
    const t2 = base.templates.t2
    if (!t2) throw new Error('Missing template t2')
    const schema: SchemaConfig = {
      ...base,
      fields: {
        ...base.fields,
        f_num: { name: 'Num', kind: 'number', property: 'num' }
      },
      templates: {
        ...base.templates,
        t2: { ...t2, fields: [...t2.fields, { id: 'f_num' }] }
      }
    }

    // Sub-case A: untouched numeric scalar lines stay character-for-character identical
    const untouchedLines = [
      'num: !!float "0.123456789012345678901"',
      'num: 1.',
      'num: 1e20',
      'num: 1.5e-8',
      'num: 90071992547409931234567890',
      'num: !!int "9007199254740993"',
      "num: !!float '0.123456789012345678901'"
    ]
    for (const numLine of untouchedLines) {
      const md = [
        '---',
        'record_type: record',
        'record_version: 1',
        'record_id: "7f3a9c2d84b64fe883dd64da052bad13"',
        'record_template: t2',
        'memo: "Before"',
        numLine,
        '---',
        'Body line'
      ].join('\n')
      const parsed = parseRecordMarkdown(md, schema, { path: 'records/num-a.md' })
      const patched = applyRecordPatch({
        currentContent: md,
        snapshot: parsed.snapshot,
        schema,
        patch: { fields: { n6: { op: 'set', value: 'Changed' } } }
      })
      const afterLines = splitMarkdownBlocks(patched.content).frontmatterRaw.split('\n')
      expect(afterLines, `Expected verbatim preservation for ${numLine}`).toContain(numLine)
      expect(patched.record.fields.n6?.value).toBe('Changed')
    }

    // Sub-case B: 1.2300, 1.0, 0.50, 1e3, .5 parse, patch standalone/combined, create, and compare equal
    const startMd = [
      '---',
      'record_type: record',
      'record_version: 1',
      'record_id: "7f3a9c2d84b64fe883dd64da052bad13"',
      'record_template: t2',
      'memo: "Init"',
      'num: 5',
      '---',
      'Body'
    ].join('\n')
    const cases: readonly { readonly input: string; readonly expected: number }[] = [
      { input: '1.2300', expected: 1.23 },
      { input: '1.0', expected: 1 },
      { input: '0.50', expected: 0.5 },
      { input: '1e3', expected: 1000 },
      { input: '.5', expected: 0.5 }
    ]
    for (const item of cases) {
      const parsedDraft = parseNumberDraftInput(item.input)
      expect(parsedDraft.ok).toBe(true)
      if (!parsedDraft.ok) throw new Error(`Expected ${item.input} to parse`)
      const startParsed = parseRecordMarkdown(startMd, schema, { path: 'records/num-b.md' })
      const patched = applyRecordPatch({
        currentContent: startMd,
        snapshot: startParsed.snapshot,
        schema,
        patch: {
          fields: {
            f_num: { op: 'set', value: parsedDraft.value },
            n6: { op: 'set', value: `Memo ${item.input}` }
          }
        }
      })
      const actualVal = patched.record.fields.f_num?.value
      if (typeof actualVal !== 'number' && !isExactNumberValue(actualVal)) {
        throw new Error(`Expected numeric value for ${item.input}`)
      }
      expect(compareNumericValues(actualVal, item.expected)).toBe(0)
      const created = createRecordMarkdown({
        schema,
        templateId: 't2',
        values: { f_num: parsedDraft.value, n6: `Create ${item.input}` },
        encryptedValues: { s3: '<ciphertext>' }
      })
      const createdVal = created.record.fields.f_num?.value
      if (typeof createdVal !== 'number' && !isExactNumberValue(createdVal)) {
        throw new Error(`Expected numeric created value for ${item.input}`)
      }
      expect(compareNumericValues(createdVal, item.expected)).toBe(0)
    }

    // Genuine precision-loss detection stays strict (9007199254740993 !== 9007199254740992)
    expect(
      compareNumericValues({ kind: 'exact-number', raw: '9007199254740993' }, 9007199254740992)
    ).not.toBe(0)
    expect(
      compareNumericValues(
        { kind: 'exact-number', raw: '0.123456789012345678901' },
        0.12345678901234568
      )
    ).not.toBe(0)
  })
})

describe('Numeric precision in local fields and form edits', () => {
  const schema = makeNumericSchema(loadExampleSchema())
  const start =
    '---\nrecord_type: record\nrecord_version: 1\nrecord_id: "7f3a9c2d84b64fe883dd64da052bad13"\nrecord_template: t2\nmemo: Test\n'
  const numberPath = 'records/numbers.md'
  it.each([
    '9007199254740993',
    '-9007199254740993',
    '0.123456789012345678901',
    '1.234567890123456789e23',
    '1.2300e2'
  ])('preserves local number %s and extensions when renaming via the form', (raw) => {
    const md =
      start +
      '---\n```record-data\n{"local":[{"id":"x9","name":"big","kind":"number","value":' +
      raw +
      ',"extra":9007199254740995}]}\n```\n'
    const { record, snapshot } = parseRecordMarkdown(md, schema, { path: numberPath })
    const form = recordFormReducer(createInitialRecordFormState('edit', 't2', record), {
      type: 'update-local',
      id: 'x9',
      patch: { name: 'bigger' }
    })
    const compiled = compileRecordFormSubmission(form, schema, record)
    if (!compiled.ok || compiled.submission.mode !== 'edit') throw new Error('Expected local edit')
    const next = applyRecordPatch({
      currentContent: md,
      snapshot,
      schema,
      patch: { local: compiled.submission.publicLocalOps }
    })
    expect(next.record.localFields[0]?.name).toBe('bigger')
    expect(next.content).toContain('"value": ' + raw)
    expect(next.content).toContain('"extra": 9007199254740995')
    const value = next.record.localFields[0]?.value
    if (typeof value !== 'number' && !isExactNumberValue(value))
      throw new Error('Missing local number')
    expect(compareNumericValues(value, exact(raw))).toBe(0)
    const updated = '-90071992547409931234567890'
    const newForm = recordFormReducer(createInitialRecordFormState('edit', 't2', next.record), {
      type: 'update-local',
      id: 'x9',
      patch: { raw: updated }
    })
    const edited = compileRecordFormSubmission(newForm, schema, next.record)
    if (!edited.ok || edited.submission.mode !== 'edit') throw new Error('Expected numeric edit')
    const after = applyRecordPatch({
      currentContent: next.content,
      snapshot: next.snapshot,
      schema,
      patch: { local: edited.submission.publicLocalOps }
    })
    expect(after.record.localFields[0]?.value).toEqual(exact(updated))
    expect(after.content).toContain('"extra": 9007199254740995')
  })
  it('keeps numeric tokens and unknown properties attached to the original ID when moving an entry', () => {
    const md =
      start +
      '---\n```record-data\n{"local":[{"id":"x9","name":"Big","kind":"number","value":9007199254740993,"extra":42},{"id":"x8","name":"Small","kind":"number","value":0.50}]}\n```\n'
    const { record, snapshot } = parseRecordMarkdown(md, schema, { path: numberPath })
    const next = applyRecordPatch({
      currentContent: md,
      snapshot,
      schema,
      patch: {
        local: [
          { op: 'remove', id: 'x9' },
          { op: 'upsert', entry: { ...record.localFields[0]!, name: 'Moved' } }
        ]
      }
    })
    expect(next.record.localFields.map((f) => f.id)).toEqual(['x8', 'x9'])
    expect(next.content).toContain('"value": 0.50')
    expect(next.content).toMatch(/"name": "Moved"[^}]*"value": 9007199254740993[^}]*"extra": 42/)
  })
  it.each(['123456789012345678901.', '-123456789012345678901.', '+123456789012345678901.e-4'])(
    'keeps all significant digits in %s',
    (raw) => {
      const md = start + 'precise: ' + raw + '\n---\n'
      const { record, snapshot } = parseRecordMarkdown(md, schema, { path: numberPath })
      const value = record.fields.precise?.value
      expect(value).toEqual(exact(raw))
      expect(parseNumberDraftInput(raw)).toEqual({ ok: true, value: exact(raw) })
      expect(compareNumericValues(exact(raw), exact(raw.replace('.', '')))).toBe(0)
      const next = applyRecordPatch({
        currentContent: md,
        snapshot,
        schema,
        patch: { fields: { n6: { op: 'set', value: 'Other' } } }
      })
      expect(next.content).toContain('precise: ' + raw + '\n')
    }
  )
})

it.each(['template', 'removed', 'conflict', 'local-conflict'])(
  'quarantines unexpected plaintext TOTP in %s fields',
  (scope) => {
    const base = loadExampleSchema()
    const schema: SchemaConfig = {
      ...base,
      fields: { ...base.fields, otp: { name: 'OTP', kind: 'totp', property: 'otp' } },
      templates: {
        ...base.templates,
        t2: { ...base.templates.t2!, fields: scope === 'removed' ? [] : [{ id: 'otp' }] }
      }
    }
    const marker = 'DEMO_SYNTH_MARKER'
    const source =
      '---\nrecord_type: record\nrecord_version: 1\nrecord_id: "7f3a9c2d84b64fe883dd64da052bad13"\nrecord_template: t2\n' +
      (scope === 'local-conflict'
        ? '---\n```record-data\n{"local":[{"id":"x9","name":"OTP","kind":"totp","value":"' +
          marker +
          '","encrypted":"opaque"}]}\n```\n'
        : 'otp: ' +
          marker +
          '\n' +
          (scope === 'conflict' ? 'record_enc_otp: opaque\n' : '') +
          '---\n')
    const { record, snapshot } = parseRecordMarkdown(source, schema, { path: 'records/otp.md' })
    expect(record.issues.length).toBeGreaterThan(0)
    expect(
      JSON.stringify([
        record,
        buildRecordFormView(schema, record),
        buildSearchIndexEntry(schema, record)
      ]).includes(marker)
    ).toBe(false)
    expect(snapshot.rawContent === source).toBe(true)
  }
)
