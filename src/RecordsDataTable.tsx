import { ScrollFade } from '@animate-ui/react/primitives/effects/scroll-fade'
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
  Check as CheckIcon,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Inbox,
  Info,
  Lock as LockIcon,
  Plus,
  X
} from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, TouchEvent as ReactTouchEvent } from 'react'
import { useTranslation } from 'react-i18next'

import {
  ArrowDown,
  ArrowUp,
  Columns3,
  Copy,
  Ellipsis,
  FileText,
  Pencil,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Trash2
} from '@/components/animate-ui/icons'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { MENU_ITEM_CLASS, Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { SlidingCount } from '@/components/ui/sliding-count'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useListStagger } from '@/components/ui/use-list-stagger'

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
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  SYSTEM_COL_ID,
  SYSTEM_COL_TEMPLATE,
  clampColumnWidth,
  getDefaultColumnWidth,
  hasActiveColumnFilters,
  matchesColumnFilters,
  resolveActiveTableModel,
  sortRecordsBySpecs
} from './views'
import type { AvailableTableColumn, TableFilterState, TableLayoutPatch } from './views'

const VIRTUALIZE_THRESHOLD = 80
const ROW_HEIGHT_ESTIMATE = 52
const OVERSCAN_ROWS = 8
const DEFAULT_VIEWPORT_HEIGHT = 420
const DEFAULT_VISIBLE_COLUMN_LIMIT = 8

const TABLE_FEATURES = tableFeatures({
  columnSizingFeature,
  columnResizingFeature
})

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
    if (col.kind === 'boolean') {
      const isYes = cell.value === true
      return (
        <Badge
          variant={isYes ? 'good' : 'neutral'}
          className="h-cb-badge-md rounded-cb-pill px-2 text-cb-badge"
        >
          {displayText}
        </Badge>
      )
    }
    return (
      <span
        className={cn(
          'block truncate',
          col.kind === 'number' && 'text-right font-cb-mono tabular-nums'
        )}
      >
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
        col.kind === 'number' && 'w-full justify-end text-right',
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

function RowHoverActions({
  row,
  portalContainer,
  canWrite,
  onCopyPrimaryValue,
  onEditRecord,
  onOpenRecordNote,
  onDeleteRecord
}: {
  readonly row: IndexedTableRecord
  readonly portalContainer?: HTMLElement | null
  readonly canWrite: boolean
  readonly onCopyPrimaryValue?: (record: ParsedRecord) => void
  readonly onEditRecord?: (recordPath: string) => void
  readonly onOpenRecordNote?: (recordPath: string) => void
  readonly onDeleteRecord?: (recordPath: string) => void
}) {
  const { t } = useTranslation()
  const canCopy = Boolean(onCopyPrimaryValue && row.summary.length > 0)
  const hasMenu = Boolean(canCopy || onEditRecord || onOpenRecordNote || onDeleteRecord)
  if (!hasMenu) return null

  return (
    <div
      data-slot="row-actions"
      className="cb-row-actions absolute top-0 right-2.5 bottom-0 flex items-center gap-1 pl-8"
    >
      {canCopy && onCopyPrimaryValue ? (
        <Button
          animateIcon
          type="button"
          variant="outline"
          size="xs"
          aria-label={t('workbench.records.contextMenuCopyPrimary')}
          title={t('workbench.records.contextMenuCopyPrimary')}
          className="h-7 rounded-cb-tool px-2 text-cb-caption font-medium"
          onClick={() => onCopyPrimaryValue(row.record)}
        >
          <Copy data-icon="inline-start" className="size-3" aria-hidden="true" />
          <span>{t('workbench.table.rowQuickCopy')}</span>
        </Button>
      ) : null}
      {onEditRecord || onOpenRecordNote || onDeleteRecord ? (
        <Menu>
          <MenuTrigger
            render={
              <Button
                animateIcon
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label={t('workbench.table.rowMoreActionsAria')}
                className="rounded-cb-tool text-cb-label hover:text-cb-ink"
              />
            }
          >
            <Ellipsis animation="pulse" className="size-3.5" aria-hidden="true" />
          </MenuTrigger>
          <MenuContent align="end" container={portalContainer ?? null}>
            {canCopy && onCopyPrimaryValue ? (
              <MenuItem onClick={() => onCopyPrimaryValue(row.record)}>
                <Copy aria-hidden="true" />
                {t('workbench.records.contextMenuCopyPrimary')}
              </MenuItem>
            ) : null}
            {onEditRecord ? (
              <MenuItem disabled={!canWrite} onClick={() => onEditRecord(row.record.path)}>
                <Pencil aria-hidden="true" />
                {t('actions.edit')}
              </MenuItem>
            ) : null}
            {onOpenRecordNote ? (
              <MenuItem onClick={() => onOpenRecordNote(row.record.path)}>
                <FileText aria-hidden="true" />
                {t('actions.openNote')}
              </MenuItem>
            ) : null}
            {onDeleteRecord ? (
              <>
                <hr className="my-1 h-px border-0 bg-cb-line/80" />
                <MenuItem
                  variant="destructive"
                  disabled={!canWrite}
                  onClick={() => onDeleteRecord(row.record.path)}
                >
                  <Trash2 aria-hidden="true" />
                  {t('actions.delete')}
                </MenuItem>
              </>
            ) : null}
          </MenuContent>
        </Menu>
      ) : null}
    </div>
  )
}

export interface RecordsDataTableProps {
  readonly tableKey: string
  readonly title: string
  readonly schema: SchemaConfig
  readonly templateIds: readonly string[]
  readonly merged: boolean
  readonly showTemplateColumn: boolean
  readonly isSingleTableView?: boolean
  readonly collapsible?: boolean
  readonly templateDisabled?: boolean
  readonly layout?: TableLayoutConfig
  readonly rows: readonly IndexedTableRecord[]
  readonly searchQuery?: string
  readonly columnFilters: TableFilterState
  readonly iconAssetsById: Readonly<Record<string, string>>
  readonly selectedRecordPath: string | null
  readonly portalContainer?: HTMLElement | null
  readonly onEditTemplate?: () => void
  readonly onNewTemplate?: () => void
  readonly onOpenConfigLibrary?: () => void
  readonly onQuickCreate?: () => void
  readonly onClearSearchAndFilters?: () => void
  readonly onSelectRecord: (recordPath: string) => void
  readonly onCopyPrimaryValue?: (record: ParsedRecord) => void
  readonly onEditRecord?: (recordPath: string) => void
  readonly onOpenRecordNote?: (recordPath: string) => void
  readonly onDeleteRecord?: (recordPath: string) => void
  readonly canWriteRecord?: (record: ParsedRecord) => boolean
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
  isSingleTableView = false,
  collapsible = false,
  templateDisabled = false,
  layout,
  rows,
  searchQuery = '',
  columnFilters,
  iconAssetsById,
  selectedRecordPath,
  portalContainer,
  onEditTemplate,
  onNewTemplate,
  onOpenConfigLibrary,
  onQuickCreate,
  onClearSearchAndFilters,
  onSelectRecord,
  onCopyPrimaryValue,
  onEditRecord,
  onOpenRecordNote,
  onDeleteRecord,
  canWriteRecord,
  onCommitLayout,
  onCommitLayoutPatch
}: RecordsDataTableProps) {
  const { t, i18n } = useTranslation()
  const displayLanguage = getCurrentDisplayLanguage(i18n)
  const captionId = useId()
  const [sortAnnouncement, setSortAnnouncement] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsView, setSettingsView] = useState<'main' | 'columns'>('main')
  const columnsListRef = useListStagger(settingsOpen && settingsView === 'columns')
  const [collapsed, setCollapsed] = useState(false)
  const [showIdColumn, setShowIdColumn] = useState(true)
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

  const sortKey = useMemo(() => encodeSortKey(model.sort), [model.sort])
  const stableSortSpecs = useMemo(() => decodeSortKey(sortKey), [sortKey])

  const widthsKey = useMemo(() => encodeWidthsKey(model.widths), [model.widths])
  const stableWidths = useMemo(() => decodeWidthsKey(widthsKey), [widthsKey])

  const activeSortRules = stableSortSpecs

  const sortableLabelById = useMemo(() => {
    const map = new Map<string, string>([[SYSTEM_COL_ID, t('workbench.table.idColumn')]])
    if (showTemplateColumn) {
      map.set(SYSTEM_COL_TEMPLATE, t('workbench.table.templateColumn'))
    }
    for (const col of model.availableColumns) {
      if (col.sortable) {
        map.set(col.fieldId, merged ? col.disambiguatedLabel : col.label)
      }
    }
    return map
  }, [model.availableColumns, showTemplateColumn, merged, t])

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

  const hasSearch = searchQuery.trim().length > 0
  const hasColumnFilters = useMemo(() => hasActiveColumnFilters(columnFilters), [columnFilters])
  const hasQueryOrFilter = hasSearch || hasColumnFilters

  const visibleRows = useMemo(() => {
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
  }, [sortedBaseRows, hasSearch, searchQuery, hasColumnFilters, schema, columnFilters])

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
      [SYSTEM_COL_ID]: 104,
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

  const effectiveShowIdColumn = showIdColumn || model.visibleColumnIds.length === 0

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
          size: model.widths[col.fieldId] ?? getDefaultColumnWidth(col.kind),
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

    if (effectiveShowIdColumn) {
      defs.push(
        columnHelper.display({
          id: SYSTEM_COL_ID,
          header: t('workbench.table.idColumn'),
          size: 104,
          minSize: 90,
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
    }

    return defs
  }, [
    t,
    selectedRecordPath,
    onSelectRecord,
    showTemplateColumn,
    effectiveShowIdColumn,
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
    if (nextSort.length === 0) {
      setSortAnnouncement(
        t('workbench.table.sortClearedAnnouncement', {
          count: visibleRows.length
        })
      )
      return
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

  const handleToggleSort = (fieldId: string, secondary: boolean) => {
    if (secondary) {
      const existingIdx = activeSortRules.findIndex((rule) => rule.field === fieldId)
      if (existingIdx !== -1) {
        const existing = activeSortRules[existingIdx]!
        if (existing.direction === 'asc') {
          const updated = activeSortRules.map((rule, idx) =>
            idx === existingIdx ? { ...rule, direction: 'desc' as const } : rule
          )
          commitSortRules(updated, { field: fieldId, direction: 'desc' })
          return
        }
        // 3rd Shift+Click removes this secondary sort rule
        commitSortRules(activeSortRules.filter((rule) => rule.field !== fieldId))
        return
      }
      const nextRule: SortSpec = { field: fieldId, direction: 'asc' }
      commitSortRules([...activeSortRules, nextRule], nextRule)
      return
    }
    const currentPrimary = activeSortRules[0]
    if (activeSortRules.length === 1 && currentPrimary?.field === fieldId) {
      if (currentPrimary.direction === 'asc') {
        const nextRule: SortSpec = { field: fieldId, direction: 'desc' }
        commitSortRules([nextRule], nextRule)
        return
      }
      // 3rd click clears sorting back to default order
      commitSortRules([])
      return
    }
    const nextRule: SortSpec = { field: fieldId, direction: 'asc' }
    commitSortRules([nextRule], nextRule)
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

  const handleResetColumnWidth = (colId: string) => {
    if (!Object.hasOwn(model.widths, colId)) return
    if (onCommitLayoutPatchRef.current) {
      onCommitLayoutPatchRef.current({
        kind: 'reset-column-width',
        columnId: colId
      })
    } else {
      const nextWidths: Record<string, number> = {}
      for (const [k, v] of Object.entries(model.widths)) {
        if (k !== colId) nextWidths[k] = v
      }
      commitLayoutWith({ widths: nextWidths })
    }
  }

  const handleResetAllWidths = () => {
    if (onCommitLayoutPatchRef.current) {
      onCommitLayoutPatchRef.current({ kind: 'reset-widths' })
    } else {
      commitLayoutWith({ widths: {} })
    }
    setSettingsOpen(false)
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
      const nextSet = new Set(nextVisible)
      const prunedSort = model.sort.filter(
        (rule) =>
          rule.field === SYSTEM_COL_ID ||
          rule.field === SYSTEM_COL_TEMPLATE ||
          nextSet.has(rule.field)
      )
      commitLayoutWith({ columns: nextVisible, sort: prunedSort })
    }
  }

  const handleResetDefaultColumns = () => {
    const defaults = model.availableColumns
      .slice(0, DEFAULT_VISIBLE_COLUMN_LIMIT)
      .map((col) => col.fieldId)
    setShowIdColumn(true)
    if (onCommitLayoutPatchRef.current) {
      onCommitLayoutPatchRef.current({ kind: 'set-columns', columns: defaults })
    } else {
      const defaultSet = new Set(defaults)
      const prunedSort = model.sort.filter(
        (rule) =>
          rule.field === SYSTEM_COL_ID ||
          rule.field === SYSTEM_COL_TEMPLATE ||
          defaultSet.has(rule.field)
      )
      commitLayoutWith({ columns: defaults, sort: prunedSort })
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

  const hasCustomWidths = Object.keys(model.widths).length > 0
  const hasCustomizedLayout = hasCustomWidths || activeSortRules.length > 0
  const hasTemplateSection = Boolean(onEditTemplate || onNewTemplate || onOpenConfigLibrary)
  const hasRowContextMenu = Boolean(
    onEditRecord || onOpenRecordNote || onDeleteRecord || onCopyPrimaryValue
  )
  const contextWritable = contextRow ? (canWriteRecord?.(contextRow.record) ?? true) : false
  const isFilteredCount = hasQueryOrFilter && rows.length > 0

  const primarySortRule = activeSortRules[0]
  const sortChipLabel = primarySortRule
    ? activeSortRules.length > 1
      ? t('workbench.table.sortActiveMultiChip', {
          column: sortableLabelById.get(primarySortRule.field) ?? primarySortRule.field,
          count: activeSortRules.length
        })
      : t('workbench.table.sortActiveChip', {
          column: sortableLabelById.get(primarySortRule.field) ?? primarySortRule.field,
          direction:
            primarySortRule.direction === 'asc'
              ? t('workbench.table.sortAsc')
              : t('workbench.table.sortDesc')
        })
    : null

  const scrollHeightClass = isSingleTableView
    ? isVirtualized
      ? 'max-h-[min(70vh,720px)]'
      : ''
    : 'max-h-[420px]'

  const renderEmptyBody = () => {
    const colSpan = Math.max(1, table.getAllLeafColumns().length)
    if (rows.length === 0) {
      return (
        <tr onContextMenu={(evt) => evt.stopPropagation()}>
          <td colSpan={colSpan} className="px-6 py-12 text-center">
            <div className="mx-auto flex max-w-[320px] flex-col items-center gap-2">
              <Inbox className="size-8 text-cb-faint/70" aria-hidden="true" />
              <p className="text-cb-body-lg font-cb-heading text-cb-ink">
                {t('workbench.records.noRecordsTitle')}
              </p>
              <p className="text-cb-caption-lg text-cb-label">
                {templateDisabled
                  ? t('workbench.table.emptyDisabledDescription')
                  : t('workbench.table.emptyTemplateDescription')}
              </p>
              {onQuickCreate && !templateDisabled ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-1.5 rounded-cb-toolbar"
                  onClick={onQuickCreate}
                >
                  <Plus data-icon="inline-start" aria-hidden="true" />
                  {t('workbench.table.addFirstRecord')}
                </Button>
              ) : null}
            </div>
          </td>
        </tr>
      )
    }

    return (
      <tr onContextMenu={(evt) => evt.stopPropagation()}>
        <td colSpan={colSpan} className="px-6 py-11 text-center">
          <div className="mx-auto flex max-w-[340px] flex-col items-center gap-2">
            <p className="text-cb-body-lg font-cb-heading text-cb-ink">
              {t('workbench.table.emptyTable')}
            </p>
            <p className="text-cb-caption-lg text-cb-label">
              {t('workbench.records.noMatchesDescription')}
            </p>
            {onClearSearchAndFilters ? (
              <Button
                animateIcon
                type="button"
                variant="outline"
                size="sm"
                className="mt-1.5 rounded-cb-toolbar"
                onClick={onClearSearchAndFilters}
              >
                <RotateCcw data-icon="inline-start" aria-hidden="true" />
                {t('actions.clearSearchAndFilters')}
              </Button>
            ) : null}
          </div>
        </td>
      </tr>
    )
  }

  const renderRowsContent = () => {
    if (visibleRows.length === 0) {
      return renderEmptyBody()
    }
    return (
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
          const cells = row.getAllCells()
          const writable = canWriteRecord?.(row.original.record) ?? true
          return (
            <tr
              key={row.id}
              aria-rowindex={startIndex + localIdx + 2}
              onContextMenu={
                hasRowContextMenu
                  ? () => {
                      setContextRow(row.original)
                    }
                  : undefined
              }
              onClick={(event) => {
                if (
                  event.target instanceof Element &&
                  event.target.closest('[data-slot="row-actions"]')
                ) {
                  return
                }
                if (event.currentTarget.ownerDocument.getSelection()?.isCollapsed === false) return
                onSelectRecord(row.original.record.path)
              }}
              data-record-path={row.original.record.path}
              data-selected={isSelected ? 'true' : undefined}
              className={cn(
                'group/row cursor-pointer transition-colors hover:bg-cb-row-hover',
                isSelected && 'bg-cb-soft/55'
              )}
            >
              {cells.map((cell, cellIdx) => {
                const isLastCell = cellIdx === cells.length - 1
                const colMeta = columnById.get(cell.column.id)
                const isNumCol = colMeta?.kind === 'number'
                return (
                  <td
                    key={cell.id}
                    className={cn(
                      'h-13 overflow-hidden border-b border-solid border-cb-line/55 px-3 py-2 text-cb-body-lg text-cb-ink group-last/row:border-b-0 first:pl-5 last:pr-5',
                      isLastCell && 'relative',
                      isNumCol && 'text-right'
                    )}
                  >
                    <table.FlexRender cell={cell} />
                    {isLastCell && hasRowContextMenu ? (
                      <RowHoverActions
                        row={row.original}
                        portalContainer={portalContainer ?? null}
                        canWrite={writable}
                        {...(onCopyPrimaryValue ? { onCopyPrimaryValue } : {})}
                        {...(onEditRecord ? { onEditRecord } : {})}
                        {...(onOpenRecordNote ? { onOpenRecordNote } : {})}
                        {...(onDeleteRecord ? { onDeleteRecord } : {})}
                      />
                    ) : null}
                  </td>
                )
              })}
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
    )
  }

  return (
    <TooltipProvider>
      <section
        data-table-key={tableKey}
        className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-solid border-cb-line bg-cb-bg shadow-cb-secondary"
      >
        {/* Elevated template card header */}
        <div
          className={cn(
            'flex min-h-13 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-5 py-2.5',
            !collapsed && 'border-b border-solid border-cb-line/70'
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            {collapsible ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-expanded={!collapsed}
                aria-label={
                  collapsed ? t('workbench.table.expandTable') : t('workbench.table.collapseTable')
                }
                className="-ml-1.5 text-cb-label hover:text-cb-ink"
                onClick={() => setCollapsed((prev) => !prev)}
              >
                <ChevronDown
                  className={cn(
                    'size-3.5 transition-transform duration-200',
                    collapsed && '-rotate-90'
                  )}
                  aria-hidden="true"
                />
              </Button>
            ) : null}
            <h2 className="flex min-w-0 items-center gap-2 truncate text-cb-title-sm font-cb-heading tracking-tight text-cb-ink tabular-nums">
              <span className="truncate">{title}</span>
              <span className="sr-only">{' · '}</span>
              <SlidingCount
                value={visibleRows.length}
                {...(isFilteredCount ? { total: rows.length } : {})}
                bumpOnIncrease={!isFilteredCount}
                className={cn(
                  'h-5 min-w-5 shrink-0 rounded-cb-pill px-1.5 text-cb-caption font-cb-body',
                  isFilteredCount ? 'bg-cb-soft text-cb-accent' : 'bg-cb-subtle text-cb-label'
                )}
              />
            </h2>
            {templateDisabled ? (
              <Badge variant="neutral" className="h-5 px-1.5 text-cb-badge">
                {t('workbench.records.templateBadgeDisabled')}
              </Badge>
            ) : null}
            {collapsible && onQuickCreate && !templateDisabled ? (
              <Button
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

          <div className="flex items-center gap-1">
            {sortChipLabel ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                title={t('workbench.table.sortClearAll')}
                className="hidden h-7 rounded-cb-tool px-2 text-cb-caption text-cb-accent hover:bg-cb-soft hover:text-cb-accent sm:inline-flex"
                onClick={() => commitSortRules([])}
              >
                <span className="max-w-[160px] truncate">{sortChipLabel}</span>
                <X data-icon="inline-end" aria-hidden="true" />
              </Button>
            ) : null}

            <Popover
              open={settingsOpen}
              onOpenChange={(nextOpen) => {
                setSettingsOpen(nextOpen)
                if (!nextOpen) {
                  setSettingsView('main')
                }
              }}
            >
              <Tooltip disabled={settingsOpen}>
                <TooltipTrigger
                  render={
                    <PopoverTrigger
                      render={
                        <Button
                          animateIcon
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={t('workbench.table.settingsAria')}
                          className={cn(
                            'relative rounded-cb-tool text-cb-label hover:text-cb-ink',
                            settingsOpen && 'bg-cb-soft text-cb-accent hover:bg-cb-soft'
                          )}
                        />
                      }
                    />
                  }
                >
                  <Settings className="size-4" aria-hidden="true" />
                  {hasCustomizedLayout ? (
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 right-1.5 size-1.5 rounded-cb-pill bg-cb-accent"
                    />
                  ) : null}
                </TooltipTrigger>
                <TooltipContent container={portalContainer ?? null}>
                  {t('actions.settings')}
                </TooltipContent>
              </Tooltip>
              <PopoverContent
                align="end"
                container={portalContainer ?? null}
                className={cn('p-2', settingsView === 'columns' ? 'w-[276px]' : 'w-[240px]')}
              >
                {settingsView === 'main' ? (
                  <div className="flex flex-col gap-0.5">
                    <div className="px-2 pt-0.5 pb-1 text-cb-caption font-medium text-cb-faint">
                      {t('workbench.table.settingsLayoutSection')}
                    </div>
                    <button
                      type="button"
                      className={cn(
                        MENU_ITEM_CLASS,
                        'w-full justify-between text-left hover:bg-cb-accent/15 hover:text-cb-accent'
                      )}
                      onClick={() => setSettingsView('columns')}
                    >
                      <span className="inline-flex items-center gap-2">
                        <Columns3 className="size-3.5" aria-hidden="true" />
                        <span>{t('workbench.table.columnsManage')}</span>
                      </span>
                      <span className="inline-flex items-center gap-1 text-cb-caption text-cb-faint tabular-nums">
                        {t('workbench.table.columnsCount', {
                          visible: model.visibleColumnIds.length,
                          total: model.availableColumns.length
                        })}
                        <ChevronRight className="size-3.5" aria-hidden="true" />
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={!hasCustomWidths}
                      className={cn(
                        MENU_ITEM_CLASS,
                        'w-full justify-start text-left hover:bg-cb-accent/15 hover:text-cb-accent disabled:pointer-events-none disabled:opacity-45'
                      )}
                      onClick={handleResetAllWidths}
                    >
                      <RotateCcw className="size-3.5" aria-hidden="true" />
                      <span>{t('actions.resetWidths')}</span>
                    </button>
                    {activeSortRules.length > 0 ? (
                      <button
                        type="button"
                        className={cn(
                          MENU_ITEM_CLASS,
                          'w-full justify-start text-left hover:bg-cb-accent/15 hover:text-cb-accent'
                        )}
                        onClick={() => {
                          commitSortRules([])
                          setSettingsOpen(false)
                        }}
                      >
                        <X className="size-3.5" aria-hidden="true" />
                        <span>
                          {t('workbench.table.sortClearCount', {
                            count: activeSortRules.length
                          })}
                        </span>
                      </button>
                    ) : null}

                    {hasTemplateSection ? (
                      <>
                        <hr className="my-1.5 h-px border-0 bg-cb-line/80" />
                        <div className="px-2 pt-0.5 pb-1 text-cb-caption font-medium text-cb-faint">
                          {t('workbench.table.settingsTemplateSection')}
                        </div>
                        {onEditTemplate ? (
                          <button
                            type="button"
                            className={cn(
                              MENU_ITEM_CLASS,
                              'w-full justify-start text-left hover:bg-cb-accent/15 hover:text-cb-accent'
                            )}
                            onClick={() => {
                              setSettingsOpen(false)
                              onEditTemplate()
                            }}
                          >
                            <Pencil className="size-3.5" aria-hidden="true" />
                            <span className="truncate">
                              {t('workbench.table.editThisTemplate', { name: title })}
                            </span>
                          </button>
                        ) : null}
                        {onNewTemplate ? (
                          <button
                            type="button"
                            className={cn(
                              MENU_ITEM_CLASS,
                              'w-full justify-start text-left hover:bg-cb-accent/15 hover:text-cb-accent'
                            )}
                            onClick={() => {
                              setSettingsOpen(false)
                              onNewTemplate()
                            }}
                          >
                            <Plus className="size-3.5" aria-hidden="true" />
                            <span>{t('actions.newTemplate')}</span>
                          </button>
                        ) : null}
                        {onOpenConfigLibrary ? (
                          <button
                            type="button"
                            className={cn(
                              MENU_ITEM_CLASS,
                              'w-full justify-start text-left hover:bg-cb-accent/15 hover:text-cb-accent'
                            )}
                            onClick={() => {
                              setSettingsOpen(false)
                              onOpenConfigLibrary()
                            }}
                          >
                            <SlidersHorizontal className="size-3.5" aria-hidden="true" />
                            <span>{t('workbench.table.openConfigLibrary')}</span>
                          </button>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2 border-b border-solid border-cb-line/80 pb-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className="-ml-1 px-1.5 text-cb-caption-lg font-cb-heading text-cb-ink"
                        onClick={() => setSettingsView('main')}
                      >
                        <ChevronLeft className="size-3.5" aria-hidden="true" />
                        <span>{t('workbench.table.columnsManage')}</span>
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className="text-cb-caption text-cb-label"
                        onClick={handleResetDefaultColumns}
                      >
                        {t('workbench.table.columnsResetDefault')}
                      </Button>
                    </div>
                    <ScrollFade
                      ref={columnsListRef}
                      orientation="vertical"
                      size={24}
                      shrink={0}
                      blur={0}
                      className="cb-scroll flex max-h-[260px] flex-col gap-1"
                    >
                      {model.orderedColumnIds.map((colId) => {
                        const col = columnById.get(colId)
                        if (!col) return null
                        const visibleIdx = model.visibleColumnIds.indexOf(colId)
                        const isVisible = visibleIdx !== -1
                        const isLastVisible = isVisible && model.visibleColumnIds.length <= 1
                        return (
                          <div
                            key={colId}
                            data-stagger-row=""
                            className={cn(
                              'flex items-center justify-between gap-1 rounded-lg px-1.5 py-1',
                              isVisible && 'bg-cb-subtle/65'
                            )}
                          >
                            <button
                              type="button"
                              aria-pressed={isVisible}
                              disabled={isLastVisible}
                              className={cn(
                                'flex min-w-0 flex-1 items-center justify-start gap-2 text-left text-cb-body transition-colors disabled:opacity-55',
                                isVisible ? 'text-cb-ink' : 'text-cb-faint hover:text-cb-text'
                              )}
                              onClick={() => handleToggleColumn(colId)}
                            >
                              <span
                                aria-hidden="true"
                                className={cn(
                                  'inline-flex size-4 shrink-0 items-center justify-center rounded border border-solid transition-colors',
                                  isVisible
                                    ? 'border-cb-accent bg-cb-accent text-cb-on'
                                    : 'border-cb-outline bg-transparent'
                                )}
                              >
                                {isVisible ? <CheckIcon className="size-3" /> : null}
                              </span>
                              <span className="truncate">
                                {merged ? col.disambiguatedLabel : col.label}
                              </span>
                              {!col.sortable ? (
                                <LockIcon
                                  className="size-3 shrink-0 text-cb-faint"
                                  aria-hidden="true"
                                />
                              ) : null}
                            </button>
                            {isVisible ? (
                              <div className="flex shrink-0 items-center gap-0.5">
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
                    </ScrollFade>
                    <div className="border-t border-solid border-cb-line/80 pt-2">
                      <button
                        type="button"
                        aria-pressed={effectiveShowIdColumn}
                        disabled={model.visibleColumnIds.length === 0}
                        className="flex w-full items-center justify-start gap-2 rounded-lg px-1.5 py-1 text-left text-cb-body text-cb-text transition-colors hover:bg-cb-subtle/70 disabled:opacity-50"
                        onClick={() => setShowIdColumn((prev) => !prev)}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'inline-flex size-4 shrink-0 items-center justify-center rounded border border-solid transition-colors',
                            effectiveShowIdColumn
                              ? 'border-cb-accent bg-cb-accent text-cb-on'
                              : 'border-cb-outline bg-transparent'
                          )}
                        >
                          {effectiveShowIdColumn ? <CheckIcon className="size-3" /> : null}
                        </span>
                        <span>{t('workbench.table.columnsShowId')}</span>
                      </button>
                      <p className="mt-1.5 px-1.5 text-cb-caption text-cb-faint">
                        {t('workbench.table.columnsHideSortHint')}
                      </p>
                    </div>
                  </div>
                )}
              </PopoverContent>
            </Popover>
          </div>
        </div>

        <output className="sr-only">{sortAnnouncement}</output>

        {!collapsed ? (
          <section
            ref={(node) => {
              scrollTargetRef.current = node
              setScrollEl(node)
            }}
            // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            aria-labelledby={captionId}
            className={cn('cb-scroll cb-scroll-stable w-full overflow-auto', scrollHeightClass)}
          >
            <table
              aria-rowcount={visibleRows.length + 1}
              className="w-full table-fixed"
              style={{ minWidth: table.getTotalSize() }}
            >
              <caption id={captionId} className="sr-only">
                {title}
              </caption>
              <thead className="sticky top-0 z-1 bg-cb-surface/80">
                {table.getHeaderGroups().map((group) => (
                  <tr key={group.id}>
                    {group.headers.map((header) => {
                      const colId = header.column.id
                      const colMeta = columnById.get(colId)
                      const isSystem = colId === SYSTEM_COL_ID || colId === SYSTEM_COL_TEMPLATE
                      const isSortable = isSystem || Boolean(colMeta?.sortable)
                      const isNumCol = colMeta?.kind === 'number'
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
                          className={cn(
                            'relative border-b border-solid border-cb-line/70 px-3 text-cb-caption-lg font-medium text-cb-faint transition-colors select-none first:pl-5 last:pr-5',
                            isNumCol ? 'text-right' : 'text-left',
                            isSortable && 'hover:bg-cb-subtle/75'
                          )}
                        >
                          <div
                            className={cn(
                              'flex min-h-10 items-center gap-1',
                              isNumCol && 'justify-end'
                            )}
                          >
                            {isSortable ? (
                              <button
                                type="button"
                                // oxlint-disable-next-line jsx-a11y/role-supports-aria-props
                                aria-description={t('workbench.table.sortableDescription')}
                                title={t('workbench.table.sortHeaderTooltip')}
                                className={cn(
                                  'inline-flex min-w-0 flex-1 items-center gap-1 truncate py-1 text-cb-caption-lg font-medium text-cb-faint transition-colors hover:text-cb-ink',
                                  isNumCol ? 'justify-end text-right' : 'justify-start text-left',
                                  sortDir !== null && 'font-cb-heading text-cb-ink'
                                )}
                                onClick={(evt) => handleToggleSort(colId, evt.shiftKey)}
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
                              <span
                                title={t('workbench.table.encryptedUnsortable')}
                                className={cn(
                                  'inline-flex min-w-0 flex-1 items-center gap-1 truncate py-1',
                                  isNumCol ? 'justify-end' : 'justify-start'
                                )}
                              >
                                <span className="truncate">{colLabel}</span>
                                <LockIcon
                                  className="size-3 shrink-0 text-cb-faint/70"
                                  aria-hidden="true"
                                />
                              </span>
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
                              aria-label={t('workbench.table.resizeHandleAria', {
                                column: colLabel
                              })}
                              title={t('workbench.table.resizeHandleTitle')}
                              aria-valuemin={MIN_COLUMN_WIDTH}
                              aria-valuemax={MAX_COLUMN_WIDTH}
                              aria-valuenow={liveWidth}
                              data-resizing={isResizingThis ? 'true' : undefined}
                              onMouseDown={(evt) =>
                                handleStartColumnDrag(evt, colId, header.getSize())
                              }
                              onTouchStart={(evt) =>
                                handleStartColumnDrag(evt, colId, header.getSize())
                              }
                              onDoubleClick={(evt) => {
                                evt.stopPropagation()
                                handleResetColumnWidth(colId)
                              }}
                              onKeyDown={(evt) => {
                                if (evt.key === 'ArrowRight') {
                                  evt.preventDefault()
                                  handleResizeByStep(colId, header.getSize(), 16)
                                } else if (evt.key === 'ArrowLeft') {
                                  evt.preventDefault()
                                  handleResizeByStep(colId, header.getSize(), -16)
                                }
                              }}
                              className="cb-resize-handle absolute top-0 right-0 h-full w-2.5 cursor-col-resize touch-none"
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
                  <ContextMenuTrigger render={<tbody>{renderRowsContent()}</tbody>} />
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
                <tbody>{renderRowsContent()}</tbody>
              )}
            </table>
          </section>
        ) : null}
      </section>
    </TooltipProvider>
  )
}
