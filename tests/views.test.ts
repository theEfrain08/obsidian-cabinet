import { describe, expect, it } from 'vitest'

import {
  createObsidianVaultIO,
  DirectoryViewsConflictError,
  initializeDataDirectory,
  saveDirectoryViews
} from '@/directory'
import { createRecordMarkdown } from '@/markdown'
import type { ParsedRecord, SchemaConfig, ViewsConfig } from '@/records'
import { SCHEMA_FORMAT, SCHEMA_VERSION } from '@/records'
import {
  ALL_RECORDS_VIEW_ID,
  EMPTY_TABLE_FILTER_STATE,
  SYSTEM_COL_ID,
  SYSTEM_COL_TEMPLATE,
  addTemplateToViewInConfig,
  applyViewLayoutPatch,
  collectColumnFilterOptions,
  compareRecordsByField,
  createViewInConfig,
  deleteViewInConfig,
  getDefaultColumnWidth,
  hasActiveColumnFilters,
  matchesColumnFilters,
  pruneInvalidColumnFilters,
  removeTemplateFromViewInConfig,
  reorderViewsInConfig,
  resolveActiveTableModel,
  sortRecordsBySpecs,
  updateViewInConfig,
  updateViewTableLayout
} from '@/views'
import type { ColumnFilterRule, TableFilterState } from '@/views'

import { createInMemoryVault, createStubSecretStorage } from './fixtures/obsidian-stub'
import { asObsidianVault, TEST_KDF_ITERATIONS } from './fixtures/plugin'

function makeTestSchema(): SchemaConfig {
  return {
    format: SCHEMA_FORMAT,
    version: SCHEMA_VERSION,
    options: {
      o_ali: { value: 'Aliyun' },
      o_ten: { value: 'Tencent Cloud' },
      o_prod: { value: 'Production' },
      o_test: { value: 'Test' }
    },
    lists: {
      l_common: {
        name: 'Common Platforms',
        kind: 'platform',
        items: [{ id: 'o_ali' }, { id: 'o_ten' }]
      },
      l_cloud: {
        name: 'Cloud Providers',
        kind: 'platform',
        items: [{ id: 'o_ali' }, { id: 'o_ten' }]
      },
      l_env: { name: 'Environment', kind: 'choice', items: [{ id: 'o_prod' }, { id: 'o_test' }] }
    },
    fields: {
      p7: { name: 'Platform', kind: 'platform', property: 'platform', list: 'l_common' },
      u8: { name: 'Username', kind: 'text', property: 'username' },
      a2: { name: 'Access ID', kind: 'text', property: 'access_id' },
      n1: { name: 'Port', kind: 'number', property: 'port' },
      d5: { name: 'Due Date', kind: 'date', property: 'due_date' },
      e4: {
        name: 'Environment',
        kind: 'choice',
        property: 'environment',
        multiple: true,
        list: 'l_env'
      },
      s1: { name: 'Secret', kind: 'password' },
      dup_a: { name: 'Project', kind: 'text', property: 'proj_a' },
      dup_b: { name: 'Project', kind: 'text', property: 'proj_b' }
    },
    templates: {
      t1: {
        name: 'Login Account',
        enabled: true,
        fields: [{ id: 'p7' }, { id: 'u8' }, { id: 'dup_a' }]
      },
      t2: {
        name: 'Access Key',
        enabled: true,
        fields: [
          { id: 'p7', label: 'Cloud Platform', list: 'l_cloud' },
          { id: 'a2' },
          { id: 'n1' },
          { id: 'd5' },
          { id: 'e4' },
          { id: 's1', protection: 'encrypted' },
          { id: 'dup_b' }
        ]
      }
    }
  }
}

function makeRecord(
  schema: SchemaConfig,
  templateId: string,
  shortId: string,
  values: Readonly<Record<string, ParsedRecord['fields'][string]['value']>>,
  encryptedValues?: Readonly<Record<string, string>>
): ParsedRecord {
  return createRecordMarkdown({
    schema,
    templateId,
    recordId: `${shortId}00000000000000000000`.slice(0, 32),
    shortId,
    values,
    ...(encryptedValues ? { encryptedValues } : {})
  }).record
}

function makeFilterRule(
  id: string,
  fieldId: string,
  operator: ColumnFilterRule['operator'],
  values: readonly string[] = [],
  value = ''
): ColumnFilterRule {
  return { id, fieldId, operator, values, value }
}

function makeFilterState(
  rules: readonly ColumnFilterRule[],
  combinator: TableFilterState['combinator'] = 'and'
): TableFilterState {
  return { combinator, rules }
}

describe('View layouts and views.json conflict detection', () => {
  it('excludes removed fields, marks encrypted fields non-sortable/non-filterable, and disambiguates duplicate names', () => {
    const schema = makeTestSchema()
    const mergedModel = resolveActiveTableModel(schema, ['t1', 't2'], true, {
      columns: ['p7', 'removed_field', 's1', 'dup_a', 'dup_b'],
      sort: [
        { field: 's1', direction: 'asc' },
        { field: 'removed_field', direction: 'desc' },
        { field: 'p7', direction: 'asc' }
      ],
      widths: { p7: 200, removed_field: 300, dup_a: 20 }
    })

    expect(mergedModel.visibleColumnIds).toEqual(['p7', 's1', 'dup_a', 'dup_b'])
    expect(mergedModel.sort).toEqual([{ field: 'p7', direction: 'asc' }])
    expect(mergedModel.widths).toEqual({ p7: 200, dup_a: 90 })
    expect(mergedModel.sortableFieldIds.has('s1')).toBe(false)
    expect(mergedModel.filterableFieldIds.has('s1')).toBe(false)
    expect(mergedModel.sortableFieldIds.has('p7')).toBe(true)

    const p7Col = mergedModel.availableColumns.find((col) => col.fieldId === 'p7')!
    expect(p7Col.label).toBe('Platform')
    expect(p7Col.aliases.map((a) => `${a.templateName}→${a.label}`)).toEqual([
      'Login Account→Platform',
      'Access Key→Cloud Platform'
    ])

    const dupA = mergedModel.availableColumns.find((col) => col.fieldId === 'dup_a')!
    const dupB = mergedModel.availableColumns.find((col) => col.fieldId === 'dup_b')!
    expect(dupA.disambiguatedLabel).toContain('Login Account')
    expect(dupB.disambiguatedLabel).toContain('Access Key')
  })

  it('sorts exact big integers, timezone-aware dates, and keeps empties LAST in both asc and desc', () => {
    const schema = makeTestSchema()
    const rLow = makeRecord(schema, 't2', 'aaaa11112222', {
      n1: 2,
      d5: '2027-05-31 16:30 UTC'
    })
    const rHigh = makeRecord(schema, 't2', 'bbbb11112222', {
      n1: 10,
      d5: '2027-06-01 01:00+08:00'
    })
    const rBig1 = makeRecord(schema, 't2', 'cccc11112222', {
      n1: { kind: 'exact-number', raw: '9007199254740992' },
      d5: '2027-06-01 00:00+08:00'
    })
    const rBig2 = makeRecord(schema, 't2', 'dddd11112222', {
      n1: { kind: 'exact-number', raw: '9007199254740993' }
    })
    const rEmpty = makeRecord(schema, 't2', 'eeee11112222', {}, { s1: 'cab1:secret-only' })

    const numAsc = sortRecordsBySpecs(
      schema,
      [rEmpty, rBig2, rHigh, rLow, rBig1],
      [{ field: 'n1', direction: 'asc' }]
    ).map((r) => r.path)
    expect(numAsc).toEqual([rLow.path, rHigh.path, rBig1.path, rBig2.path, rEmpty.path])

    const numDesc = sortRecordsBySpecs(
      schema,
      [rEmpty, rLow, rBig1, rHigh, rBig2],
      [{ field: 'n1', direction: 'desc' }]
    ).map((r) => r.path)
    expect(numDesc).toEqual([rBig2.path, rBig1.path, rHigh.path, rLow.path, rEmpty.path])

    // Date instants: 2027-06-01 00:00+08:00 == 2027-05-31 16:00Z < 16:30Z < 17:00Z (01:00+08:00)
    const dateAsc = sortRecordsBySpecs(
      schema,
      [rEmpty, rHigh, rLow, rBig1],
      [{ field: 'd5', direction: 'asc' }]
    ).map((r) => r.path)
    expect(dateAsc).toEqual([rBig1.path, rLow.path, rHigh.path, rEmpty.path])

    const dateDesc = sortRecordsBySpecs(
      schema,
      [rEmpty, rBig1, rLow, rHigh],
      [{ field: 'd5', direction: 'desc' }]
    ).map((r) => r.path)
    expect(dateDesc).toEqual([rHigh.path, rLow.path, rBig1.path, rEmpty.path])

    // System ID sort works both directions
    const idDesc = sortRecordsBySpecs(
      schema,
      [rLow, rEmpty],
      [{ field: SYSTEM_COL_ID, direction: 'desc' }]
    ).map((r) => r.path)
    expect(idDesc).toEqual([rEmpty.path, rLow.path])
  })

  it('collects distinct public filter options with counts, evaluates typed operators and combinators, and prunes invalid filters', () => {
    const schema = makeTestSchema()
    const r1 = makeRecord(schema, 't2', 'aaaa11112222', {
      p7: 'Aliyun',
      a2: 'AK-PROD-01',
      n1: 443,
      d5: '2026-06-30',
      e4: ['Test', 'Production']
    })
    const r2 = makeRecord(schema, 't2', 'bbbb11112222', {
      p7: 'Tencent Cloud',
      a2: 'AK-DEV-02',
      n1: 80,
      d5: '2027-02-15',
      e4: ['Test']
    })
    const r3 = makeRecord(schema, 't2', 'cccc11112222', {
      p7: 'Aliyun',
      e4: []
    })

    expect(collectColumnFilterOptions(schema, [r1, r2, r3], 'e4')).toEqual([
      { value: 'Production', count: 1 },
      { value: 'Test', count: 2 }
    ])
    expect(collectColumnFilterOptions(schema, [r1, r2], 's1')).toEqual([])

    // Multi-select IN / NOT IN & encrypted refusal (including empty encrypted field)
    expect(
      matchesColumnFilters(
        schema,
        r1,
        makeFilterState([makeFilterRule('r1', 'e4', 'in', ['Production'])])
      )
    ).toBe(true)
    expect(
      matchesColumnFilters(
        schema,
        r2,
        makeFilterState([makeFilterRule('r1', 'e4', 'in', ['Production'])])
      )
    ).toBe(false)
    expect(
      matchesColumnFilters(
        schema,
        r2,
        makeFilterState([makeFilterRule('r1', 'e4', 'not_in', ['Production'])])
      )
    ).toBe(true)
    expect(
      matchesColumnFilters(
        schema,
        r1,
        makeFilterState([makeFilterRule('r1', 'e4', 'not_in', ['Production'])])
      )
    ).toBe(false)
    expect(
      matchesColumnFilters(
        schema,
        r1,
        makeFilterState([makeFilterRule('r1', 's1', 'contains', [], 'anything')])
      )
    ).toBe(false)
    expect(
      matchesColumnFilters(schema, r3, makeFilterState([makeFilterRule('r1', 's1', 'empty')]))
    ).toBe(false)

    // Text contains / not_contains / empty / not_empty
    expect(
      matchesColumnFilters(
        schema,
        r1,
        makeFilterState([makeFilterRule('r1', 'a2', 'contains', [], 'prod')])
      )
    ).toBe(true)
    expect(
      matchesColumnFilters(
        schema,
        r2,
        makeFilterState([makeFilterRule('r1', 'a2', 'not_contains', [], 'prod')])
      )
    ).toBe(true)
    expect(
      matchesColumnFilters(schema, r3, makeFilterState([makeFilterRule('r1', 'a2', 'empty')]))
    ).toBe(true)
    expect(
      matchesColumnFilters(schema, r1, makeFilterState([makeFilterRule('r1', 'a2', 'not_empty')]))
    ).toBe(true)

    // Date before / after / eq and number gte / lte / eq_num
    expect(
      matchesColumnFilters(
        schema,
        r1,
        makeFilterState([makeFilterRule('r1', 'd5', 'before', [], '2026-12-31')])
      )
    ).toBe(true)
    expect(
      matchesColumnFilters(
        schema,
        r2,
        makeFilterState([makeFilterRule('r1', 'd5', 'after', [], '2026-12-31')])
      )
    ).toBe(true)
    expect(
      matchesColumnFilters(
        schema,
        r1,
        makeFilterState([makeFilterRule('r1', 'n1', 'gte', [], '100')])
      )
    ).toBe(true)
    expect(
      matchesColumnFilters(
        schema,
        r2,
        makeFilterState([makeFilterRule('r1', 'n1', 'lte', [], '100')])
      )
    ).toBe(true)
    expect(
      matchesColumnFilters(
        schema,
        r2,
        makeFilterState([makeFilterRule('r1', 'n1', 'eq_num', [], '80')])
      )
    ).toBe(true)

    // AND vs OR combinator & inactive draft rule handling
    const dualRules = [
      makeFilterRule('r1', 'p7', 'in', ['Tencent Cloud']),
      makeFilterRule('r2', 'e4', 'in', ['Production'])
    ]
    expect(matchesColumnFilters(schema, r1, makeFilterState(dualRules, 'and'))).toBe(false)
    expect(matchesColumnFilters(schema, r1, makeFilterState(dualRules, 'or'))).toBe(true)
    expect(hasActiveColumnFilters(makeFilterState([makeFilterRule('r1', 'p7', 'in', [])]))).toBe(
      false
    )
    expect(hasActiveColumnFilters(EMPTY_TABLE_FILTER_STATE)).toBe(false)

    // Pruning drops removed fields while preserving valid ones
    const keptRule = makeFilterRule('r1', 'p7', 'in', ['Aliyun'])
    const droppedRule = makeFilterRule('r2', 'e4', 'in', ['Production'])
    const pruned = pruneInvalidColumnFilters(
      new Set(['p7']),
      makeFilterState([keptRule, droppedRule])
    )
    expect(pruned).toEqual({
      nextFilters: { combinator: 'and', rules: [keptRule] },
      droppedFieldIds: ['e4']
    })
  })

  it('mutates view layouts and configs immutably without leaking sibling tables', () => {
    const initial: ViewsConfig = {
      version: 1,
      defaultView: 'v1',
      views: [
        {
          id: 'v1',
          name: 'Cloud Services',
          templates: ['t1', 't2'],
          tables: {
            t1: { columns: ['p7', 'u8'] },
            t2: { columns: ['p7', 'a2'], widths: { p7: 160 } }
          },
          merged: { columns: ['p7', 'u8', 'a2'], sort: [{ field: 'p7', direction: 'asc' }] }
        }
      ]
    }

    const resized = updateViewTableLayout(
      initial,
      'v1',
      { kind: 'split', templateId: 't2' },
      (prev) => ({
        columns: prev?.columns ?? ['p7', 'a2'],
        widths: { ...prev?.widths, p7: 220 }
      })
    )
    expect(resized.views[0]?.tables.t2?.widths?.p7).toBe(220)
    expect(resized.views[0]?.tables.t1).toEqual(initial.views[0]?.tables.t1)
    expect(resized.views[0]?.merged).toEqual(initial.views[0]?.merged)
    expect(initial.views[0]?.tables.t2?.widths?.p7).toBe(160)

    const created = createViewInConfig(resized, {
      name: 'Secret',
      templates: ['t2'],
      setAsDefault: true
    })
    expect(created.views.defaultView).toBe(created.viewId)
    expect(created.views.views).toHaveLength(2)

    const reordered = reorderViewsInConfig(created.views, created.viewId, -1)
    expect(reordered.views[0]?.id).toBe(created.viewId)

    const added = addTemplateToViewInConfig(reordered, created.viewId, 't1')
    expect(added.views[0]?.templates).toEqual(['t2', 't1'])

    const updated = updateViewInConfig(added, created.viewId, {
      name: 'Cloud Keys',
      templates: ['t2'],
      setAsDefault: false
    })
    expect(updated.defaultView).toBe(ALL_RECORDS_VIEW_ID)
    expect(updated.views[0]?.name).toBe('Cloud Keys')

    const removed = removeTemplateFromViewInConfig(updated, 'v1', 't2')
    const v1 = removed.views.find((v) => v.id === 'v1')!
    expect(v1.templates).toEqual(['t1'])
    expect(v1.tables.t2).toBeUndefined()

    const deleted = deleteViewInConfig(removed, 'v1')
    expect(deleted.views.some((v) => v.id === 'v1')).toBe(false)
  })

  it('rejects stale views.json writes with DirectoryViewsConflictError', async () => {
    const vault = createInMemoryVault()
    const secretStorage = createStubSecretStorage()
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const init = await initializeDataDirectory(io, 'Cabinet', secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })

    const v1: ViewsConfig = {
      version: 1,
      defaultView: ALL_RECORDS_VIEW_ID,
      views: [{ id: 'v1', name: 'A', templates: [], tables: {} }]
    }
    const savedRaw = await saveDirectoryViews(io, 'Cabinet', v1, init.inspection.viewsRaw)
    expect(savedRaw).toContain('"name": "A"')

    // Second save using stale raw must reject with DirectoryViewsConflictError
    await expect(
      saveDirectoryViews(
        io,
        'Cabinet',
        { ...v1, views: [{ id: 'v1', name: 'B', templates: [], tables: {} }] },
        init.inspection.viewsRaw
      )
    ).rejects.toThrow(DirectoryViewsConflictError)
  })

  it('applies multi-column secondary sort on primary ties while keeping empties/ciphertexts last and split vs merged layouts independent', () => {
    const schema = makeTestSchema()
    const rA2 = makeRecord(schema, 't2', 'aaaa00000002', { p7: 'AWS', n1: 20 })
    const rA1 = makeRecord(schema, 't2', 'bbbb00000001', { p7: 'AWS', n1: 10 })
    const rAE = makeRecord(schema, 't2', 'cccc00000003', { p7: 'AWS' }, { s1: 'cb1:k:iv:ct' })
    const rB1 = makeRecord(schema, 't2', 'dddd00000004', { p7: 'GCP', n1: 1 })
    const rEmptyP = makeRecord(schema, 't2', 'eeee00000005', { n1: 0 })

    const sortedAscDesc = sortRecordsBySpecs(
      schema,
      [rEmptyP, rAE, rB1, rA1, rA2],
      [
        { field: 'p7', direction: 'asc' },
        { field: 'n1', direction: 'desc' }
      ]
    ).map((r) => r.path)
    // Primary: AWS < GCP < empty. Within AWS, secondary desc: 20 > 10 > empty.
    expect(sortedAscDesc).toEqual([rA2.path, rA1.path, rAE.path, rB1.path, rEmptyP.path])

    // Split vs merged sort remain independent when updating layout
    const views: ViewsConfig = {
      version: 1,
      defaultView: 'v1',
      views: [
        {
          id: 'v1',
          name: 'Cloud',
          templates: ['t1', 't2'],
          tables: {
            t2: {
              columns: ['p7', 'n1'],
              sort: [
                { field: 'p7', direction: 'asc' },
                { field: 'n1', direction: 'desc' }
              ]
            }
          },
          merged: {
            columns: ['p7', 'n1'],
            sort: [{ field: 'n1', direction: 'asc' }]
          }
        }
      ]
    }
    const afterResize = updateViewTableLayout(
      views,
      'v1',
      { kind: 'split', templateId: 't2' },
      (prev) => ({
        columns: prev?.columns ?? ['p7', 'n1'],
        sort: prev?.sort,
        widths: { ...prev?.widths, p7: 240 }
      })
    )
    expect(afterResize.views[0]?.tables.t2?.sort).toEqual([
      { field: 'p7', direction: 'asc' },
      { field: 'n1', direction: 'desc' }
    ])
    expect(afterResize.views[0]?.merged?.sort).toEqual([{ field: 'n1', direction: 'asc' }])
  })

  it('Schwartzian sortRecordsBySpecs matches pairwise compareRecordsByField identically across 4,000 multi-kind records', () => {
    const schema = makeTestSchema()
    const platforms = ['Aliyun', 'Tencent Cloud', 'AWS', 'GCP', 'aws', undefined] as const
    const dates = [
      '2027-06-01 00:00+08:00',
      '2027-05-31 16:30 UTC',
      '2027-06-01',
      undefined
    ] as const
    const rows: ParsedRecord[] = Array.from({ length: 4000 }, (_, i) => {
      const shortId = `r${String(i).padStart(11, '0')}`
      const p7 = platforms[i % platforms.length]
      const n1 =
        i % 7 === 0
          ? undefined
          : i % 5 === 0
            ? { kind: 'exact-number' as const, raw: String(9007199254740992n + BigInt(i % 20)) }
            : (i * 37) % 100
      const d5 = dates[i % dates.length]
      const values: Record<string, ParsedRecord['fields'][string]['value']> = {}
      if (p7 !== undefined) values['p7'] = p7
      if (n1 !== undefined) values['n1'] = n1
      if (d5 !== undefined) values['d5'] = d5
      return makeRecord(
        schema,
        't2',
        shortId,
        values,
        i % 11 === 0 ? { s1: 'cb1:k:iv:ct' } : undefined
      )
    })

    const specs = [
      { field: 'p7', direction: 'asc' as const },
      { field: 'n1', direction: 'desc' as const },
      { field: 'd5', direction: 'asc' as const }
    ]
    const fast = sortRecordsBySpecs(schema, rows, specs).map((r) => r.recordId)
    const ref = rows
      .toSorted((a, b) => {
        for (const s of specs) {
          const c = compareRecordsByField(schema, a, b, s.field, s.direction)
          if (c !== 0) return c
        }
        return compareRecordsByField(schema, a, b, SYSTEM_COL_ID, 'asc')
      })
      .map((r) => r.recordId)
    expect(fast).toEqual(ref)
  })
})

it.each(['merged', 'split'] as const)(
  'retains an explicit empty layout and derives first %s multi-sort and width columns',
  (kind) => {
    const target = kind === 'merged' ? ({ kind } as const) : ({ kind, templateId: 't2' } as const)
    const ids = resolveActiveTableModel(
      makeTestSchema(),
      kind === 'merged' ? ['t1', 't2'] : ['t2'],
      kind === 'merged'
    ).visibleColumnIds
    const config: ViewsConfig = {
      version: 1,
      views: [{ id: 'v', name: 'V', templates: ['t1', 't2'], tables: {} }]
    }
    const patch = (current: ViewsConfig, op: Parameters<typeof applyViewLayoutPatch>[3]) => {
      const result = applyViewLayoutPatch(current, 'v', target, op)
      if (!result.ok) throw new Error(result.detail)
      return result.views
    }
    const columns = (current: ViewsConfig) =>
      kind === 'merged' ? current.views[0]?.merged?.columns : current.views[0]?.tables.t2?.columns
    const sort = {
      kind: 'set-sort',
      sort: [
        { field: 'p7', direction: 'asc' },
        { field: 'n1', direction: 'desc' }
      ],
      fallbackColumns: ids
    } as const
    const sorted = patch(config, sort)
    expect(columns(sorted)).toEqual(ids)
    expect(columns(patch(sorted, { ...sort, sort: [] }))).toEqual(ids)
    const empty = patch(config, { kind: 'set-columns', columns: [] })
    expect(columns(patch(empty, sort))).toEqual([])
    expect(
      columns(
        patch(config, {
          kind: 'set-column-width',
          columnId: 'p7',
          expectedWidth: undefined,
          nextWidth: 180,
          fallbackColumns: ids
        })
      )
    ).toEqual(ids)

    // Reset single column width, reset all widths, and auto-prune sort rules for hidden columns
    const withWidthAndSort = patch(
      patch(config, {
        kind: 'set-column-width',
        columnId: 'p7',
        expectedWidth: undefined,
        nextWidth: 220,
        fallbackColumns: ids
      }),
      sort
    )
    const afterSingleReset = patch(withWidthAndSort, {
      kind: 'reset-column-width',
      columnId: 'p7'
    })
    const targetLayout = (cfg: ViewsConfig) =>
      kind === 'merged' ? cfg.views[0]?.merged : cfg.views[0]?.tables.t2
    expect(targetLayout(afterSingleReset)?.widths).toBeUndefined()
    expect(targetLayout(afterSingleReset)?.sort).toEqual(sort.sort)

    const afterResetAll = patch(withWidthAndSort, { kind: 'reset-widths' })
    expect(targetLayout(afterResetAll)?.widths).toBeUndefined()

    const afterHideP7 = patch(withWidthAndSort, {
      kind: 'set-columns',
      columns: ids.filter((id) => id !== 'p7')
    })
    expect(targetLayout(afterHideP7)?.sort).toEqual([{ field: 'n1', direction: 'desc' }])
  }
)

it('supports template system column filtering and kind-aware default column widths', () => {
  const schema = makeTestSchema()
  const r1 = makeRecord(schema, 't1', 'aaaa11112222', { p7: 'Aliyun', u8: 'ops' })
  const r2 = makeRecord(schema, 't2', 'bbbb11112222', { p7: 'Aliyun', a2: 'K1' })
  expect(collectColumnFilterOptions(schema, [r1, r2], SYSTEM_COL_TEMPLATE)).toEqual([
    { value: 't2', count: 1 },
    { value: 't1', count: 1 }
  ])
  const onlyT1: TableFilterState = {
    combinator: 'and',
    rules: [{ id: 'r1', fieldId: SYSTEM_COL_TEMPLATE, operator: 'in', values: ['t1'], value: '' }]
  }
  expect(matchesColumnFilters(schema, r1, onlyT1)).toBe(true)
  expect(matchesColumnFilters(schema, r2, onlyT1)).toBe(false)

  expect(getDefaultColumnWidth('boolean')).toBeLessThan(getDefaultColumnWidth('text'))
  expect(getDefaultColumnWidth('email')).toBeGreaterThan(getDefaultColumnWidth('text'))
  expect(getDefaultColumnWidth('number')).toBeLessThan(getDefaultColumnWidth('platform'))
})
