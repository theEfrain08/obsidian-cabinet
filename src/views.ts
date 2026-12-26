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

export const DEFAULT_COLUMN_WIDTH = 160
export const MIN_COLUMN_WIDTH = 90
export const MAX_COLUMN_WIDTH = 520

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

export function isColumnPublicSortable(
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
): readonly string[] {
  const fieldDef = Object.hasOwn(schema.fields, fieldId) ? schema.fields[fieldId] : undefined
  if (!fieldDef || FIELD_KIND_SPECS[fieldDef.kind].alwaysEncrypted) {
    return []
  }
  const unique = new Set<string>()
  for (const record of records) {
    const cell = getTableCellValue(schema, record, fieldId)
    if (!cell || cell.status !== 'public' || cell.value === undefined) continue
    for (const val of extractFilterValues(fieldDef.kind, cell.value)) {
      unique.add(val)
    }
  }
  return [...unique].toSorted((a, b) => FILTER_VALUE_COLLATOR.compare(a, b))
}

export function matchesColumnFilters(
  schema: SchemaConfig,
  record: ParsedRecord,
  filters: Readonly<Record<string, string>>
): boolean {
  for (const [fieldId, target] of Object.entries(filters)) {
    if (target.length === 0) continue
    const fieldDef = Object.hasOwn(schema.fields, fieldId) ? schema.fields[fieldId] : undefined
    if (!fieldDef || FIELD_KIND_SPECS[fieldDef.kind].alwaysEncrypted) {
      return false
    }
    const cell = getTableCellValue(schema, record, fieldId)
    if (!cell || cell.status !== 'public' || cell.value === undefined) {
      return false
    }
    const values = extractFilterValues(fieldDef.kind, cell.value)
    if (!values.includes(target)) {
      return false
    }
  }
  return true
}

export function pruneInvalidColumnFilters(
  filterableFieldIds: ReadonlySet<string>,
  filters: Readonly<Record<string, string>>
): {
  readonly nextFilters: Readonly<Record<string, string>>
  readonly droppedFieldIds: readonly string[]
} {
  const nextFilters: Record<string, string> = {}
  const droppedFieldIds: string[] = []
  for (const [fieldId, value] of Object.entries(filters)) {
    if (value.length === 0) continue
    if (filterableFieldIds.has(fieldId)) {
      nextFilters[fieldId] = value
    } else {
      droppedFieldIds.push(fieldId)
    }
  }
  return { nextFilters, droppedFieldIds }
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
  } else if (patch.kind === 'set-columns') {
    nextLayout = {
      ...prev,
      columns: [...patch.columns]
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
