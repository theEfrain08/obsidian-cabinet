import {
  FIELD_KIND_SPECS,
  compareNormalizedNumerics,
  computeDateSortKey,
  deriveRecordShortId,
  formatNumericValue,
  generateSchemaEntityId,
  getCompiledSchema,
  getTableCellValue,
  isExactNumberValue,
  normalizeNumericForSort,
  resolveTableColumns,
  toComparableString
} from './records.ts'
import type {
  FieldKind,
  FieldValue,
  NormalizedNumeric,
  ParsedRecord,
  ResolvedTableColumn,
  SchemaConfig,
  SortDirection,
  SortSpec,
  TableLayoutConfig,
  ViewConfig,
  ViewsConfig
} from './records.ts'

export const ALL_RECORDS_VIEW_ID = 'all' as const
export const SYSTEM_COL_ID = '__id' as const
export const SYSTEM_COL_TEMPLATE = '__template' as const

const DEFAULT_COLUMN_WIDTH = 160
export const MIN_COLUMN_WIDTH = 90
export const MAX_COLUMN_WIDTH = 520

export function getDefaultColumnWidth(kind: FieldKind): number {
  switch (kind) {
    case 'boolean':
      return 104
    case 'number':
      return 116
    case 'date':
      return 136
    case 'choice':
      return 140
    case 'platform':
      return 148
    case 'phone':
      return 152
    case 'password':
    case 'totp':
      return 128
    case 'email':
    case 'url':
      return 204
    default:
      return DEFAULT_COLUMN_WIDTH
  }
}

const DEFAULT_VISIBLE_COLUMN_LIMIT = 8
const FILTER_VALUE_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const SHORT_ID_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export function clampColumnWidth(width: number): number {
  if (!Number.isFinite(width)) {
    return DEFAULT_COLUMN_WIDTH
  }
  return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.round(width)))
}

export function resolveViewTemplateIds(
  schema: SchemaConfig,
  view: ViewConfig | null
): readonly string[] {
  if (view === null) {
    return Object.keys(schema.templates)
  }
  const seen = new Set<string>()
  const result: string[] = []
  for (const templateId of view.templates) {
    if (seen.has(templateId) || !Object.hasOwn(schema.templates, templateId)) continue
    seen.add(templateId)
    result.push(templateId)
  }
  return result
}

function isColumnPublicSortable(
  schema: SchemaConfig,
  templateIds: readonly string[],
  fieldId: string
): boolean {
  if (!Object.hasOwn(schema.fields, fieldId)) {
    return false
  }
  const fieldDef = schema.fields[fieldId]
  if (!fieldDef || FIELD_KIND_SPECS[fieldDef.kind].alwaysEncrypted) {
    return false
  }
  const compiled = getCompiledSchema(schema)
  for (const templateId of templateIds) {
    const usage = compiled.templates.get(templateId)?.fieldById.get(fieldId)
    if (usage && usage.protection !== 'encrypted') {
      return true
    }
  }
  return false
}

export interface AvailableTableColumn extends ResolvedTableColumn {
  readonly kind: FieldKind
  readonly sortable: boolean
  readonly filterable: boolean
  readonly listId?: string
}

export interface ResolvedTableModel {
  readonly availableColumns: readonly AvailableTableColumn[]
  readonly visibleColumnIds: readonly string[]
  readonly orderedColumnIds: readonly string[]
  readonly widths: Readonly<Record<string, number>>
  readonly sort: readonly SortSpec[]
  readonly sortableFieldIds: ReadonlySet<string>
  readonly filterableFieldIds: ReadonlySet<string>
}

export function resolveActiveTableModel(
  schema: SchemaConfig,
  templateIds: readonly string[],
  merged: boolean,
  layout?: TableLayoutConfig
): ResolvedTableModel {
  const baseColumns = resolveTableColumns(schema, templateIds, merged)
  const sortableFieldIds = new Set<string>()
  const filterableFieldIds = new Set<string>()
  const availableColumns: AvailableTableColumn[] = []
  const availableIds: string[] = []
  const availableSet = new Set<string>()

  const singleTemplateId = !merged && templateIds.length === 1 ? templateIds[0] : undefined
  const singleTemplateFields = singleTemplateId
    ? (getCompiledSchema(schema).templates.get(singleTemplateId)?.fieldById ?? null)
    : null

  for (const col of baseColumns) {
    const fieldDef = Object.hasOwn(schema.fields, col.fieldId)
      ? schema.fields[col.fieldId]
      : undefined
    if (!fieldDef) continue
    const isPublic = isColumnPublicSortable(schema, templateIds, col.fieldId)
    if (isPublic) {
      sortableFieldIds.add(col.fieldId)
      filterableFieldIds.add(col.fieldId)
    }
    const listId = singleTemplateFields?.get(col.fieldId)?.listId ?? fieldDef.list
    const enriched: AvailableTableColumn = {
      ...col,
      kind: fieldDef.kind,
      sortable: isPublic,
      filterable: isPublic,
      ...(listId !== undefined ? { listId } : {})
    }
    availableColumns.push(enriched)
    availableIds.push(col.fieldId)
    availableSet.add(col.fieldId)
  }

  let visibleColumnIds: string[]
  if (layout !== undefined) {
    const seen = new Set<string>()
    const filtered: string[] = []
    for (const colId of layout.columns) {
      if (!availableSet.has(colId) || seen.has(colId)) continue
      seen.add(colId)
      filtered.push(colId)
    }
    visibleColumnIds =
      filtered.length === 0 && layout.columns.length > 0 ? [...availableIds] : filtered
  } else {
    visibleColumnIds = availableIds.slice(0, DEFAULT_VISIBLE_COLUMN_LIMIT)
  }

  const visibleSet = new Set(visibleColumnIds)
  const orderedColumnIds = [
    ...visibleColumnIds,
    ...availableIds.filter((colId) => !visibleSet.has(colId))
  ]

  const widths: Record<string, number> = {}
  if (layout?.widths) {
    for (const [colId, rawWidth] of Object.entries(layout.widths)) {
      if (!availableSet.has(colId)) continue
      widths[colId] = clampColumnWidth(rawWidth)
    }
  }

  const sort: SortSpec[] = []
  if (layout?.sort) {
    for (const spec of layout.sort) {
      if (
        spec.field === SYSTEM_COL_ID ||
        spec.field === SYSTEM_COL_TEMPLATE ||
        (availableSet.has(spec.field) && sortableFieldIds.has(spec.field))
      ) {
        sort.push({ field: spec.field, direction: spec.direction })
      }
    }
  }

  return {
    availableColumns,
    visibleColumnIds,
    orderedColumnIds,
    widths,
    sort,
    sortableFieldIds,
    filterableFieldIds
  }
}

type FilterCombinator = 'and' | 'or'

export type ColumnFilterOperator =
  | 'in'
  | 'not_in'
  | 'is_true'
  | 'is_false'
  | 'contains'
  | 'not_contains'
  | 'eq'
  | 'empty'
  | 'not_empty'
  | 'before'
  | 'after'
  | 'gte'
  | 'lte'
  | 'eq_num'

export type FilterFieldKind = FieldKind | 'system'

export interface FilterOperatorSpec {
  readonly operator: ColumnFilterOperator
  readonly needsValue: boolean
}

export interface ColumnFilterRule {
  readonly id: string
  readonly fieldId: string
  readonly operator: ColumnFilterOperator
  readonly values: readonly string[]
  readonly value: string
}

export interface TableFilterState {
  readonly combinator: FilterCombinator
  readonly rules: readonly ColumnFilterRule[]
}

export interface ColumnFilterOption {
  readonly value: string
  readonly count: number
}

export const EMPTY_TABLE_FILTER_STATE: TableFilterState = {
  combinator: 'and',
  rules: []
}

const SYSTEM_FILTER_OPS: readonly FilterOperatorSpec[] = [
  { operator: 'in', needsValue: true },
  { operator: 'not_in', needsValue: true }
]

const MULTI_CHOICE_FILTER_OPS: readonly FilterOperatorSpec[] = [
  { operator: 'in', needsValue: true },
  { operator: 'not_in', needsValue: true },
  { operator: 'empty', needsValue: false },
  { operator: 'not_empty', needsValue: false }
]

const BOOLEAN_FILTER_OPS: readonly FilterOperatorSpec[] = [
  { operator: 'is_true', needsValue: false },
  { operator: 'is_false', needsValue: false },
  { operator: 'empty', needsValue: false },
  { operator: 'not_empty', needsValue: false }
]

const TEXT_FILTER_OPS: readonly FilterOperatorSpec[] = [
  { operator: 'contains', needsValue: true },
  { operator: 'not_contains', needsValue: true },
  { operator: 'eq', needsValue: true },
  { operator: 'empty', needsValue: false },
  { operator: 'not_empty', needsValue: false }
]

const DATE_FILTER_OPS: readonly FilterOperatorSpec[] = [
  { operator: 'before', needsValue: true },
  { operator: 'after', needsValue: true },
  { operator: 'eq', needsValue: true },
  { operator: 'empty', needsValue: false },
  { operator: 'not_empty', needsValue: false }
]

const NUMBER_FILTER_OPS: readonly FilterOperatorSpec[] = [
  { operator: 'gte', needsValue: true },
  { operator: 'lte', needsValue: true },
  { operator: 'eq_num', needsValue: true },
  { operator: 'empty', needsValue: false },
  { operator: 'not_empty', needsValue: false }
]

const FILTER_OPERATORS_BY_KIND: Record<FilterFieldKind, readonly FilterOperatorSpec[]> = {
  system: SYSTEM_FILTER_OPS,
  platform: MULTI_CHOICE_FILTER_OPS,
  choice: MULTI_CHOICE_FILTER_OPS,
  boolean: BOOLEAN_FILTER_OPS,
  date: DATE_FILTER_OPS,
  number: NUMBER_FILTER_OPS,
  text: TEXT_FILTER_OPS,
  email: TEXT_FILTER_OPS,
  url: TEXT_FILTER_OPS,
  phone: TEXT_FILTER_OPS,
  password: [],
  totp: []
}

export function getFilterOperatorsForKind(kind: FilterFieldKind): readonly FilterOperatorSpec[] {
  return FILTER_OPERATORS_BY_KIND[kind]
}

export function isFilterRuleActive(rule: ColumnFilterRule): boolean {
  switch (rule.operator) {
    case 'in':
    case 'not_in':
      return rule.values.length > 0
    case 'is_true':
    case 'is_false':
    case 'empty':
    case 'not_empty':
      return true
    case 'contains':
    case 'not_contains':
    case 'eq':
    case 'before':
    case 'after':
    case 'gte':
    case 'lte':
    case 'eq_num':
      return rule.value.trim().length > 0
    default:
      return false
  }
}

export function hasActiveColumnFilters(filters: TableFilterState): boolean {
  for (const rule of filters.rules) {
    if (isFilterRuleActive(rule)) return true
  }
  return false
}

const ISO_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/

function toComparableDateDay(raw: string): string {
  const key = computeDateSortKey(raw)
  return ISO_DATE_PREFIX_RE.test(key) ? key.slice(0, 10) : key
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function extractFilterValues(kind: FieldKind, value: FieldValue): readonly string[] {
  if (kind === 'choice' && isStringArray(value)) {
    return value.filter((item) => item.trim().length > 0)
  }
  if (kind === 'number') {
    if (typeof value === 'number' || isExactNumberValue(value)) {
      const formatted = formatNumericValue(value)
      return formatted.trim().length > 0 ? [formatted] : []
    }
    return []
  }
  if (kind === 'boolean') {
    return typeof value === 'boolean' ? [value ? 'true' : 'false'] : []
  }
  if (typeof value === 'string') {
    return value.trim().length > 0 ? [value] : []
  }
  return []
}

export function collectColumnFilterOptions(
  schema: SchemaConfig,
  records: readonly ParsedRecord[],
  fieldId: string
): readonly ColumnFilterOption[] {
  if (fieldId === SYSTEM_COL_TEMPLATE) {
    const counts = new Map<string, number>()
    for (const record of records) {
      if (record.templateId.length > 0) {
        counts.set(record.templateId, (counts.get(record.templateId) ?? 0) + 1)
      }
    }
    return [...counts.entries()]
      .toSorted(([a], [b]) => {
        const nameA = Object.hasOwn(schema.templates, a) ? (schema.templates[a]?.name ?? a) : a
        const nameB = Object.hasOwn(schema.templates, b) ? (schema.templates[b]?.name ?? b) : b
        return FILTER_VALUE_COLLATOR.compare(nameA, nameB)
      })
      .map(([value, count]) => ({ value, count }))
  }
  const fieldDef = Object.hasOwn(schema.fields, fieldId) ? schema.fields[fieldId] : undefined
  if (!fieldDef || FIELD_KIND_SPECS[fieldDef.kind].alwaysEncrypted) {
    return []
  }
  const counts = new Map<string, number>()
  for (const record of records) {
    const cell = getTableCellValue(schema, record, fieldId)
    if (!cell || cell.status !== 'public' || cell.value === undefined) continue
    const seenInRecord = new Set<string>()
    for (const val of extractFilterValues(fieldDef.kind, cell.value)) {
      if (seenInRecord.has(val)) continue
      seenInRecord.add(val)
      counts.set(val, (counts.get(val) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .toSorted(([a], [b]) => FILTER_VALUE_COLLATOR.compare(a, b))
    .map(([value, count]) => ({ value, count }))
}

function matchesColumnFilterRule(
  schema: SchemaConfig,
  record: ParsedRecord,
  rule: ColumnFilterRule
): boolean {
  if (!isFilterRuleActive(rule)) return true
  if (rule.fieldId === SYSTEM_COL_TEMPLATE) {
    if (rule.operator === 'in') {
      return rule.values.includes(record.templateId)
    }
    if (rule.operator === 'not_in') {
      return !rule.values.includes(record.templateId)
    }
    return false
  }
  const fieldDef = Object.hasOwn(schema.fields, rule.fieldId)
    ? schema.fields[rule.fieldId]
    : undefined
  if (!fieldDef || FIELD_KIND_SPECS[fieldDef.kind].alwaysEncrypted) {
    return false
  }
  const tplField = getCompiledSchema(schema)
    .templates.get(record.templateId)
    ?.fieldById.get(rule.fieldId)
  if (!tplField || tplField.protection === 'encrypted') {
    return false
  }
  const cell = getTableCellValue(schema, record, rule.fieldId)
  if (!cell || (cell.status !== 'public' && cell.status !== 'empty')) {
    return false
  }
  const values =
    cell.status === 'public' && cell.value !== undefined
      ? extractFilterValues(fieldDef.kind, cell.value)
      : []
  const isEmpty = values.length === 0

  switch (rule.operator) {
    case 'empty':
      return isEmpty
    case 'not_empty':
      return !isEmpty
    case 'in':
      return !isEmpty && values.some((val) => rule.values.includes(val))
    case 'not_in':
      return values.every((val) => !rule.values.includes(val))
    case 'is_true':
      return cell.value === true
    case 'is_false':
      return cell.value === false
    case 'contains': {
      const needle = rule.value.trim().toLowerCase()
      return !isEmpty && values.some((val) => val.toLowerCase().includes(needle))
    }
    case 'not_contains': {
      const needle = rule.value.trim().toLowerCase()
      return values.every((val) => !val.toLowerCase().includes(needle))
    }
    case 'eq': {
      if (isEmpty) return false
      if (fieldDef.kind === 'date') {
        const targetDay = toComparableDateDay(rule.value)
        return values.some((val) => toComparableDateDay(val) === targetDay)
      }
      const needle = rule.value.trim().toLowerCase()
      return values.some((val) => val.trim().toLowerCase() === needle)
    }
    case 'before':
    case 'after': {
      if (isEmpty) return false
      const targetDay = toComparableDateDay(rule.value)
      return values.some((val) => {
        const cellDay = toComparableDateDay(val)
        return rule.operator === 'before' ? cellDay < targetDay : cellDay > targetDay
      })
    }
    case 'gte':
    case 'lte':
    case 'eq_num': {
      if (cell.value === undefined) return false
      if (typeof cell.value !== 'number' && !isExactNumberValue(cell.value)) {
        return false
      }
      const targetNorm = normalizeNumericForSort({
        kind: 'exact-number',
        raw: rule.value.trim()
      })
      if (targetNorm.kind === 'raw' || targetNorm.kind === 'nan') return false
      const cellNorm = normalizeNumericForSort(cell.value)
      if (cellNorm.kind === 'raw' || cellNorm.kind === 'nan') return false
      const cmp = compareNormalizedNumerics(cellNorm, targetNorm)
      if (rule.operator === 'gte') return cmp >= 0
      if (rule.operator === 'lte') return cmp <= 0
      return cmp === 0
    }
    default:
      return false
  }
}

export function matchesColumnFilters(
  schema: SchemaConfig,
  record: ParsedRecord,
  filters: TableFilterState
): boolean {
  let hasActive = false
  if (filters.combinator === 'or') {
    for (const rule of filters.rules) {
      if (!isFilterRuleActive(rule)) continue
      hasActive = true
      if (matchesColumnFilterRule(schema, record, rule)) return true
    }
    return !hasActive
  }
  for (const rule of filters.rules) {
    if (!isFilterRuleActive(rule)) continue
    if (!matchesColumnFilterRule(schema, record, rule)) return false
  }
  return true
}

export function pruneInvalidColumnFilters(
  filterableFieldIds: ReadonlySet<string>,
  filters: TableFilterState
): {
  readonly nextFilters: TableFilterState
  readonly droppedFieldIds: readonly string[]
} {
  const nextRules: ColumnFilterRule[] = []
  const droppedSet = new Set<string>()
  for (const rule of filters.rules) {
    if (filterableFieldIds.has(rule.fieldId)) {
      nextRules.push(rule)
    } else {
      droppedSet.add(rule.fieldId)
    }
  }
  return {
    nextFilters:
      nextRules.length === 0
        ? EMPTY_TABLE_FILTER_STATE
        : { combinator: filters.combinator, rules: nextRules },
    droppedFieldIds: [...droppedSet]
  }
}

function readPublicComparableValue(
  schema: SchemaConfig,
  record: ParsedRecord,
  fieldId: string,
  kind: FieldKind
): FieldValue | undefined {
  const tplField = getCompiledSchema(schema)
    .templates.get(record.templateId)
    ?.fieldById.get(fieldId)
  if (!tplField || tplField.protection === 'encrypted') {
    return undefined
  }
  const stored = Object.hasOwn(record.fields, fieldId) ? record.fields[fieldId] : undefined
  if (!stored || stored.state !== 'public' || stored.value === undefined) {
    return undefined
  }
  if (FIELD_KIND_SPECS[kind].isEmpty(stored.value)) {
    return undefined
  }
  return stored.value
}

type PreparedSortValue =
  | null
  | { readonly t: 'str'; readonly lower: string; readonly raw: string }
  | { readonly t: 'coll'; readonly raw: string }
  | { readonly t: 'id'; readonly raw: string }
  | { readonly t: 'num'; readonly num: NormalizedNumeric }
  | { readonly t: 'bool'; readonly bool: boolean }

function comparePreparedValues(a: PreparedSortValue, b: PreparedSortValue, factor: number): number {
  if (a === null && b === null) return 0
  if (a === null) return 1
  if (b === null) return -1
  if (a.t === 'id' && b.t === 'id') {
    return factor * SHORT_ID_COLLATOR.compare(a.raw, b.raw)
  }
  if (a.t === 'coll' && b.t === 'coll') {
    return factor * FILTER_VALUE_COLLATOR.compare(a.raw, b.raw)
  }
  if (a.t === 'num' && b.t === 'num') {
    return factor * compareNormalizedNumerics(a.num, b.num)
  }
  if (a.t === 'bool' && b.t === 'bool') {
    return factor * (a.bool === b.bool ? 0 : a.bool ? 1 : -1)
  }
  if (a.t === 'str' && b.t === 'str') {
    if (a.lower !== b.lower) return factor * (a.lower < b.lower ? -1 : 1)
    if (a.raw === b.raw) return 0
    return factor * (a.raw < b.raw ? -1 : 1)
  }
  return 0
}

export function compareRecordsByField(
  schema: SchemaConfig,
  a: ParsedRecord,
  b: ParsedRecord,
  fieldId: string,
  direction: SortDirection
): number {
  const factor = direction === 'desc' ? -1 : 1
  const compiled = getCompiledSchema(schema)
  if (fieldId === SYSTEM_COL_ID) {
    return factor * SHORT_ID_COLLATOR.compare(deriveRecordShortId(a), deriveRecordShortId(b))
  }
  if (fieldId === SYSTEM_COL_TEMPLATE) {
    const nameA = compiled.templateNames.get(a.templateId) ?? a.templateId
    const nameB = compiled.templateNames.get(b.templateId) ?? b.templateId
    return factor * FILTER_VALUE_COLLATOR.compare(nameA, nameB)
  }

  const fieldDef = Object.hasOwn(schema.fields, fieldId) ? schema.fields[fieldId] : undefined
  if (!fieldDef || FIELD_KIND_SPECS[fieldDef.kind].alwaysEncrypted) {
    return 0
  }

  const valA = readPublicComparableValue(schema, a, fieldId, fieldDef.kind)
  const valB = readPublicComparableValue(schema, b, fieldId, fieldDef.kind)
  const emptyA = valA === undefined
  const emptyB = valB === undefined
  // Empty / missing / encrypted values MUST stay LAST in both ascending and descending order.
  if (emptyA && emptyB) return 0
  if (emptyA) return 1
  if (emptyB) return -1

  return factor * FIELD_KIND_SPECS[fieldDef.kind].compareValues(valA, valB)
}

export function sortRecordsBySpecs(
  schema: SchemaConfig,
  records: readonly ParsedRecord[],
  sortSpecs: readonly SortSpec[]
): readonly ParsedRecord[] {
  if (records.length <= 1) {
    return records
  }
  const compiled = getCompiledSchema(schema)
  type ActiveSortEntry =
    | { readonly kind: 'system-id'; readonly factor: number; readonly fieldId: string }
    | { readonly kind: 'system-template'; readonly factor: number; readonly fieldId: string }
    | {
        readonly kind: 'field'
        readonly factor: number
        readonly fieldId: string
        readonly fieldKind: FieldKind
        readonly isEmpty: (value: FieldValue | undefined) => boolean
      }
  const activeSpecs: ActiveSortEntry[] = []
  for (const spec of sortSpecs) {
    const factor = spec.direction === 'desc' ? -1 : 1
    if (spec.field === SYSTEM_COL_ID) {
      activeSpecs.push({ kind: 'system-id', factor, fieldId: spec.field })
      continue
    }
    if (spec.field === SYSTEM_COL_TEMPLATE) {
      activeSpecs.push({ kind: 'system-template', factor, fieldId: spec.field })
      continue
    }
    const fieldDef = Object.hasOwn(schema.fields, spec.field)
      ? schema.fields[spec.field]
      : undefined
    if (!fieldDef || FIELD_KIND_SPECS[fieldDef.kind].alwaysEncrypted) {
      continue
    }
    activeSpecs.push({
      kind: 'field',
      factor,
      fieldId: spec.field,
      fieldKind: fieldDef.kind,
      isEmpty: FIELD_KIND_SPECS[fieldDef.kind].isEmpty
    })
  }

  const decorated = records.map((record) => {
    const shortId = deriveRecordShortId(record)
    const tpl = compiled.templates.get(record.templateId)
    const keys: PreparedSortValue[] = activeSpecs.map((entry) => {
      if (entry.kind === 'system-id') {
        return { t: 'id', raw: shortId }
      }
      if (entry.kind === 'system-template') {
        return {
          t: 'coll',
          raw: compiled.templateNames.get(record.templateId) ?? record.templateId
        }
      }
      const tplField = tpl?.fieldById.get(entry.fieldId)
      if (!tplField || tplField.protection === 'encrypted') {
        return null
      }
      const stored = Object.hasOwn(record.fields, entry.fieldId)
        ? record.fields[entry.fieldId]
        : undefined
      if (!stored || stored.state !== 'public' || stored.value === undefined) {
        return null
      }
      const value = stored.value
      if (entry.isEmpty(value)) {
        return null
      }
      if (
        entry.fieldKind === 'number' &&
        (typeof value === 'number' || isExactNumberValue(value))
      ) {
        return { t: 'num', num: normalizeNumericForSort(value) }
      }
      if (entry.fieldKind === 'boolean' && typeof value === 'boolean') {
        return { t: 'bool', bool: value }
      }
      const raw =
        entry.fieldKind === 'date'
          ? computeDateSortKey(toComparableString(value))
          : toComparableString(value)
      return { t: 'str', lower: raw.toLowerCase(), raw }
    })
    return { record, shortId, keys }
  })

  decorated.sort((a, b) => {
    for (let i = 0; i < activeSpecs.length; i += 1) {
      const entry = activeSpecs[i]
      if (!entry) continue
      const cmp = comparePreparedValues(a.keys[i] ?? null, b.keys[i] ?? null, entry.factor)
      if (cmp !== 0) return cmp
    }
    return SHORT_ID_COLLATOR.compare(a.shortId, b.shortId)
  })

  return decorated.map((item) => item.record)
}

export type ViewLayoutTarget =
  | { readonly kind: 'split'; readonly templateId: string }
  | { readonly kind: 'merged' }

export type TableLayoutPatch =
  | {
      readonly kind: 'set-column-width'
      readonly columnId: string
      readonly expectedWidth: number | undefined
      readonly nextWidth: number
      readonly fallbackColumns?: readonly string[]
    }
  | {
      readonly kind: 'reset-column-width'
      readonly columnId: string
    }
  | {
      readonly kind: 'reset-widths'
    }
  | { readonly kind: 'set-columns'; readonly columns: readonly string[] }
  | {
      readonly kind: 'set-sort'
      readonly sort: readonly SortSpec[]
      readonly fallbackColumns: readonly string[]
    }

export type ApplyViewLayoutPatchResult =
  | { readonly ok: true; readonly views: ViewsConfig }
  | { readonly ok: false; readonly reason: 'not-found' | 'conflict'; readonly detail: string }

export function applyViewLayoutPatch(
  latestViews: ViewsConfig,
  viewId: string,
  target: ViewLayoutTarget,
  patch: TableLayoutPatch
): ApplyViewLayoutPatchResult {
  const view = latestViews.views.find((item) => item.id === viewId)
  if (!view) {
    return {
      ok: false,
      reason: 'not-found',
      detail: `View "${viewId}" no longer exists.`
    }
  }
  if (target.kind === 'split' && !view.templates.includes(target.templateId)) {
    return {
      ok: false,
      reason: 'not-found',
      detail: `Template "${target.templateId}" is no longer in view "${viewId}".`
    }
  }

  const prev =
    target.kind === 'merged'
      ? view.merged
      : Object.hasOwn(view.tables, target.templateId)
        ? view.tables[target.templateId]
        : undefined

  let nextLayout: TableLayoutConfig
  if (patch.kind === 'set-column-width') {
    const latestWidth =
      prev?.widths && Object.hasOwn(prev.widths, patch.columnId)
        ? prev.widths[patch.columnId]
        : undefined
    const clampedNext = clampColumnWidth(patch.nextWidth)
    if (latestWidth !== patch.expectedWidth && latestWidth !== clampedNext) {
      return {
        ok: false,
        reason: 'conflict',
        detail: `Column "${patch.columnId}" width changed externally.`
      }
    }
    nextLayout = {
      ...(prev ?? { columns: [...(patch.fallbackColumns ?? [])] }),
      widths: {
        ...prev?.widths,
        [patch.columnId]: clampedNext
      }
    }
  } else if (patch.kind === 'reset-column-width') {
    if (!prev?.widths || !Object.hasOwn(prev.widths, patch.columnId)) {
      return { ok: true, views: latestViews }
    }
    const nextWidths: Record<string, number> = {}
    for (const [colId, width] of Object.entries(prev.widths)) {
      if (colId !== patch.columnId) nextWidths[colId] = width
    }
    const { widths: _prevWidths, ...restPrev } = prev
    nextLayout = Object.keys(nextWidths).length > 0 ? { ...restPrev, widths: nextWidths } : restPrev
  } else if (patch.kind === 'reset-widths') {
    if (!prev?.widths || Object.keys(prev.widths).length === 0) {
      return { ok: true, views: latestViews }
    }
    const { widths: _prevWidths, ...restPrev } = prev
    nextLayout = restPrev
  } else if (patch.kind === 'set-columns') {
    const nextCols = [...patch.columns]
    const nextColSet = new Set(nextCols)
    const { sort: prevSort, ...restPrev } = prev ?? { columns: nextCols }
    const keptSort = prevSort?.filter(
      (rule) =>
        rule.field === SYSTEM_COL_ID ||
        rule.field === SYSTEM_COL_TEMPLATE ||
        nextColSet.has(rule.field)
    )
    nextLayout = {
      ...restPrev,
      columns: nextCols,
      ...(keptSort && keptSort.length > 0 ? { sort: keptSort } : {})
    }
  } else {
    nextLayout = {
      ...(prev ?? { columns: [...patch.fallbackColumns] }),
      sort: [...patch.sort]
    }
  }

  return {
    ok: true,
    views: updateViewTableLayout(latestViews, viewId, target, () => nextLayout)
  }
}

export function updateViewTableLayout(
  views: ViewsConfig,
  viewId: string,
  target: ViewLayoutTarget,
  updater: (prev: TableLayoutConfig | undefined) => TableLayoutConfig
): ViewsConfig {
  return {
    ...views,
    views: views.views.map((view) => {
      if (view.id !== viewId) return view
      if (target.kind === 'merged') {
        return {
          ...view,
          merged: updater(view.merged)
        }
      }
      const prev = Object.hasOwn(view.tables, target.templateId)
        ? view.tables[target.templateId]
        : undefined
      return {
        ...view,
        tables: {
          ...view.tables,
          [target.templateId]: updater(prev)
        }
      }
    })
  }
}

export function createViewInConfig(
  views: ViewsConfig,
  input: {
    readonly name: string
    readonly description?: string
    readonly templates: readonly string[]
    readonly setAsDefault?: boolean
  }
): { readonly views: ViewsConfig; readonly viewId: string } {
  const existingIds = new Set(views.views.map((view) => view.id))
  existingIds.add(ALL_RECORDS_VIEW_ID)
  const viewId = generateSchemaEntityId('v', existingIds)
  const trimmedDescription = input.description?.trim()
  const nextView: ViewConfig = {
    id: viewId,
    name: input.name.trim(),
    ...(trimmedDescription ? { description: trimmedDescription } : {}),
    templates: [...new Set(input.templates)],
    tables: {}
  }
  return {
    viewId,
    views: {
      ...views,
      ...(input.setAsDefault ? { defaultView: viewId } : {}),
      views: [...views.views, nextView]
    }
  }
}

export function updateViewInConfig(
  views: ViewsConfig,
  viewId: string,
  input: {
    readonly name: string
    readonly description?: string
    readonly templates: readonly string[]
    readonly setAsDefault?: boolean
  }
): ViewsConfig {
  const nextTemplates = [...new Set(input.templates)]
  const allowed = new Set(nextTemplates)
  const nextViewsList = views.views.map((view) => {
    if (view.id !== viewId) return view
    const nextTables: Record<string, TableLayoutConfig> = {}
    for (const [tplId, layout] of Object.entries(view.tables)) {
      if (allowed.has(tplId)) {
        nextTables[tplId] = layout
      }
    }
    const nextDescription =
      input.description === undefined ? view.description : input.description.trim() || undefined
    return {
      id: view.id,
      name: input.name.trim(),
      ...(nextDescription !== undefined ? { description: nextDescription } : {}),
      templates: nextTemplates,
      tables: nextTables,
      ...(view.merged !== undefined ? { merged: view.merged } : {})
    }
  })

  let nextDefaultView = views.defaultView ?? ALL_RECORDS_VIEW_ID
  if (input.setAsDefault === true) {
    nextDefaultView = viewId
  } else if (input.setAsDefault === false && views.defaultView === viewId) {
    nextDefaultView = ALL_RECORDS_VIEW_ID
  }

  return {
    ...views,
    defaultView: nextDefaultView,
    views: nextViewsList
  }
}

export function removeTemplateFromViewInConfig(
  views: ViewsConfig,
  viewId: string,
  templateId: string
): ViewsConfig {
  return {
    ...views,
    views: views.views.map((view) => {
      if (view.id !== viewId) return view
      const nextTables: Record<string, TableLayoutConfig> = {}
      for (const [tplId, layout] of Object.entries(view.tables)) {
        if (tplId !== templateId) {
          nextTables[tplId] = layout
        }
      }
      return {
        ...view,
        templates: view.templates.filter((id) => id !== templateId),
        tables: nextTables
      }
    })
  }
}

export function addTemplateToViewInConfig(
  views: ViewsConfig,
  viewId: string,
  templateId: string
): ViewsConfig {
  return {
    ...views,
    views: views.views.map((view) => {
      if (view.id !== viewId || view.templates.includes(templateId)) return view
      return {
        ...view,
        templates: [...view.templates, templateId]
      }
    })
  }
}

export function deleteViewInConfig(views: ViewsConfig, viewId: string): ViewsConfig {
  return {
    ...views,
    defaultView:
      views.defaultView === viewId
        ? ALL_RECORDS_VIEW_ID
        : (views.defaultView ?? ALL_RECORDS_VIEW_ID),
    views: views.views.filter((view) => view.id !== viewId)
  }
}

export function reorderViewsInConfig(
  views: ViewsConfig,
  viewId: string,
  delta: -1 | 1
): ViewsConfig {
  const index = views.views.findIndex((view) => view.id === viewId)
  if (index === -1) return views
  const targetIndex = index + delta
  if (targetIndex < 0 || targetIndex >= views.views.length) return views
  const copy = [...views.views]
  const current = copy[index]
  const target = copy[targetIndex]
  if (!current || !target) return views
  copy[index] = target
  copy[targetIndex] = current
  return {
    ...views,
    views: copy
  }
}

export function setDefaultViewInConfig(views: ViewsConfig, viewId: string): ViewsConfig {
  const target =
    viewId === ALL_RECORDS_VIEW_ID || views.views.some((view) => view.id === viewId)
      ? viewId
      : ALL_RECORDS_VIEW_ID
  if ((views.defaultView ?? ALL_RECORDS_VIEW_ID) === target) return views
  return {
    ...views,
    defaultView: target
  }
}
