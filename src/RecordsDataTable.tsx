import {
  columnResizingFeature,
  columnSizingFeature,
  createColumnHelper,
  functionalUpdate,
  tableFeatures,
  useTable
} from '@tanstack/react-table'
import type { ColumnDef, ColumnSizingState } from '@tanstack/react-table'
import {
  ArrowDown as SortArrowDown,
  ArrowUp as SortArrowUp,
  ArrowUpDown as SortArrowUpDown,
  Info
} from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, TouchEvent as ReactTouchEvent } from 'react'
import { useTranslation } from 'react-i18next'

import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Columns3,
  Copy,
  Ellipsis,
  FileText,
  Filter,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X
} from '@/components/animate-ui/icons'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select } from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'

import { formatDisplayFieldValue, getCurrentDisplayLanguage } from './i18n'
import { OPTION_COLOR_BADGE_CLASSES, OptionIconView } from './OptionIconView'
import { findMatchingOption, getTableCellValue, matchesSearchQuery } from './records'
import type {
  ParsedRecord,
  SchemaConfig,
  SearchIndexEntry,
  SortDirection,
  SortSpec,
  TableLayoutConfig
} from './records'
import {
  DEFAULT_COLUMN_WIDTH,
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  SYSTEM_COL_ID,
  SYSTEM_COL_TEMPLATE,
  clampColumnWidth,
  collectColumnFilterOptions,
  matchesColumnFilters,
  resolveActiveTableModel,
  sortRecordsBySpecs
} from './views'
import type { AvailableTableColumn, TableLayoutPatch } from './views'

const VIRTUALIZE_THRESHOLD = 80
const ROW_HEIGHT_ESTIMATE = 52
const OVERSCAN_ROWS = 8
const DEFAULT_VIEWPORT_HEIGHT = 420

const TABLE_FEATURES = tableFeatures({
  columnSizingFeature,
  columnResizingFeature
})

const POPOVER_SELECT_CLASS = 'h-8 w-full text-cb-body-sm'

export interface IndexedTableRecord {
  readonly record: ParsedRecord
  readonly shortId: string
  readonly templateName: string
  readonly summary: readonly string[]
  readonly searchEntry?: SearchIndexEntry
}

const columnHelper = createColumnHelper<typeof TABLE_FEATURES, IndexedTableRecord>()

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function encodeSortKey(sort: readonly SortSpec[]): string {
  return sort.map((s) => `${s.field}\u001e${s.direction}`).join('\u001f')
}

function decodeSortKey(key: string): readonly SortSpec[] {
  if (key.length === 0) return []
  const out: SortSpec[] = []
  for (const part of key.split('\u001f')) {
    const sep = part.lastIndexOf('\u001e')
    if (sep <= 0) continue
    const field = part.slice(0, sep)
    const dir = part.slice(sep + 1)
    if (dir === 'asc' || dir === 'desc') {
      out.push({ field, direction: dir })
    }
  }
  return out
}

function encodeWidthsKey(widths: Readonly<Record<string, number>>): string {
  return Object.entries(widths)
    .map(([k, v]) => `${k}\u001e${v}`)
    .join('\u001f')
}

function decodeWidthsKey(key: string): Readonly<Record<string, number>> {
  if (key.length === 0) return {}
  const out: Record<string, number> = {}
  for (const part of key.split('\u001f')) {
    const sep = part.lastIndexOf('\u001e')
    if (sep <= 0) continue
    const k = part.slice(0, sep)
    const v = Number(part.slice(sep + 1))
    if (Number.isFinite(v)) out[k] = v
  }
  return out
}

function RecordIdCell({
  row,
  isPrimary,
  isSelected,
  onSelectRecord
}: {
  readonly row: IndexedTableRecord
  readonly isPrimary: boolean
  readonly isSelected: boolean
  readonly onSelectRecord: (recordPath: string) => void
}) {
  if (!isPrimary) {
    return (
      <span
        className={cn(
          'block max-w-full truncate font-cb-mono text-cb-caption text-cb-faint tabular-nums',
          isSelected && 'text-cb-accent'
        )}
      >
        {row.shortId}
      </span>
    )
  }
  const ariaLabel =
    row.summary.length > 0 ? `${row.shortId} · ${row.summary.join(' · ')}` : row.shortId
  return (
    <button
      type="button"
      data-slot="record-select-btn"
      aria-label={ariaLabel}
      aria-pressed={isSelected}
      className={cn(
        'max-w-full truncate font-cb-mono text-cb-caption-lg font-normal text-cb-label tabular-nums hover:text-cb-accent hover:underline',
        isSelected && 'font-cb-heading text-cb-accent'
      )}
      onClick={(event) => {
        event.stopPropagation()
        onSelectRecord(row.record.path)
      }}
    >
      {row.shortId}
    </button>
  )
}

function RecordTemplateCell({ name }: { readonly name: string }) {
  return (
    <Badge variant="neutral" className="h-cb-badge-md px-1.5 text-cb-badge">
      {name}
    </Badge>
  )
}

function RecordDataCell({
  schema,
  record,
  col,
  iconAssetsById,
  displayLanguage,
  emptyLabel,
  conflictLabel,
  pendingLabel,
  encryptedMask,
  primaryButton
}: {
  readonly schema: SchemaConfig
  readonly record: ParsedRecord
  readonly col: AvailableTableColumn
  readonly iconAssetsById: Readonly<Record<string, string>>
  readonly displayLanguage: ReturnType<typeof getCurrentDisplayLanguage>
  readonly emptyLabel: string
  readonly conflictLabel: string
  readonly pendingLabel: string
  readonly encryptedMask: string
  readonly primaryButton?: {
    readonly row: IndexedTableRecord
    readonly isSelected: boolean
    readonly onSelectRecord: (recordPath: string) => void
  }
}) {
  const cell = getTableCellValue(schema, record, col.fieldId)

  const renderContent = () => {
    if (!cell || cell.status === 'empty') {
      return <span className="text-cb-faint">{emptyLabel}</span>
    }
    if (cell.status === 'conflict') {
      return (
        <Badge variant="destructive" className="h-cb-badge-md px-1.5 text-cb-badge">
          {conflictLabel}
        </Badge>
      )
    }
    if (cell.status === 'pending-encryption') {
      return (
        <span className="inline-flex items-center gap-1.5">
          <span className="font-cb-mono text-cb-label">{encryptedMask}</span>
          <Badge variant="warn" className="h-cb-badge-md px-1.5 text-cb-badge">
            {pendingLabel}
          </Badge>
        </span>
      )
    }
    if (cell.status === 'encrypted') {
      return <span className="font-cb-mono text-cb-label">{encryptedMask}</span>
    }
    if (cell.value === undefined) {
      return <span className="text-cb-faint">{emptyLabel}</span>
    }
    if (col.kind === 'choice' && isStringList(cell.value)) {
      return (
        <div className="flex items-center gap-1 overflow-hidden">
          {cell.value.map((val) => {
            const matched = findMatchingOption(schema, col.listId, val)
            return (
              <Badge
                key={val}
                variant="soft"
                className={cn(
                  'h-cb-badge-md px-1.5 text-cb-badge',
                  matched?.color ? OPTION_COLOR_BADGE_CLASSES[matched.color] : undefined
                )}
              >
                {matched?.icon ? (
                  <OptionIconView
                    icon={matched.icon}
                    iconAssetsById={iconAssetsById}
                    fallbackText={val}
                    className="mr-0.5 size-3.5"
                  />
                ) : null}
                {val}
              </Badge>
            )
          })}
        </div>
      )
    }
    const displayText = formatDisplayFieldValue(col.kind, cell.value, displayLanguage)
    if (col.kind === 'platform') {
      const matched = findMatchingOption(schema, col.listId, displayText)
      return (
        <span className="inline-flex max-w-full min-w-0 items-center gap-1.5">
          <OptionIconView
            icon={matched?.icon}
            iconAssetsById={iconAssetsById}
            fallbackText={displayText}
            className="size-4"
          />
          <span className="truncate">{displayText}</span>
        </span>
      )
    }
    return (
      <span className={cn('block truncate', col.kind === 'number' && 'font-cb-mono tabular-nums')}>
        {displayText}
      </span>
    )
  }

  if (!primaryButton) {
    return renderContent()
  }

  const { row, isSelected, onSelectRecord } = primaryButton
  const ariaLabel =
    row.summary.length > 0 ? `${row.shortId} · ${row.summary.join(' · ')}` : row.shortId

  return (
    <button
      type="button"
      data-slot="record-select-btn"
      aria-label={ariaLabel}
      aria-pressed={isSelected}
      className={cn(
        'inline-flex max-w-full min-w-0 items-center justify-start gap-1.5 text-left text-cb-body font-cb-body text-cb-ink transition-colors hover:text-cb-accent',
        isSelected && 'font-cb-heading text-cb-accent'
      )}
      onClick={(event) => {
        event.stopPropagation()
        onSelectRecord(row.record.path)
      }}
    >
      {renderContent()}
    </button>
  )
}

function AliasTooltipButton({
  col,
  portalContainer
}: {
  readonly col: AvailableTableColumn
  readonly portalContainer?: HTMLElement | null
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const hasContent = col.aliases.length > 0 || Boolean(col.description)
  if (!hasContent) return null

  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        type="button"
        aria-label={t('workbench.table.aliasHintAria', { column: col.label })}
        className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-cb-faint transition-colors hover:text-cb-accent focus-visible:text-cb-accent"
        onClick={(evt) => {
          evt.stopPropagation()
          setOpen((prev) => !prev)
        }}
        onMouseDown={(evt) => evt.stopPropagation()}
      >
        <Info className="size-3" aria-hidden="true" />
      </TooltipTrigger>
      <TooltipContent container={portalContainer ?? null}>
        <div className="flex flex-col gap-1">
          {col.aliases.map((alias) => (
            <div key={alias.templateId} className="flex flex-col gap-0.5">
              <div className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="text-cb-label">{alias.templateName}</span>
                <span className="text-cb-faint" aria-hidden="true">
                  →
                </span>
                <span className="font-cb-heading text-cb-ink">{alias.label}</span>
              </div>
              {alias.description ? (
                <p className="text-cb-caption-sm text-cb-label">{alias.description}</p>
              ) : null}
            </div>
          ))}
          {col.aliases.length === 0 && col.description ? (
            <p className="text-cb-label">{col.description}</p>
          ) : null}
        </div>
      </TooltipContent>
    </Tooltip>
  )
}

function adjustScrollToMountedRow(scrollContainer: HTMLElement, rowEl: HTMLElement): void {
  const containerRect = scrollContainer.getBoundingClientRect()
  const rowRect = rowEl.getBoundingClientRect()
  if (containerRect.height === 0 && rowRect.height === 0) return
  const theadHeight = scrollContainer.querySelector('thead')?.getBoundingClientRect().height ?? 0
  const visibleTop = containerRect.top + theadHeight
  const visibleBottom = containerRect.bottom
  let delta = 0
  if (rowRect.top < visibleTop) {
    delta = rowRect.top - visibleTop
  } else if (rowRect.bottom > visibleBottom) {
    delta = rowRect.bottom - visibleBottom
  }
  if (delta !== 0) {
    scrollContainer.scrollTop = Math.max(0, scrollContainer.scrollTop + delta)
    scrollContainer.dispatchEvent(new Event('scroll'))
  }
}

function findRowByRecordPath(scrollContainer: HTMLElement, recordPath: string): HTMLElement | null {
  const rows = scrollContainer.querySelectorAll<HTMLElement>('tbody tr[data-record-path]')
  for (const row of rows) {
    if (row.getAttribute('data-record-path') === recordPath) {
      return row
    }
  }
  return null
}

export interface RecordsDataTableProps {
  readonly tableKey: string
  readonly title: string
  readonly schema: SchemaConfig
  readonly templateIds: readonly string[]
  readonly merged: boolean
  readonly showTemplateColumn: boolean
  readonly layout?: TableLayoutConfig
  readonly filterSourceRecords: readonly ParsedRecord[]
  readonly rows: readonly IndexedTableRecord[]
  readonly searchQuery?: string
  readonly columnFilters: Readonly<Record<string, string>>
  readonly iconAssetsById: Readonly<Record<string, string>>
  readonly selectedRecordPath: string | null
  readonly portalContainer?: HTMLElement | null
  readonly canRemoveTemplate?: boolean
  readonly onRemoveTemplate?: () => void
  readonly onQuickCreate?: () => void
  readonly onSelectRecord: (recordPath: string) => void
  readonly onCopyPrimaryValue?: (record: ParsedRecord) => void
  readonly onEditRecord?: (recordPath: string) => void
  readonly onOpenRecordNote?: (recordPath: string) => void
  readonly onDeleteRecord?: (recordPath: string) => void
  readonly canWriteRecord?: (record: ParsedRecord) => boolean
  readonly onColumnFiltersChange: (nextFilters: Readonly<Record<string, string>>) => void
  readonly onCommitLayout: (nextLayout: TableLayoutConfig) => void
  readonly onCommitLayoutPatch?: (patch: TableLayoutPatch) => void
}

export function RecordsDataTable({
  tableKey,
  title,
  schema,
  templateIds,
  merged,
  showTemplateColumn,
  layout,
  filterSourceRecords,
  rows,
  searchQuery = '',
  columnFilters,
  iconAssetsById,
  selectedRecordPath,
  portalContainer,
  canRemoveTemplate,
  onRemoveTemplate,
  onQuickCreate,
  onSelectRecord,
  onCopyPrimaryValue,
  onEditRecord,
  onOpenRecordNote,
  onDeleteRecord,
  canWriteRecord,
  onColumnFiltersChange,
  onCommitLayout,
  onCommitLayoutPatch
}: RecordsDataTableProps) {
  const { t, i18n } = useTranslation()
  const displayLanguage = getCurrentDisplayLanguage(i18n)
  const captionId = useId()
  const [selectedFilterField, setSelectedFilterField] = useState('')
  const [sortAnnouncement, setSortAnnouncement] = useState('')
  const [addSortField, setAddSortField] = useState('')
  const [contextRow, setContextRow] = useState<IndexedTableRecord | null>(null)
  const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null)
  const scrollTargetRef = useRef<HTMLElement | null>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(DEFAULT_VIEWPORT_HEIGHT)
  const [dragPreview, setDragPreview] = useState<{
    readonly colId: string
    readonly width: number
  } | null>(null)
  const activeDragCleanupRef = useRef<(() => void) | null>(null)
  const activeDragDocRef = useRef<Document | null>(null)
  const onCommitLayoutPatchRef = useRef(onCommitLayoutPatch)

  useEffect(() => {
    onCommitLayoutPatchRef.current = onCommitLayoutPatch
  }, [onCommitLayoutPatch])

  const portalDoc = portalContainer?.ownerDocument ?? null
  useEffect(() => {
    if (activeDragDocRef.current !== null && activeDragDocRef.current !== portalDoc) {
      activeDragCleanupRef.current?.()
      activeDragCleanupRef.current = null
    }
    return () => {
      activeDragCleanupRef.current?.()
      activeDragCleanupRef.current = null
    }
  }, [portalDoc])

  const model = useMemo(
    () => resolveActiveTableModel(schema, templateIds, merged, layout),
    [schema, templateIds, merged, layout]
  )

  const columnById = useMemo(
    () => new Map(model.availableColumns.map((col) => [col.fieldId, col])),
    [model.availableColumns]
  )

  const filterableColumns = useMemo(
    () => model.availableColumns.filter((col) => col.filterable),
    [model.availableColumns]
  )

  const activeFilterFieldId = useMemo(() => {
    if (
      selectedFilterField.length > 0 &&
      filterableColumns.some((col) => col.fieldId === selectedFilterField)
    ) {
      return selectedFilterField
    }
    const platformCol = filterableColumns.find((col) => col.kind === 'platform')
    return platformCol?.fieldId ?? filterableColumns[0]?.fieldId ?? ''
  }, [selectedFilterField, filterableColumns])

  const filterOptions = useMemo(
    () =>
      activeFilterFieldId
        ? collectColumnFilterOptions(schema, filterSourceRecords, activeFilterFieldId)
        : [],
    [schema, filterSourceRecords, activeFilterFieldId]
  )

  const sortKey = useMemo(() => encodeSortKey(model.sort), [model.sort])
  const stableSortSpecs = useMemo(() => decodeSortKey(sortKey), [sortKey])

  const widthsKey = useMemo(() => encodeWidthsKey(model.widths), [model.widths])
  const stableWidths = useMemo(() => decodeWidthsKey(widthsKey), [widthsKey])

  const activeSortRules = stableSortSpecs

  const sortableColumns = useMemo(() => {
    const out: Array<{ readonly fieldId: string; readonly label: string }> = [
      { fieldId: SYSTEM_COL_ID, label: t('workbench.table.idColumn') }
    ]
    if (showTemplateColumn) {
      out.push({ fieldId: SYSTEM_COL_TEMPLATE, label: t('workbench.table.templateColumn') })
    }
    for (const col of model.availableColumns) {
      if (col.sortable) {
        out.push({
          fieldId: col.fieldId,
          label: merged ? col.disambiguatedLabel : col.label
        })
      }
    }
    return out
  }, [model.availableColumns, showTemplateColumn, merged, t])

  const sortableLabelById = useMemo(
    () => new Map(sortableColumns.map((col) => [col.fieldId, col.label])),
    [sortableColumns]
  )

  const unusedSortableColumns = useMemo(
    () =>
      sortableColumns.filter((col) => !activeSortRules.some((rule) => rule.field === col.fieldId)),
    [sortableColumns, activeSortRules]
  )

  // Sort base rows BEFORE applying searchQuery & columnFilters so typing performs 0 re-sorts.
  const sortedBaseRows = useMemo(() => {
    const recordMap = new Map(rows.map((item) => [item.record.path, item]))
    const orderedRecords = sortRecordsBySpecs(
      schema,
      rows.map((item) => item.record),
      stableSortSpecs
    )
    const out: IndexedTableRecord[] = []
    for (const record of orderedRecords) {
      const matched = recordMap.get(record.path)
      if (matched) out.push(matched)
    }
    return out
  }, [schema, rows, stableSortSpecs])

  const hasColumnFilters = useMemo(() => Object.keys(columnFilters).length > 0, [columnFilters])

  const visibleRows = useMemo(() => {
    const hasSearch = searchQuery.trim().length > 0
    if (!hasSearch && !hasColumnFilters) return sortedBaseRows
    return sortedBaseRows.filter((item) => {
      if (hasSearch && item.searchEntry && !matchesSearchQuery(item.searchEntry, searchQuery)) {
        return false
      }
      if (hasColumnFilters && !matchesColumnFilters(schema, item.record, columnFilters)) {
        return false
      }
      return true
    })
  }, [sortedBaseRows, searchQuery, hasColumnFilters, schema, columnFilters])

  const isVirtualized = visibleRows.length > VIRTUALIZE_THRESHOLD

  useEffect(() => {
    if (!scrollEl || !isVirtualized) return undefined
    const win = scrollEl.ownerDocument.defaultView
    let rafId = 0
    const syncMetrics = () => {
      setScrollTop(scrollEl.scrollTop)
      setViewportHeight(scrollEl.clientHeight > 0 ? scrollEl.clientHeight : DEFAULT_VIEWPORT_HEIGHT)
    }
    syncMetrics()
    const onScroll = () => {
      if (win?.requestAnimationFrame) {
        if (rafId !== 0) win.cancelAnimationFrame(rafId)
        rafId = win.requestAnimationFrame(() => {
          rafId = 0
          setScrollTop(scrollEl.scrollTop)
        })
      } else {
        setScrollTop(scrollEl.scrollTop)
      }
    }
    scrollEl.addEventListener('scroll', onScroll, { passive: true })
    let resizeObserver: ResizeObserver | null = null
    if (win && 'ResizeObserver' in win) {
      resizeObserver = new win.ResizeObserver(() => {
        setViewportHeight(
          scrollEl.clientHeight > 0 ? scrollEl.clientHeight : DEFAULT_VIEWPORT_HEIGHT
        )
      })
      resizeObserver.observe(scrollEl)
    }
    return () => {
      scrollEl.removeEventListener('scroll', onScroll)
      if (rafId !== 0 && win?.cancelAnimationFrame) {
        win.cancelAnimationFrame(rafId)
      }
      resizeObserver?.disconnect()
    }
  }, [scrollEl, isVirtualized])

  const lastAutoScrolledPathRef = useRef<string | null>(null)
  const pendingMeasurePathRef = useRef<string | null>(null)
  useEffect(() => {
    const target = scrollTargetRef.current
    if (!isVirtualized || !target || !selectedRecordPath) {
      lastAutoScrolledPathRef.current = selectedRecordPath
      pendingMeasurePathRef.current = null
      return
    }
    if (lastAutoScrolledPathRef.current === selectedRecordPath) return
    lastAutoScrolledPathRef.current = selectedRecordPath
    const mounted = findRowByRecordPath(target, selectedRecordPath)
    if (mounted) {
      pendingMeasurePathRef.current = null
      adjustScrollToMountedRow(target, mounted)
      return
    }
    const idx = visibleRows.findIndex((item) => item.record.path === selectedRecordPath)
    if (idx === -1) return
    const vpHeight = target.clientHeight > 0 ? target.clientHeight : DEFAULT_VIEWPORT_HEIGHT
    const rowTop = idx * ROW_HEIGHT_ESTIMATE
    const nextTop = Math.max(0, rowTop - vpHeight / 2 + ROW_HEIGHT_ESTIMATE / 2)
    pendingMeasurePathRef.current = selectedRecordPath
    target.scrollTop = nextTop
    target.dispatchEvent(new Event('scroll'))
  }, [isVirtualized, selectedRecordPath, visibleRows])

  const maxScrollTop = Math.max(0, visibleRows.length * ROW_HEIGHT_ESTIMATE - viewportHeight)
  const clampedScrollTop = Math.min(Math.max(0, scrollTop), maxScrollTop)
  const startIndex = isVirtualized
    ? Math.max(0, Math.floor(clampedScrollTop / ROW_HEIGHT_ESTIMATE) - OVERSCAN_ROWS)
    : 0
  const visibleWindowCount = Math.ceil(viewportHeight / ROW_HEIGHT_ESTIMATE) + OVERSCAN_ROWS * 2
  const endIndex = isVirtualized
    ? Math.min(visibleRows.length, startIndex + visibleWindowCount)
    : visibleRows.length

  const topSpacerHeight = isVirtualized ? startIndex * ROW_HEIGHT_ESTIMATE : 0
  const bottomSpacerHeight = isVirtualized
    ? Math.max(0, (visibleRows.length - endIndex) * ROW_HEIGHT_ESTIMATE)
    : 0
  const sortedRows = useMemo(
    () => (isVirtualized ? visibleRows.slice(startIndex, endIndex) : visibleRows),
    [isVirtualized, visibleRows, startIndex, endIndex]
  )

  useEffect(() => {
    const pendingPath = pendingMeasurePathRef.current
    const target = scrollTargetRef.current
    if (!isVirtualized || !pendingPath || !target) return
    if (!sortedRows.some((item) => item.record.path === pendingPath)) return
    const mounted = findRowByRecordPath(target, pendingPath)
    if (!mounted) return
    pendingMeasurePathRef.current = null
    adjustScrollToMountedRow(target, mounted)
  }, [isVirtualized, sortedRows])

  const persistedSizing = useMemo<ColumnSizingState>(() => {
    const map: ColumnSizingState = {
      [SYSTEM_COL_ID]: 112,
      ...(showTemplateColumn ? { [SYSTEM_COL_TEMPLATE]: 112 } : {})
    }
    for (const [colId, width] of Object.entries(stableWidths)) {
      map[colId] = width
    }
    return map
  }, [stableWidths, showTemplateColumn])

  const commitLayoutWith = (patch: {
    readonly columns?: readonly string[]
    readonly widths?: Readonly<Record<string, number>>
    readonly sort?: readonly { readonly field: string; readonly direction: SortDirection }[]
  }) => {
    const nextColumns = patch.columns ?? model.visibleColumnIds
    const nextWidths = patch.widths ?? model.widths
    const nextSort = patch.sort ?? model.sort
    const nextLayout: TableLayoutConfig = {
      columns: [...nextColumns],
      ...(Object.keys(nextWidths).length > 0 ? { widths: { ...nextWidths } } : {}),
      ...(nextSort.length > 0 ? { sort: [...nextSort] } : {})
    }
    onCommitLayout(nextLayout)
  }

  const columns = useMemo<Array<ColumnDef<typeof TABLE_FEATURES, IndexedTableRecord>>>(() => {
    const emptyLabel = t('workbench.records.valueEmpty')
    const conflictLabel = t('workbench.records.conflictBadge')
    const pendingLabel = t('workbench.records.pendingEncryptionBadge')
    const encryptedMask = t('workbench.records.encryptedMask')

    const visibleDataCols: AvailableTableColumn[] = []
    for (const colId of model.visibleColumnIds) {
      const col = columnById.get(colId)
      if (col) visibleDataCols.push(col)
    }

    const defs: Array<ColumnDef<typeof TABLE_FEATURES, IndexedTableRecord>> = []

    visibleDataCols.forEach((col, index) => {
      const isPrimary = index === 0
      defs.push(
        columnHelper.display({
          id: col.fieldId,
          header: merged ? col.disambiguatedLabel : col.label,
          size: model.widths[col.fieldId] ?? DEFAULT_COLUMN_WIDTH,
          minSize: MIN_COLUMN_WIDTH,
          maxSize: MAX_COLUMN_WIDTH,
          enableResizing: true,
          cell: (ctx) =>
            RecordDataCell({
              schema,
              record: ctx.row.original.record,
              col,
              iconAssetsById,
              displayLanguage,
              emptyLabel,
              conflictLabel,
              pendingLabel,
              encryptedMask,
              ...(isPrimary
                ? {
                    primaryButton: {
                      row: ctx.row.original,
                      isSelected: ctx.row.original.record.path === selectedRecordPath,
                      onSelectRecord
                    }
                  }
                : {})
            })
        })
      )
    })

    if (showTemplateColumn) {
      defs.push(
        columnHelper.display({
          id: SYSTEM_COL_TEMPLATE,
          header: t('workbench.table.templateColumn'),
          size: 112,
          minSize: 80,
          maxSize: 200,
          enableResizing: false,
          cell: (ctx) => RecordTemplateCell({ name: ctx.row.original.templateName })
        })
      )
    }

    defs.push(
      columnHelper.display({
        id: SYSTEM_COL_ID,
        header: t('workbench.table.idColumn'),
        size: 112,
        minSize: 96,
        maxSize: 180,
        enableResizing: false,
        cell: (ctx) =>
          RecordIdCell({
            row: ctx.row.original,
            isPrimary: visibleDataCols.length === 0,
            isSelected: ctx.row.original.record.path === selectedRecordPath,
            onSelectRecord
          })
      })
    )

    return defs
  }, [
    t,
    selectedRecordPath,
    onSelectRecord,
    showTemplateColumn,
    model.visibleColumnIds,
    model.widths,
    columnById,
    merged,
    schema,
    iconAssetsById,
    displayLanguage
  ])

  const table = useTable({
    features: TABLE_FEATURES,
    columns,
    data: sortedRows,
    columnResizeMode: 'onEnd',
    enableColumnResizing: true,
    state: {
      columnSizing: persistedSizing
    },
    onColumnSizingChange: (updater) => {
      const nextSizing = functionalUpdate(updater, persistedSizing)
      const nextWidths: Record<string, number> = {}
      for (const col of model.availableColumns) {
        if (Object.hasOwn(nextSizing, col.fieldId)) {
          const val = nextSizing[col.fieldId]
          if (typeof val === 'number' && Number.isFinite(val)) {
            nextWidths[col.fieldId] = clampColumnWidth(val)
          }
        } else if (Object.hasOwn(model.widths, col.fieldId)) {
          nextWidths[col.fieldId] = model.widths[col.fieldId]!
        }
      }
      commitLayoutWith({ widths: nextWidths })
    }
  })

  const commitSortRules = (nextSort: readonly SortSpec[], announceRule?: SortSpec) => {
    if (onCommitLayoutPatchRef.current) {
      onCommitLayoutPatchRef.current({
        kind: 'set-sort',
        sort: [...nextSort],
        fallbackColumns: model.visibleColumnIds
      })
    } else {
      commitLayoutWith({ sort: [...nextSort] })
    }
    const target = announceRule ?? nextSort[0]
    if (target) {
      const colLabel = sortableLabelById.get(target.field) ?? target.field
      setSortAnnouncement(
        t('workbench.table.sortedAnnouncement', {
          column: colLabel,
          direction:
            target.direction === 'asc'
              ? t('workbench.table.sortAsc')
              : t('workbench.table.sortDesc'),
          count: visibleRows.length
        })
      )
    }
  }

  const handleToggleSort = (fieldId: string, _label: string, secondary: boolean) => {
    if (secondary) {
      const existingIdx = activeSortRules.findIndex((rule) => rule.field === fieldId)
      if (existingIdx !== -1) {
        const existing = activeSortRules[existingIdx]!
        const nextDir: SortDirection = existing.direction === 'asc' ? 'desc' : 'asc'
        const updated = activeSortRules.map((rule, idx) =>
          idx === existingIdx ? { ...rule, direction: nextDir } : rule
        )
        commitSortRules(updated, { field: fieldId, direction: nextDir })
        return
      }
      const nextRule: SortSpec = { field: fieldId, direction: 'asc' }
      commitSortRules([...activeSortRules, nextRule], nextRule)
      return
    }
    const currentPrimary = activeSortRules[0]
    const nextDir: SortDirection =
      currentPrimary?.field === fieldId && currentPrimary.direction === 'asc' ? 'desc' : 'asc'
    const nextRule: SortSpec = { field: fieldId, direction: nextDir }
    commitSortRules([nextRule], nextRule)
  }

  const handleToggleRuleDirection = (fieldId: string) => {
    const updated: SortSpec[] = activeSortRules.map((rule) =>
      rule.field === fieldId
        ? { ...rule, direction: rule.direction === 'asc' ? 'desc' : 'asc' }
        : rule
    )
    const changed = updated.find((rule) => rule.field === fieldId)
    commitSortRules(updated, changed)
  }

  const handleMoveSortRule = (fieldId: string, delta: -1 | 1) => {
    const idx = activeSortRules.findIndex((rule) => rule.field === fieldId)
    const target = idx + delta
    if (idx === -1 || target < 0 || target >= activeSortRules.length) return
    const copy = [...activeSortRules]
    const curr = copy[idx]
    const swap = copy[target]
    if (!curr || !swap) return
    copy[idx] = swap
    copy[target] = curr
    commitSortRules(copy, curr)
  }

  const handleRemoveSortRule = (fieldId: string) => {
    commitSortRules(activeSortRules.filter((rule) => rule.field !== fieldId))
  }

  const handleStartColumnDrag = (
    evt: ReactMouseEvent<HTMLDivElement> | ReactTouchEvent<HTMLDivElement>,
    colId: string,
    startWidth: number
  ) => {
    const isTouch = 'touches' in evt
    const startX = isTouch ? evt.touches[0]?.clientX : evt.clientX
    if (startX === undefined) return
    if (!isTouch) {
      evt.preventDefault()
    }
    evt.stopPropagation()

    const doc = evt.currentTarget.ownerDocument
    activeDragCleanupRef.current?.()
    const expectedWidth = Object.hasOwn(model.widths, colId) ? model.widths[colId] : undefined
    const fallbackColumns = [...model.visibleColumnIds]
    let latestWidth = clampColumnWidth(startWidth)
    let active = true

    const cleanup = () => {
      if (!active) return
      active = false
      doc.removeEventListener('mousemove', onMouseMove)
      doc.removeEventListener('mouseup', onMouseUp)
      doc.removeEventListener('touchmove', onTouchMove)
      doc.removeEventListener('touchend', onTouchEnd)
      doc.removeEventListener('keydown', onKeyDown)
      if (activeDragCleanupRef.current === cleanup) {
        activeDragCleanupRef.current = null
        activeDragDocRef.current = null
      }
      setDragPreview(null)
    }

    const updateWidth = (clientX: number) => {
      if (!active) return
      latestWidth = clampColumnWidth(startWidth + (clientX - startX))
      setDragPreview({ colId, width: latestWidth })
    }

    const finish = () => {
      if (!active) return
      const committedWidth = latestWidth
      cleanup()
      if (committedWidth !== clampColumnWidth(startWidth)) {
        if (onCommitLayoutPatchRef.current) {
          onCommitLayoutPatchRef.current({
            kind: 'set-column-width',
            columnId: colId,
            expectedWidth,
            nextWidth: committedWidth,
            fallbackColumns
          })
        } else {
          commitLayoutWith({
            widths: {
              ...model.widths,
              [colId]: committedWidth
            }
          })
        }
      }
    }

    const onMouseMove = (moveEvt: MouseEvent) => {
      updateWidth(moveEvt.clientX)
    }
    const onMouseUp = () => {
      finish()
    }
    const onTouchMove = (moveEvt: TouchEvent) => {
      const clientX = moveEvt.touches[0]?.clientX
      if (clientX !== undefined) updateWidth(clientX)
    }
    const onTouchEnd = () => {
      finish()
    }
    const onKeyDown = (keyEvt: KeyboardEvent) => {
      if (keyEvt.key === 'Escape') {
        cleanup()
      }
    }

    activeDragCleanupRef.current = cleanup
    activeDragDocRef.current = doc
    setDragPreview({ colId, width: latestWidth })
    if (isTouch) {
      doc.addEventListener('touchmove', onTouchMove)
      doc.addEventListener('touchend', onTouchEnd)
    } else {
      doc.addEventListener('mousemove', onMouseMove)
      doc.addEventListener('mouseup', onMouseUp)
    }
    doc.addEventListener('keydown', onKeyDown)
  }

  const handleToggleColumn = (fieldId: string) => {
    const currentlyVisible = model.visibleColumnIds.includes(fieldId)
    if (currentlyVisible && model.visibleColumnIds.length <= 1) {
      return
    }
    const nextVisible = currentlyVisible
      ? model.visibleColumnIds.filter((id) => id !== fieldId)
      : [...model.visibleColumnIds, fieldId]
    if (onCommitLayoutPatchRef.current) {
      onCommitLayoutPatchRef.current({ kind: 'set-columns', columns: nextVisible })
    } else {
      commitLayoutWith({ columns: nextVisible })
    }
  }

  const handleMoveColumn = (fieldId: string, delta: -1 | 1) => {
    const visible = [...model.visibleColumnIds]
    const idx = visible.indexOf(fieldId)
    if (idx === -1) return
    const target = idx + delta
    if (target < 0 || target >= visible.length) return
    const curr = visible[idx]
    const swap = visible[target]
    if (!curr || !swap) return
    visible[idx] = swap
    visible[target] = curr
    if (onCommitLayoutPatchRef.current) {
      onCommitLayoutPatchRef.current({ kind: 'set-columns', columns: visible })
    } else {
      commitLayoutWith({ columns: visible })
    }
  }

  const handleResizeByStep = (fieldId: string, currentSize: number, delta: number) => {
    const nextWidth = clampColumnWidth(currentSize + delta)
    if (onCommitLayoutPatchRef.current) {
      onCommitLayoutPatchRef.current({
        kind: 'set-column-width',
        columnId: fieldId,
        expectedWidth: Object.hasOwn(model.widths, fieldId) ? model.widths[fieldId] : undefined,
        nextWidth,
        fallbackColumns: [...model.visibleColumnIds]
      })
    } else {
      commitLayoutWith({
        widths: {
          ...model.widths,
          [fieldId]: nextWidth
        }
      })
    }
  }

  const activeFilterEntries = Object.entries(columnFilters).filter(([, val]) => val.length > 0)
  const currentFilterValue =
    activeFilterFieldId && Object.hasOwn(columnFilters, activeFilterFieldId)
      ? (columnFilters[activeFilterFieldId] ?? '')
      : ''

  const activeFilterCol = activeFilterFieldId ? columnById.get(activeFilterFieldId) : undefined
  const hasRowContextMenu = Boolean(
    onEditRecord || onOpenRecordNote || onDeleteRecord || onCopyPrimaryValue
  )
  const contextWritable = contextRow ? (canWriteRecord?.(contextRow.record) ?? true) : false

  return (
    <TooltipProvider>
      <section
        data-table-key={tableKey}
        className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-solid border-cb-line bg-cb-bg shadow-cb-secondary"
      >
        {/* Elevated template card header */}
        <div className="flex min-h-[54px] flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-solid border-cb-line/70 px-5 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <h2 className="flex min-w-0 items-center gap-2 truncate text-cb-title-sm font-cb-heading tracking-tight text-cb-ink tabular-nums">
              <span className="truncate">{title}</span>
              <span className="sr-only">{' · '}</span>
              <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-cb-pill bg-cb-subtle px-1.5 text-cb-caption font-cb-body text-cb-label">
                {visibleRows.length}
              </span>
            </h2>
            {onQuickCreate ? (
              <Button
                animateIcon
                type="button"
                variant="ghost"
                size="xs"
                className="h-7 rounded-cb-tool px-2 text-cb-label hover:bg-cb-subtle hover:text-cb-ink"
                onClick={onQuickCreate}
              >
                <Plus data-icon="inline-start" aria-hidden="true" />
                {t('workbench.table.addRecordForTemplate')}
              </Button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {filterableColumns.length > 0 ? (
              <Popover>
                <PopoverTrigger
                  animateIcon
                  className={cn(
                    buttonVariants({ variant: 'ghost', size: 'xs' }),
                    'text-cb-label hover:text-cb-ink',
                    activeFilterEntries.length > 0 && 'bg-cb-soft text-cb-accent hover:bg-cb-soft'
                  )}
                >
                  <Filter className="size-3" aria-hidden="true" />
                  {t('actions.filter')}
                  {activeFilterEntries.length > 0 ? (
                    <Badge
                      variant="soft"
                      className="ml-0.5 h-cb-badge-xs px-1 text-cb-badge-sm tabular-nums"
                    >
                      {activeFilterEntries.length}
                    </Badge>
                  ) : null}
                </PopoverTrigger>
                <PopoverContent container={portalContainer ?? null} className="w-[272px]">
                  <div className="flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-cb-caption-lg font-cb-heading text-cb-ink">
                        {t('workbench.table.filterTitle')}
                      </span>
                      {activeFilterEntries.length > 0 ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => onColumnFiltersChange({})}
                        >
                          {t('actions.clearFilters')}
                        </Button>
                      ) : null}
                    </div>
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-col gap-1 text-cb-caption text-cb-label">
                        <span aria-hidden="true">{t('workbench.table.filterFieldAria')}</span>
                        <Select
                          aria-label={t('workbench.table.filterFieldAria')}
                          className={POPOVER_SELECT_CLASS}
                          value={activeFilterFieldId}
                          onValueChange={(nextValue) => setSelectedFilterField(nextValue)}
                          items={filterableColumns.map((col) => ({
                            value: col.fieldId,
                            label: merged ? col.disambiguatedLabel : col.label
                          }))}
                        />
                      </div>
                      <div className="flex flex-col gap-1 text-cb-caption text-cb-label">
                        <span aria-hidden="true">{t('workbench.table.filterValueAria')}</span>
                        <Select
                          aria-label={t('workbench.table.filterValueAria')}
                          className={cn(
                            POPOVER_SELECT_CLASS,
                            currentFilterValue.length > 0 &&
                              'border-cb-accent/50 bg-cb-soft/60 text-cb-accent'
                          )}
                          value={currentFilterValue}
                          onValueChange={(nextValue) => {
                            if (!activeFilterFieldId) return
                            const next = { ...columnFilters }
                            if (nextValue.length === 0) {
                              delete next[activeFilterFieldId]
                            } else {
                              next[activeFilterFieldId] = nextValue
                            }
                            onColumnFiltersChange(next)
                          }}
                          items={[
                            { value: '', label: t('workbench.table.filterAllValues') },
                            ...filterOptions.map((value) => {
                              const matched =
                                activeFilterCol &&
                                (activeFilterCol.kind === 'platform' ||
                                  activeFilterCol.kind === 'choice')
                                  ? findMatchingOption(schema, activeFilterCol.listId, value)
                                  : undefined
                              if (activeFilterCol?.kind === 'platform') {
                                return {
                                  value,
                                  label: value,
                                  leading: (
                                    <OptionIconView
                                      icon={matched?.icon}
                                      iconAssetsById={iconAssetsById}
                                      fallbackText={value}
                                      className="size-4"
                                    />
                                  )
                                }
                              }
                              return { value, label: value }
                            })
                          ]}
                        />
                      </div>
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
            ) : null}

            <Popover>
              <PopoverTrigger
                animateIcon
                className={cn(
                  buttonVariants({ variant: 'ghost', size: 'xs' }),
                  'text-cb-label hover:text-cb-ink',
                  activeSortRules.length > 0 && 'bg-cb-soft text-cb-accent hover:bg-cb-soft'
                )}
              >
                <ArrowUpDown className="size-3" aria-hidden="true" />
                {t('workbench.table.sortButton')}
                {activeSortRules.length > 0 ? (
                  <Badge
                    variant="soft"
                    className="ml-0.5 h-cb-badge-xs px-1 text-cb-badge-sm tabular-nums"
                  >
                    {activeSortRules.length}
                  </Badge>
                ) : null}
              </PopoverTrigger>
              <PopoverContent container={portalContainer ?? null} className="w-[296px]">
                <div className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-cb-caption-lg font-cb-heading text-cb-ink">
                      {t('workbench.table.sortTitle')}
                    </span>
                    {activeSortRules.length > 0 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => commitSortRules([])}
                      >
                        {t('workbench.table.sortClearAll')}
                      </Button>
                    ) : null}
                  </div>
                  {activeSortRules.length === 0 ? (
                    <p className="text-cb-caption-lg text-cb-label">
                      {t('workbench.table.sortEmpty')}
                    </p>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {activeSortRules.map((rule, idx) => (
                        <div key={rule.field} className="flex items-center gap-1.5">
                          <Badge
                            variant="neutral"
                            aria-label={t('workbench.table.sortPriorityAria', { index: idx + 1 })}
                            className="h-cb-badge-md px-1.5 font-cb-mono text-cb-badge tabular-nums"
                          >
                            {idx + 1}
                          </Badge>
                          <span className="min-w-0 flex-1 truncate text-cb-caption-lg text-cb-ink">
                            {sortableLabelById.get(rule.field) ?? rule.field}
                          </span>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            aria-label={t('workbench.table.sortToggleDir')}
                            onClick={() => handleToggleRuleDirection(rule.field)}
                          >
                            {rule.direction === 'asc'
                              ? t('workbench.table.sortAsc')
                              : t('workbench.table.sortDesc')}
                          </Button>
                          <Button
                            animateIcon
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            disabled={idx === 0}
                            aria-label={t('actions.moveUp')}
                            onClick={() => handleMoveSortRule(rule.field, -1)}
                          >
                            <ArrowUp aria-hidden="true" />
                          </Button>
                          <Button
                            animateIcon
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            disabled={idx === activeSortRules.length - 1}
                            aria-label={t('actions.moveDown')}
                            onClick={() => handleMoveSortRule(rule.field, 1)}
                          >
                            <ArrowDown aria-hidden="true" />
                          </Button>
                          <Button
                            animateIcon
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={t('workbench.table.sortRemove')}
                            onClick={() => handleRemoveSortRule(rule.field)}
                          >
                            <X aria-hidden="true" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                  {unusedSortableColumns.length > 0 ? (
                    <div className="flex items-center gap-1.5 border-t border-solid border-cb-line pt-2.5">
                      <Select
                        aria-label={t('workbench.table.sortAddPlaceholder')}
                        className="h-7 min-w-0 flex-1 text-xs"
                        value={
                          unusedSortableColumns.some((c) => c.fieldId === addSortField)
                            ? addSortField
                            : (unusedSortableColumns[0]?.fieldId ?? '')
                        }
                        onValueChange={(nextValue) => setAddSortField(nextValue)}
                        items={unusedSortableColumns.map((col) => ({
                          value: col.fieldId,
                          label: col.label
                        }))}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => {
                          const targetId = unusedSortableColumns.some(
                            (c) => c.fieldId === addSortField
                          )
                            ? addSortField
                            : unusedSortableColumns[0]?.fieldId
                          if (!targetId) return
                          const nextRule: SortSpec = { field: targetId, direction: 'asc' }
                          commitSortRules([...activeSortRules, nextRule], nextRule)
                          setAddSortField('')
                        }}
                      >
                        {t('workbench.table.sortAddButton')}
                      </Button>
                    </div>
                  ) : null}
                </div>
              </PopoverContent>
            </Popover>

            <Popover>
              <PopoverTrigger
                animateIcon
                className={cn(
                  buttonVariants({ variant: 'ghost', size: 'xs' }),
                  'text-cb-label hover:text-cb-ink'
                )}
              >
                <Columns3 className="size-3" aria-hidden="true" />
                {t('workbench.table.columnsButton')}
              </PopoverTrigger>
              <PopoverContent container={portalContainer ?? null} className="w-[260px]">
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-cb-caption-lg font-cb-heading text-cb-ink">
                      {t('workbench.table.columnsTitle')}
                    </span>
                    <Button
                      animateIcon
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => commitLayoutWith({ widths: {} })}
                    >
                      <RotateCcw data-icon="inline-start" aria-hidden="true" />
                      {t('actions.resetWidths')}
                    </Button>
                  </div>
                  <div className="flex flex-col gap-1">
                    {model.orderedColumnIds.map((colId) => {
                      const col = columnById.get(colId)
                      if (!col) return null
                      const visibleIdx = model.visibleColumnIds.indexOf(colId)
                      const isVisible = visibleIdx !== -1
                      return (
                        <div key={colId} className="flex items-center justify-between gap-1.5">
                          <Button
                            type="button"
                            variant={isVisible ? 'secondary' : 'ghost'}
                            size="xs"
                            aria-pressed={isVisible}
                            className="min-w-0 flex-1 justify-start truncate"
                            onClick={() => handleToggleColumn(colId)}
                          >
                            {merged ? col.disambiguatedLabel : col.label}
                          </Button>
                          {isVisible ? (
                            <div className="flex items-center gap-0.5">
                              <Button
                                animateIcon
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                disabled={visibleIdx === 0}
                                aria-label={t('actions.moveUp')}
                                onClick={() => handleMoveColumn(colId, -1)}
                              >
                                <ArrowUp aria-hidden="true" />
                              </Button>
                              <Button
                                animateIcon
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                disabled={visibleIdx === model.visibleColumnIds.length - 1}
                                aria-label={t('actions.moveDown')}
                                onClick={() => handleMoveColumn(colId, 1)}
                              >
                                <ArrowDown aria-hidden="true" />
                              </Button>
                            </div>
                          ) : null}
                        </div>
                      )
                    })}
                  </div>
                </div>
              </PopoverContent>
            </Popover>

            {canRemoveTemplate && onRemoveTemplate ? (
              <Menu>
                <MenuTrigger
                  animateIcon
                  aria-label={t('workbench.table.tableActionsAria')}
                  className={cn(
                    buttonVariants({ variant: 'ghost', size: 'icon-xs' }),
                    'text-cb-label hover:text-cb-ink'
                  )}
                >
                  <Ellipsis animation="pulse" className="size-3.5" aria-hidden="true" />
                </MenuTrigger>
                <MenuContent container={portalContainer ?? null}>
                  <MenuItem variant="destructive" onClick={onRemoveTemplate}>
                    <X aria-hidden="true" />
                    {t('actions.removeFromView')}
                  </MenuItem>
                </MenuContent>
              </Menu>
            ) : null}
          </div>
        </div>

        {/* Active filter chips bar (only shown when filters are active) */}
        {activeFilterEntries.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-solid border-cb-line/60 bg-cb-surface/40 px-5 py-2">
            {activeFilterEntries.map(([fieldId, val]) => {
              const colLabel =
                columnById.get(fieldId)?.label ?? schema.fields[fieldId]?.name ?? fieldId
              return (
                <Button
                  key={fieldId}
                  animateIcon
                  type="button"
                  variant="outline"
                  size="xs"
                  className="rounded-cb-pill border-cb-accent/30 bg-cb-soft text-cb-accent hover:bg-cb-soft"
                  onClick={() => {
                    const next = { ...columnFilters }
                    delete next[fieldId]
                    onColumnFiltersChange(next)
                  }}
                >
                  {`${colLabel}: ${val}`}
                  <X data-icon="inline-end" aria-hidden="true" />
                </Button>
              )
            })}
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => onColumnFiltersChange({})}
            >
              {t('actions.clearFilters')}
            </Button>
          </div>
        ) : null}

        <output className="sr-only">{sortAnnouncement}</output>

        <section
          ref={(node) => {
            scrollTargetRef.current = node
            setScrollEl(node)
          }}
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          aria-labelledby={captionId}
          className="cb-scroll cb-scroll-stable max-h-[520px] w-full overflow-auto"
        >
          <table
            aria-rowcount={visibleRows.length + 1}
            className="w-full table-fixed"
            style={{ minWidth: table.getTotalSize() }}
          >
            <caption id={captionId} className="sr-only">
              {title}
            </caption>
            <thead className="sticky top-0 z-1 bg-cb-bg">
              {table.getHeaderGroups().map((group) => (
                <tr key={group.id}>
                  {group.headers.map((header) => {
                    const colId = header.column.id
                    const colMeta = columnById.get(colId)
                    const isSystem = colId === SYSTEM_COL_ID || colId === SYSTEM_COL_TEMPLATE
                    const isSortable = isSystem || Boolean(colMeta?.sortable)
                    const colLabel =
                      colId === SYSTEM_COL_ID
                        ? t('workbench.table.idColumn')
                        : colId === SYSTEM_COL_TEMPLATE
                          ? t('workbench.table.templateColumn')
                          : colMeta
                            ? merged
                              ? colMeta.disambiguatedLabel
                              : colMeta.label
                            : colId
                    const sortIdx = activeSortRules.findIndex((rule) => rule.field === colId)
                    const sortDir =
                      sortIdx !== -1 ? (activeSortRules[sortIdx]?.direction ?? null) : null
                    const isResizingThis = dragPreview?.colId === colId
                    const liveWidth = isResizingThis
                      ? dragPreview.width
                      : clampColumnWidth(header.getSize())

                    return (
                      <th
                        key={header.id}
                        scope="col"
                        aria-sort={
                          sortIdx === 0 && sortDir === 'asc'
                            ? 'ascending'
                            : sortIdx === 0 && sortDir === 'desc'
                              ? 'descending'
                              : undefined
                        }
                        style={{ width: liveWidth }}
                        className="relative border-b border-solid border-cb-line/70 px-3 text-left text-cb-caption-lg font-medium text-cb-faint select-none first:pl-5 last:pr-5"
                      >
                        <div className="flex min-h-10 items-center gap-1">
                          {isSortable ? (
                            <button
                              type="button"
                              // oxlint-disable-next-line jsx-a11y/role-supports-aria-props
                              aria-description={t('workbench.table.sortableDescription')}
                              className={cn(
                                'inline-flex min-w-0 flex-1 items-center justify-start gap-1 truncate py-1 text-left text-cb-caption-lg font-medium text-cb-faint transition-colors hover:text-cb-ink',
                                sortDir !== null && 'font-cb-heading text-cb-ink'
                              )}
                              onClick={(evt) => handleToggleSort(colId, colLabel, evt.shiftKey)}
                            >
                              <span className="truncate">{colLabel}</span>
                              {sortDir === 'asc' ? (
                                <SortArrowUp
                                  className="size-3 shrink-0 text-cb-accent"
                                  aria-hidden="true"
                                />
                              ) : sortDir === 'desc' ? (
                                <SortArrowDown
                                  className="size-3 shrink-0 text-cb-accent"
                                  aria-hidden="true"
                                />
                              ) : (
                                <SortArrowUpDown
                                  className="cb-sort-idle-icon size-3 shrink-0"
                                  aria-hidden="true"
                                />
                              )}
                              {sortIdx !== -1 && activeSortRules.length > 1 ? (
                                <span
                                  aria-label={t('workbench.table.sortPriorityAria', {
                                    index: sortIdx + 1
                                  })}
                                  className="inline-flex h-[15px] min-w-[15px] shrink-0 items-center justify-center rounded-cb-pill bg-cb-soft px-1 font-cb-mono text-cb-badge-sm text-cb-accent tabular-nums"
                                >
                                  {sortIdx + 1}
                                </span>
                              ) : null}
                            </button>
                          ) : (
                            <span className="min-w-0 flex-1 truncate py-1">{colLabel}</span>
                          )}

                          {merged && colMeta ? (
                            <AliasTooltipButton
                              col={colMeta}
                              portalContainer={portalContainer ?? null}
                            />
                          ) : null}
                        </div>

                        {header.column.getCanResize() ? (
                          <div
                            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                            role="separator"
                            // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
                            tabIndex={0}
                            aria-orientation="vertical"
                            aria-label={t('workbench.table.resizeHandleAria', { column: colLabel })}
                            aria-valuemin={MIN_COLUMN_WIDTH}
                            aria-valuemax={MAX_COLUMN_WIDTH}
                            aria-valuenow={liveWidth}
                            onMouseDown={(evt) =>
                              handleStartColumnDrag(evt, colId, header.getSize())
                            }
                            onTouchStart={(evt) =>
                              handleStartColumnDrag(evt, colId, header.getSize())
                            }
                            onKeyDown={(evt) => {
                              if (evt.key === 'ArrowRight') {
                                evt.preventDefault()
                                handleResizeByStep(colId, header.getSize(), 16)
                              } else if (evt.key === 'ArrowLeft') {
                                evt.preventDefault()
                                handleResizeByStep(colId, header.getSize(), -16)
                              }
                            }}
                            className={cn(
                              'absolute top-0 right-0 h-full w-2 cursor-col-resize touch-none hover:bg-cb-accent/35 focus-visible:bg-cb-accent/45',
                              isResizingThis && 'bg-cb-accent/60'
                            )}
                          />
                        ) : null}
                      </th>
                    )
                  })}
                </tr>
              ))}
            </thead>
            {hasRowContextMenu ? (
              <ContextMenu>
                <ContextMenuTrigger
                  render={
                    <tbody>
                      {visibleRows.length === 0 ? (
                        <tr onContextMenu={(evt) => evt.stopPropagation()}>
                          <td
                            colSpan={Math.max(1, table.getAllLeafColumns().length)}
                            className="px-5 py-12 text-center text-cb-body text-cb-faint"
                          >
                            {searchQuery.trim() || hasColumnFilters
                              ? t('workbench.table.emptyTable')
                              : t('workbench.records.noRecordsTitle')}
                          </td>
                        </tr>
                      ) : (
                        <>
                          {topSpacerHeight > 0 ? (
                            <tr aria-hidden="true" style={{ height: topSpacerHeight }}>
                              <td
                                colSpan={Math.max(1, table.getAllLeafColumns().length)}
                                style={{
                                  height: topSpacerHeight,
                                  padding: 0,
                                  border: 0,
                                  fontSize: 0,
                                  lineHeight: 0
                                }}
                              >
                                {'\u00a0'}
                              </td>
                            </tr>
                          ) : null}
                          {table.getRowModel().rows.map((row, localIdx) => {
                            const isSelected = row.original.record.path === selectedRecordPath
                            return (
                              <tr
                                key={row.id}
                                aria-rowindex={startIndex + localIdx + 2}
                                onContextMenu={() => {
                                  setContextRow(row.original)
                                }}
                                onClick={(event) => {
                                  if (
                                    event.currentTarget.ownerDocument.getSelection()
                                      ?.isCollapsed === false
                                  )
                                    return
                                  onSelectRecord(row.original.record.path)
                                }}
                                data-record-path={row.original.record.path}
                                data-selected={isSelected ? 'true' : undefined}
                                className={cn(
                                  'group/row cursor-pointer transition-colors hover:bg-cb-row-hover',
                                  isSelected && 'bg-cb-soft/55'
                                )}
                              >
                                {row.getAllCells().map((cell) => (
                                  // oxlint-disable-next-line jsx-a11y/control-has-associated-label
                                  <td
                                    key={cell.id}
                                    className="h-13 overflow-hidden border-b border-solid border-cb-line/55 px-3 py-2 text-cb-body-lg text-cb-ink group-last/row:border-b-0 first:pl-5 last:pr-5"
                                  >
                                    <table.FlexRender cell={cell} />
                                  </td>
                                ))}
                              </tr>
                            )
                          })}
                          {bottomSpacerHeight > 0 ? (
                            <tr aria-hidden="true" style={{ height: bottomSpacerHeight }}>
                              <td
                                colSpan={Math.max(1, table.getAllLeafColumns().length)}
                                style={{
                                  height: bottomSpacerHeight,
                                  padding: 0,
                                  border: 0,
                                  fontSize: 0,
                                  lineHeight: 0
                                }}
                              >
                                {'\u00a0'}
                              </td>
                            </tr>
                          ) : null}
                        </>
                      )}
                    </tbody>
                  }
                />
                {contextRow ? (
                  <ContextMenuContent container={portalContainer ?? null}>
                    {onCopyPrimaryValue && contextRow.summary.length > 0 ? (
                      <ContextMenuItem onClick={() => onCopyPrimaryValue(contextRow.record)}>
                        <Copy aria-hidden="true" />
                        {t('workbench.records.contextMenuCopyPrimary')}
                      </ContextMenuItem>
                    ) : null}
                    {onEditRecord ? (
                      <ContextMenuItem
                        disabled={!contextWritable}
                        onClick={() => onEditRecord(contextRow.record.path)}
                      >
                        <Pencil aria-hidden="true" />
                        {t('actions.edit')}
                      </ContextMenuItem>
                    ) : null}
                    {onOpenRecordNote ? (
                      <ContextMenuItem onClick={() => onOpenRecordNote(contextRow.record.path)}>
                        <FileText aria-hidden="true" />
                        {t('actions.openNote')}
                      </ContextMenuItem>
                    ) : null}
                    {onDeleteRecord ? (
                      <>
                        <ContextMenuSeparator />
                        <ContextMenuItem
                          variant="destructive"
                          disabled={!contextWritable}
                          onClick={() => onDeleteRecord(contextRow.record.path)}
                        >
                          <Trash2 aria-hidden="true" />
                          {t('actions.delete')}
                        </ContextMenuItem>
                      </>
                    ) : null}
                  </ContextMenuContent>
                ) : null}
              </ContextMenu>
            ) : (
              <tbody>
                {visibleRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={Math.max(1, table.getAllLeafColumns().length)}
                      className="px-5 py-12 text-center text-cb-body text-cb-faint"
                    >
                      {searchQuery.trim() || hasColumnFilters
                        ? t('workbench.table.emptyTable')
                        : t('workbench.records.noRecordsTitle')}
                    </td>
                  </tr>
                ) : (
                  <>
                    {topSpacerHeight > 0 ? (
                      <tr aria-hidden="true" style={{ height: topSpacerHeight }}>
                        <td
                          colSpan={Math.max(1, table.getAllLeafColumns().length)}
                          style={{
                            height: topSpacerHeight,
                            padding: 0,
                            border: 0,
                            fontSize: 0,
                            lineHeight: 0
                          }}
                        >
                          {'\u00a0'}
                        </td>
                      </tr>
                    ) : null}
                    {table.getRowModel().rows.map((row, localIdx) => {
                      const isSelected = row.original.record.path === selectedRecordPath
                      return (
                        <tr
                          key={row.id}
                          aria-rowindex={startIndex + localIdx + 2}
                          onClick={(event) => {
                            if (
                              event.currentTarget.ownerDocument.getSelection()?.isCollapsed ===
                              false
                            )
                              return
                            onSelectRecord(row.original.record.path)
                          }}
                          data-record-path={row.original.record.path}
                          data-selected={isSelected ? 'true' : undefined}
                          className={cn(
                            'group/row cursor-pointer transition-colors hover:bg-cb-row-hover',
                            isSelected && 'bg-cb-soft/55'
                          )}
                        >
                          {row.getAllCells().map((cell) => (
                            // oxlint-disable-next-line jsx-a11y/control-has-associated-label
                            <td
                              key={cell.id}
                              className="h-13 overflow-hidden border-b border-solid border-cb-line/55 px-3 py-2 text-cb-body-lg text-cb-ink group-last/row:border-b-0 first:pl-5 last:pr-5"
                            >
                              <table.FlexRender cell={cell} />
                            </td>
                          ))}
                        </tr>
                      )
                    })}
                    {bottomSpacerHeight > 0 ? (
                      <tr aria-hidden="true" style={{ height: bottomSpacerHeight }}>
                        <td
                          colSpan={Math.max(1, table.getAllLeafColumns().length)}
                          style={{
                            height: bottomSpacerHeight,
                            padding: 0,
                            border: 0,
                            fontSize: 0,
                            lineHeight: 0
                          }}
                        >
                          {'\u00a0'}
                        </td>
                      </tr>
                    ) : null}
                  </>
                )}
              </tbody>
            )}
          </table>
        </section>
      </section>
    </TooltipProvider>
  )
}
