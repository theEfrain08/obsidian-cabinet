import { Collapsible } from '@animate-ui/react/primitives/base-ui/collapsible'
import { Fade } from '@animate-ui/react/primitives/effects/fade'
import { ScrollFade } from '@animate-ui/react/primitives/effects/scroll-fade'
import { SlidingNumber } from '@animate-ui/react/primitives/texts/sliding-number'
import {
  ReducedMotionConfig,
  toCssTiming,
  useMotionTokens,
  useShouldReduceMotion,
  useTempoTransition
} from '@animate-ui/react/utils/motion'
import { ChevronDown, Plus, Search, ShieldAlert, Star as DefaultViewStar, X } from 'lucide-react'
import { motion } from 'motion/react'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useStore } from 'zustand'

import cabinetLogoUrl from '@/assets/cabinet-logo.svg?inline'
import {
  ArrowLeft,
  ArrowRight,
  Ellipsis,
  Eye,
  EyeOff,
  FileText,
  Lock,
  Pencil,
  Settings,
  SlidersHorizontal,
  Star,
  Trash2
} from '@/components/animate-ui/icons'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/components/ui/cn'
import { SecureCopyButton } from '@/components/ui/copy-action'
import { Input } from '@/components/ui/input'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu'
import { CabinetMotionProvider } from '@/components/ui/motion-provider'
import { Progress } from '@/components/ui/progress'
import { SelectPortal } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { CabinetToastViewport, ToastProvider, createToastManager } from '@/components/ui/toast'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useListStagger } from '@/components/ui/use-list-stagger'

import { captureAuthFocus } from './auth-focus'
import type { AuthFocus } from './auth-focus'
import { ConfigManager } from './ConfigManager'
import type { ApplyStarterPresetsUiResult, IconImportResult } from './ConfigManager'
import {
  formatDirectoryError,
  formatDisplayFieldValue,
  formatWorkbenchActionError,
  getCurrentDisplayLanguage
} from './i18n'
import type { WorkbenchActionResult } from './i18n'
import { OPTION_COLOR_BADGE_CLASSES, OptionIconView } from './OptionIconView'
import type { BuiltinPresetId } from './presets'
import type { FieldCipherContext } from './protection'
import type { CreateRecordSubmission, EditRecordSubmission } from './record-form'
import { RecordEditorDialog } from './RecordEditorDialog'
import {
  buildRecordFormView,
  buildSearchIndexEntry,
  deriveRecordShortId,
  findMatchingOption,
  isBlankDirectoryConfig,
  isRecordWritable,
  matchesSearchQuery
} from './records'
import type {
  FieldKind,
  FieldValue,
  ParsedRecord,
  RecordSnapshot,
  SchemaConfig,
  TableLayoutConfig,
  ViewsConfig
} from './records'
import { RecordsDataTable } from './RecordsDataTable'
import type { IndexedTableRecord } from './RecordsDataTable'
import type { CabinetStore } from './store'
import { TableFilterPills, TableFilterTrigger } from './TableFilterControls'
import type { ViewFilterFieldOption } from './TableFilterControls'
import { TemplateBuilderDialog } from './TemplateBuilderDialog'
import { generateTotpCode } from './totp'
import { ViewEditorDialog } from './ViewEditorDialog'
import {
  ALL_RECORDS_VIEW_ID,
  EMPTY_TABLE_FILTER_STATE,
  SYSTEM_COL_TEMPLATE,
  hasActiveColumnFilters,
  matchesColumnFilters,
  pruneInvalidColumnFilters,
  reorderViewsInConfig,
  resolveActiveTableModel,
  resolveViewTemplateIds,
  setDefaultViewInConfig,
  updateViewTableLayout
} from './views'
import type { TableFilterState, TableLayoutPatch, ViewLayoutTarget } from './views'

export interface WorkbenchActions {
  readonly saveSchema: (
    nextSchema: SchemaConfig,
    options?: {
      readonly baseSchema?: SchemaConfig
      readonly baseSchemaRaw?: string
      readonly templateEditId?: string
    }
  ) => Promise<WorkbenchActionResult>
  readonly saveViews?: (
    nextViews: ViewsConfig,
    options?: { readonly expectedViewsRaw?: string }
  ) => Promise<WorkbenchActionResult<string>>
  readonly appendViewTemplate?: (
    viewId: string,
    templateId: string
  ) => Promise<WorkbenchActionResult>
  readonly updateViewTableLayout?: (
    viewId: string,
    target: ViewLayoutTarget,
    patch: TableLayoutPatch
  ) => Promise<WorkbenchActionResult>
  readonly createRecord: (
    submission: CreateRecordSubmission
  ) => Promise<WorkbenchActionResult<ParsedRecord>>
  readonly updateRecord: (
    recordPath: string,
    snapshot: RecordSnapshot,
    submission: EditRecordSubmission
  ) => Promise<WorkbenchActionResult<ParsedRecord>>
  readonly deleteRecord: (
    recordPath: string,
    snapshot: RecordSnapshot,
    expectedDirectoryPath: string
  ) => Promise<WorkbenchActionResult>
  readonly encryptPendingField: (
    baseline: {
      readonly recordPath: string
      readonly fieldId: string
      readonly snapshot: RecordSnapshot
      readonly expectedDirectoryPath: string
      readonly expectedTemplateId: string
      readonly expectedValue: FieldValue
      readonly expectedSchemaRaw: string
    },
    isRequestStillValid: () => boolean,
    focus?: AuthFocus
  ) => Promise<WorkbenchActionResult<ParsedRecord>>
  readonly decryptField: (
    recordPath: string,
    ctx: FieldCipherContext,
    isRequestStillValid: () => boolean,
    focus?: AuthFocus
  ) => Promise<WorkbenchActionResult<FieldValue>>
  readonly openRecordNote: (recordPath: string) => Promise<void>
  readonly recheckDirectory?: () => Promise<void>
  readonly openConfigFile?: (relPath: string) => Promise<void>
  readonly applyStarterPresets?: () => Promise<ApplyStarterPresetsUiResult>
  readonly applyStarterViewsOnly?: () => Promise<WorkbenchActionResult>
  readonly importIconAsset?: (bytes: Uint8Array) => Promise<IconImportResult>
  readonly deleteSharedField?: (fieldId: string) => Promise<WorkbenchActionResult>
  readonly deleteTemplate?: (templateId: string) => Promise<WorkbenchActionResult>
}

export interface WorkbenchProps {
  readonly store: CabinetStore
  readonly portalContainer?: HTMLElement | null
  readonly actions?: WorkbenchActions
  readonly registerEscapeHandler?: (handler: () => boolean) => () => void
  readonly onLockSession: () => void
  readonly onOpenSettings: () => void
}

function makeRevealKey(recordPath: string, ctx: FieldCipherContext): string {
  return `${recordPath}:${ctx.scope}:${ctx.targetId}`
}

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

interface RevealedEntry {
  readonly value: FieldValue
  readonly kind: FieldKind | undefined
  readonly recordPath: string
  readonly recordId: string
  readonly ciphertext: string
  readonly directoryPath: string | null
  readonly directoryGeneration: number
  readonly protectionEpoch: number
  readonly blurCounter: number
}

function getFieldCiphertext(record: ParsedRecord, ctx: FieldCipherContext): string | undefined {
  if (ctx.scope === 'field') {
    return Object.hasOwn(record.fields, ctx.targetId)
      ? record.fields[ctx.targetId]?.encrypted
      : undefined
  }
  return record.localFields.find((local) => local.id === ctx.targetId)?.encrypted
}

function resolveLiveFieldKind(
  schema: SchemaConfig | null,
  record: ParsedRecord,
  ctx: FieldCipherContext
): FieldKind | undefined {
  if (ctx.scope === 'field') {
    return schema && Object.hasOwn(schema.fields, ctx.targetId)
      ? schema.fields[ctx.targetId]?.kind
      : undefined
  }
  return record.localFields.find((entry) => entry.id === ctx.targetId)?.kind
}

function didFieldDefKindsChange(prev: SchemaConfig | null, next: SchemaConfig | null): boolean {
  if (!prev || !next || prev === next) return false
  const prevKeys = Object.keys(prev.fields)
  const nextKeys = Object.keys(next.fields)
  if (prevKeys.length !== nextKeys.length) return true
  for (const fieldId of prevKeys) {
    if (!Object.hasOwn(next.fields, fieldId)) return true
    if (prev.fields[fieldId]?.kind !== next.fields[fieldId]?.kind) return true
  }
  return false
}

function formatRawClipboardValue(value: FieldValue): string {
  if (Array.isArray(value)) {
    return value.join(', ')
  }
  if (typeof value === 'object' && value !== null && 'raw' in value) {
    return value.raw
  }
  return String(value)
}

function FieldCopyButton({
  onCopy,
  disabled
}: {
  readonly onCopy: () => Promise<boolean>
  readonly disabled?: boolean
}) {
  const { t } = useTranslation()
  return (
    <SecureCopyButton
      onCopy={onCopy}
      disabled={disabled}
      ariaLabel={t('actions.copy')}
      variant="ghost"
      size="icon-sm"
    />
  )
}

function RevealedTotpPanel({
  seed,
  onCopy
}: {
  readonly seed: string
  readonly onCopy: () => Promise<boolean>
}) {
  const { t } = useTranslation()
  const [state, setState] = useState<
    | { readonly status: 'loading' }
    | { readonly status: 'ok'; readonly code: string; readonly remainingSeconds: number }
    | { readonly status: 'error' }
  >({ status: 'loading' })

  useEffect(() => {
    let cancelled = false
    const tick = async () => {
      const res = await generateTotpCode(seed, Date.now())
      if (cancelled) return
      if (res.ok) {
        setState({ status: 'ok', code: res.code, remainingSeconds: res.remainingSeconds })
      } else {
        setState({ status: 'error' })
      }
    }
    void tick()
    const timer = window.setInterval(() => {
      void tick()
    }, 1000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [seed])

  if (state.status === 'error') {
    return <span className="text-cb-body-sm text-cb-danger">{t('totp.invalidSeed')}</span>
  }
  if (state.status === 'loading') {
    return <span className="font-cb-mono text-cb-label">{t('common.loading')}</span>
  }

  const unitSuffix = t('totp.remaining', { seconds: '' }).trim()
  const isUrgent = state.remainingSeconds <= 5

  return (
    <div className="flex flex-col gap-1.5">
      <div className="inline-flex flex-wrap items-center gap-2">
        <span className="font-cb-mono text-cb-title font-bold tracking-[0.12em] text-cb-ink tabular-nums">
          {state.code}
        </span>
        <Badge
          variant={isUrgent ? 'warn' : 'soft'}
          className="inline-flex items-center gap-0.5 font-cb-mono text-cb-caption-sm tabular-nums"
        >
          <SlidingNumber number={state.remainingSeconds} padStart initiallyStable />
          {unitSuffix ? <span aria-hidden="true">{unitSuffix}</span> : null}
        </Badge>
        <SecureCopyButton
          variant="outline"
          size="xs"
          label={t('totp.copyCode')}
          copiedLabel={t('actions.copied')}
          onCopy={onCopy}
        />
      </div>
      <Progress
        value={state.remainingSeconds}
        max={30}
        className="max-w-[180px]"
        indicatorClassName={isUrgent ? 'bg-cb-warn' : 'bg-cb-accent'}
      />
    </div>
  )
}

function RevealedRecoveryCodesPanel({
  text,
  onCopy
}: {
  readonly text: string
  readonly onCopy: (text: string) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const [lineView, setLineView] = useState(false)
  const lines = useMemo(() => {
    const rawLines = text.split(/\r?\n/)
    const seen = new Map<string, number>()
    const entries: Array<{
      readonly key: string
      readonly line: string
      readonly lineNumber: number
    }> = []
    let lineNumber = 0
    for (const line of rawLines) {
      lineNumber += 1
      const count = (seen.get(line) ?? 0) + 1
      seen.set(line, count)
      entries.push({ key: `${count}:${line}`, line, lineNumber })
    }
    return entries
  }, [text])

  return (
    <div className="flex w-full flex-col gap-2">
      {!lineView ? (
        <pre className="m-0 rounded-cb-control border border-solid border-cb-line bg-cb-subtle px-3 py-2 text-left font-cb-mono text-cb-body-sm whitespace-pre-wrap text-cb-ink">
          {text}
        </pre>
      ) : (
        <div className="flex w-full flex-col gap-1.5 rounded-cb-control border border-solid border-cb-line bg-cb-subtle p-2">
          {lines.map((entry) =>
            entry.line.trim().length === 0 ? (
              <div key={entry.key} className="h-2" aria-hidden="true" />
            ) : (
              <div
                key={entry.key}
                className="flex items-center justify-between gap-2 rounded-cb-item border border-solid border-cb-line/60 bg-cb-bg px-2.5 py-1"
              >
                <span className="truncate font-cb-mono text-cb-body-sm text-cb-ink">
                  {entry.line}
                </span>
                <SecureCopyButton
                  variant="ghost"
                  size="xs"
                  ariaLabel={t('recoveryCodes.copyLine', { index: entry.lineNumber })}
                  label={t('actions.copy')}
                  copiedLabel={t('actions.copied')}
                  onCopy={() => onCopy(entry.line)}
                />
              </div>
            )
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <SecureCopyButton
          variant="outline"
          size="xs"
          label={t('recoveryCodes.copyAll')}
          copiedLabel={t('actions.copied')}
          onCopy={() => onCopy(text)}
        />
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() => setLineView((prev) => !prev)}
        >
          {lineView ? t('recoveryCodes.exitLineView') : t('recoveryCodes.lineView')}
        </Button>
      </div>
    </div>
  )
}

const VIEW_DESC_COLLAPSED_FALLBACK_PX = 54
const VIEW_DESC_TEXT_CLASS =
  'text-cb-caption-lg leading-[18px] whitespace-pre-line wrap-break-word text-cb-label'

function ViewDescriptionCollapsible({
  description,
  expandLabel,
  collapseLabel
}: {
  readonly description: string
  readonly expandLabel: string
  readonly collapseLabel: string
}) {
  const previewRef = useRef<HTMLParagraphElement | null>(null)
  const [open, setOpen] = useState(false)
  const [measure, setMeasure] = useState<{
    readonly truncated: boolean
    readonly collapsedHeight: number
  }>({ truncated: false, collapsedHeight: VIEW_DESC_COLLAPSED_FALLBACK_PX })

  useLayoutEffect(() => {
    const el = previewRef.current
    if (!el) return
    const clientHeight = el.clientHeight
    const scrollHeight = el.scrollHeight
    setMeasure({
      truncated: scrollHeight - clientHeight > 1,
      collapsedHeight: clientHeight > 0 ? clientHeight : VIEW_DESC_COLLAPSED_FALLBACK_PX
    })
  }, [])

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={setOpen}
      className="mb-1 border-b border-solid border-cb-line/70 px-2.5 pt-1 pb-2"
    >
      <p
        ref={previewRef}
        style={open ? { height: measure.collapsedHeight } : undefined}
        className={cn(VIEW_DESC_TEXT_CLASS, open ? 'overflow-hidden' : 'line-clamp-3')}
      >
        {description}
      </p>
      {measure.truncated ? (
        <>
          <Collapsible.Panel className="overflow-hidden">
            <ScrollFade
              orientation="vertical"
              size={16}
              shrink={0}
              blur={0}
              className="cb-scroll max-h-[162px]"
            >
              <div aria-hidden="true" className="overflow-hidden">
                <p style={{ marginTop: -measure.collapsedHeight }} className={VIEW_DESC_TEXT_CLASS}>
                  {description}
                </p>
              </div>
            </ScrollFade>
          </Collapsible.Panel>
          <Collapsible.Trigger className="group/desc-toggle mt-1 inline-flex cursor-pointer items-center gap-0.5 text-cb-caption font-medium text-cb-faint transition-colors outline-none hover:text-cb-accent">
            <span>{open ? collapseLabel : expandLabel}</span>
            <ChevronDown
              className="size-3 shrink-0 transition-transform duration-200 group-data-panel-open/desc-toggle:rotate-180 motion-reduce:transition-none"
              aria-hidden="true"
            />
          </Collapsible.Trigger>
        </>
      ) : null}
    </Collapsible.Root>
  )
}

function EmptyDetailFieldsCollapsible({
  defaultOpen,
  toggleLabel,
  emptyValueLabel,
  fields
}: {
  readonly defaultOpen: boolean
  readonly toggleLabel: string
  readonly emptyValueLabel: string
  readonly fields: ReadonlyArray<{ readonly fieldId: string; readonly label: string }>
}) {
  const [open, setOpen] = useState(defaultOpen)
  const listRef = useListStagger(open)
  return (
    <Collapsible.Root
      open={open}
      onOpenChange={setOpen}
      className="rounded-cb-control border border-solid border-cb-line/80 bg-cb-bg/60"
    >
      <Collapsible.Trigger className="group flex w-full items-center justify-between gap-2 px-3 py-2 text-cb-caption-lg font-cb-body text-cb-label transition-colors hover:text-cb-ink">
        <span>{toggleLabel}</span>
        <ChevronDown
          className="size-3.5 shrink-0 transition-transform duration-200 group-data-panel-open:rotate-180 motion-reduce:transition-none"
          aria-hidden="true"
        />
      </Collapsible.Trigger>
      <Collapsible.Panel className="overflow-hidden">
        <dl
          ref={listRef}
          className="flex flex-col divide-y divide-cb-line/50 border-t border-solid border-cb-line/60 px-3 py-1.5"
        >
          {fields.map((field) => (
            <div
              key={field.fieldId}
              data-stagger-row=""
              className="flex items-center justify-between gap-3 py-1.5 text-cb-body-sm"
            >
              <dt className="text-cb-label">{field.label}</dt>
              <dd className="text-cb-faint">{emptyValueLabel}</dd>
            </div>
          ))}
        </dl>
      </Collapsible.Panel>
    </Collapsible.Root>
  )
}

function WorkbenchEntranceShell({ children }: { readonly children: ReactNode }) {
  const { transition } = useMotionTokens()
  return (
    <Fade transition={transition.reveal} className="h-full w-full min-w-0">
      {children}
    </Fade>
  )
}

function TopRouteLabel({
  routeKey,
  label,
  animateOnMount
}: {
  readonly routeKey: 'workbench' | 'config'
  readonly label: string
  readonly animateOnMount: boolean
}) {
  const { blur, transition } = useMotionTokens()
  const reduce = useShouldReduceMotion()
  return (
    <motion.span
      key={routeKey}
      aria-current="page"
      initial={
        animateOnMount
          ? {
              opacity: 0,
              filter: blur.icon,
              y: reduce ? 0 : 4
            }
          : false
      }
      animate={{
        opacity: 1,
        filter: 'blur(0px)',
        y: 0,
        transitionEnd: { filter: 'none' }
      }}
      transition={transition.reveal}
      className="inline-block truncate text-cb-title-sm leading-none font-cb-heading tracking-[-0.01em] text-cb-label sm:text-cb-title"
    >
      {label}
    </motion.span>
  )
}

function WorkbenchPageMotion({
  active,
  children
}: {
  readonly active: boolean
  readonly children: ReactNode
}) {
  const { blur, transition } = useMotionTokens()
  const reduce = useShouldReduceMotion()
  return (
    <motion.div
      initial="hidden"
      animate={active ? 'visible' : 'hidden'}
      variants={{
        hidden: {
          opacity: 0,
          filter: blur.surface,
          y: reduce ? 0 : 8,
          transition: transition.instant
        },
        visible: {
          opacity: 1,
          filter: 'blur(0px)',
          y: 0,
          transition: transition.panelIn,
          transitionEnd: { filter: 'none' }
        }
      }}
      className="mx-auto flex w-full max-w-cb-content flex-1 flex-col gap-5 px-cb-pad pt-5 pb-14 cb-compact:gap-4 cb-compact:pt-4 cb-compact:pb-10"
    >
      {children}
    </motion.div>
  )
}

const VIEW_SLIDE_DISTANCE = 60

function getRelativeTabLeft(list: HTMLElement, element: Element): number {
  const listRect = list.getBoundingClientRect()
  return element.getBoundingClientRect().left - listRect.left - list.clientLeft + list.scrollLeft
}

function sanitizeExitGhost(node: HTMLElement): HTMLElement {
  const ghost = node.cloneNode(true)
  if (!(ghost instanceof HTMLElement)) {
    throw new Error('Expected cloned element to be HTMLElement')
  }
  ghost.removeAttribute('id')
  ghost.setAttribute('aria-hidden', 'true')
  ghost.inert = true
  for (const el of ghost.querySelectorAll('[id],[data-table-key],[data-slot],[tabindex]')) {
    el.removeAttribute('id')
    el.removeAttribute('data-table-key')
    el.removeAttribute('data-slot')
    el.removeAttribute('tabindex')
  }
  ghost.style.position = 'absolute'
  ghost.style.inset = '0 0 auto 0'
  ghost.style.width = '100%'
  ghost.style.margin = '0'
  ghost.style.pointerEvents = 'none'
  ghost.style.zIndex = '0'
  return ghost
}

export function Workbench(props: WorkbenchProps) {
  const generation = useStore(props.store, (state) => state.directoryGeneration)
  return (
    <CabinetMotionProvider>
      <SelectPortal value={props.portalContainer ?? null}>
        <WorkbenchEntranceShell>
          <DirectoryWorkbench key={generation} {...props} />
        </WorkbenchEntranceShell>
      </SelectPortal>
    </CabinetMotionProvider>
  )
}

function DirectoryWorkbench({
  store,
  portalContainer,
  actions,
  registerEscapeHandler,
  onLockSession,
  onOpenSettings
}: WorkbenchProps) {
  const { t, i18n } = useTranslation()
  const displayLanguage = getCurrentDisplayLanguage(i18n)
  const status = useStore(store, (s) => s.status)
  const directoryPath = useStore(store, (s) => s.directoryPath)
  const directoryGeneration = useStore(store, (s) => s.directoryGeneration)
  const protectionEpoch = useStore(store, (s) => s.protectionEpoch)
  const directoryError = useStore(store, (s) => s.directoryError)
  const schema = useStore(store, (s) => s.schema)
  const schemaRaw = useStore(store, (s) => s.schemaRaw)
  const views = useStore(store, (s) => s.views)
  const viewsRaw = useStore(store, (s) => s.viewsRaw)
  const viewsCorruptDetail = useStore(store, (s) => s.viewsCorruptDetail)
  const keyMismatchPaths = useStore(store, (s) => s.keyMismatchPaths)
  const unreadableRecordPaths = useStore(store, (s) => s.unreadableRecordPaths)
  const syncError = useStore(store, (s) => s.syncError)
  const recordsByPath = useStore(store, (s) => s.recordsByPath)
  const derivedByPath = useStore(store, (s) => s.derivedByPath)
  const orderedRecordPaths = useStore(store, (s) => s.orderedRecordPaths)
  const snapshotsByPath = useStore(store, (s) => s.snapshotsByPath)
  const iconAssetsById = useStore(store, (s) => s.iconAssetsById)
  const settings = useStore(store, (s) => s.settings)
  const deviceAuthorized = useStore(store, (s) => s.deviceAuthorized)
  const viewVerified = useStore(store, (s) => s.viewVerified)
  const blurCounter = useStore(store, (s) => s.blurCounter)

  // Pane-local Workbench navigation & filters (never persisted to views.json)
  const [activeViewId, setActiveViewId] = useState<string>(() => {
    const initial = store.getState().views
    const def = initial?.defaultView
    if (def && def !== ALL_RECORDS_VIEW_ID && initial?.views.some((item) => item.id === def)) {
      return def
    }
    return ALL_RECORDS_VIEW_ID
  })
  const [layoutMode, setLayoutMode] = useState<'split' | 'merged'>('split')
  const [searchQuery, setSearchQuery] = useState('')
  const [viewFilters, setViewFilters] = useState<TableFilterState>(EMPTY_TABLE_FILTER_STATE)
  const [allViewLayout, setAllViewLayout] = useState<TableLayoutConfig | undefined>(undefined)
  const [savedHiddenNotice, setSavedHiddenNotice] = useState<{
    readonly recordPath: string
    readonly shortId: string
  } | null>(null)
  const [filterPrunedNotice, setFilterPrunedNotice] = useState(false)
  const [selectedRecordPath, setSelectedRecordPath] = useState<string | null>(null)
  const [revealedValues, setRevealedValues] = useState<Readonly<Record<string, RevealedEntry>>>({})
  const [partialViewsRetryNeeded, setPartialViewsRetryNeeded] = useState(false)
  const [paneNotice, setPaneNotice] = useState<
    | {
        readonly tone: 'warn' | 'danger'
        readonly key:
          | 'totp.invalidSeed'
          | 'workbench.records.clipboardUnavailable'
          | 'workbench.records.copyFailed'
          | 'configManager.templates.partialSaveNotice'
      }
    | {
        readonly tone: 'warn'
        readonly key: 'templateBuilder.appendFailed'
        readonly templateId: string
        readonly viewId: string
        readonly viewName: string
      }
    | {
        readonly tone: 'danger'
        readonly actionReason: Exclude<WorkbenchActionResult, { readonly ok: true }>['reason']
        readonly detail?: string
      }
    | null
  >(null)

  // Pane navigation and editors
  const [managing, setManaging] = useState(false)
  const [hasSwitchedRoute, setHasSwitchedRoute] = useState(false)
  const [detailOpen, setDetailOpen] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const [activeViewMenuOpen, setActiveViewMenuOpen] = useState(false)
  const [activeViewAnchor, setActiveViewAnchor] = useState<HTMLElement | null>(null)
  const motionTokens = useMotionTokens()
  const reduceMotion = useShouldReduceMotion()
  const viewSlideEnterTransition = useTempoTransition(
    reduceMotion
      ? { duration: 0.3, ease: motionTokens.ease.out }
      : { duration: 0.4, ease: motionTokens.ease.out }
  )
  const [viewSlide, setViewSlide] = useState<{
    readonly active: boolean
    readonly dir: -1 | 1
  }>({ active: false, dir: 1 })
  const toastManager = useMemo(() => createToastManager(), [])
  const activeGoodToastIdRef = useRef<string | null>(null)
  const viewStageRef = useRef<HTMLDivElement>(null)
  const viewContentRef = useRef<HTMLDivElement>(null)
  const viewGhostCleanupRef = useRef<(() => void) | null>(null)
  const viewTabsListRef = useRef<HTMLDivElement>(null)
  const pendingTabReorderRef = useRef<{
    readonly movedId: string
    readonly expectedOrderKey: string
    readonly beforeTabs: ReadonlyMap<string, number>
    readonly beforeIndicatorLeft: number | null
  } | null>(null)
  const tabReorderAnimsRef = useRef<readonly Animation[]>([])
  const tabReorderCleanupRef = useRef<(() => void) | null>(null)
  const tabReorderRunIdRef = useRef(0)
  const activeTabPressRef = useRef<{
    readonly viewId: string
    readonly wasActive: boolean
  } | null>(null)
  const [viewDialog, setViewDialog] = useState<{
    readonly open: boolean
    readonly mode: 'create' | 'edit'
    readonly viewId?: string
  }>({ open: false, mode: 'create' })
  const [templateDialog, setTemplateDialog] = useState<{
    readonly open: boolean
    readonly mode: 'create' | 'edit' | 'clone' | 'preset'
    readonly templateId?: string
    readonly presetId?: BuiltinPresetId
    readonly targetView?: { id: string; name: string }
  }>({ open: false, mode: 'create' })
  const [recordDialog, setRecordDialog] = useState<{
    readonly open: boolean
    readonly mode: 'create' | 'edit'
    readonly templateId: string
    readonly recordPath?: string
    readonly record?: ParsedRecord
    readonly snapshot?: RecordSnapshot
    readonly directoryPath?: string
    readonly directoryGeneration?: number
  }>({ open: false, mode: 'create', templateId: '' })
  const [pendingEncryptConfirm, setPendingEncryptConfirm] = useState<{
    readonly recordPath: string
    readonly recordId: string
    readonly fieldId: string
    readonly fieldLabel: string
    readonly snapshot: RecordSnapshot
    readonly expectedDirectoryPath: string
    readonly expectedDirectoryGeneration: number
    readonly expectedTemplateId: string
    readonly expectedValue: FieldValue
    readonly expectedSchemaRaw: string
  } | null>(null)
  const [encryptingPending, setEncryptingPending] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState<{
    readonly recordPath: string
    readonly shortId: string
    readonly snapshot: RecordSnapshot
    readonly expectedDirectoryPath: string
    readonly expectedDirectoryGeneration: number
  } | null>(null)
  const [deletingRecord, setDeletingRecord] = useState(false)

  const searchId = useId()
  const activeViewIdRef = useRef(activeViewId)
  const manageRef = useRef<HTMLButtonElement>(null)
  const configBackRef = useRef<HTMLButtonElement>(null)
  const detailRef = useRef<HTMLElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const mountedRef = useRef(true)
  const revealSeqRef = useRef(0)
  const fieldRequests = useRef(new Map<string, number>())
  const revealedValuesRef = useRef<Readonly<Record<string, RevealedEntry>>>({})
  const activeTargetRef = useRef<{ path: string | null; recordId: string | null }>({
    path: null,
    recordId: null
  })
  const lastAppliedDefaultDirRef = useRef<string | null>(
    store.getState().status === 'ready' && store.getState().views !== null
      ? store.getState().directoryPath
      : null
  )
  const recordCloseRequestRef = useRef<(() => void) | null>(null)
  const templateCloseRequestRef = useRef<(() => void) | null>(null)
  const viewCloseRequestRef = useRef<(() => void) | null>(null)
  const configCloseRequestRef = useRef<(() => void) | null>(null)
  const encryptCancelRef = useRef<HTMLButtonElement | null>(null)
  const deleteCancelRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    revealedValuesRef.current = revealedValues
  }, [revealedValues])

  useEffect(() => {
    activeViewIdRef.current = activeViewId
  }, [activeViewId])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      revealSeqRef.current += 1
      viewGhostCleanupRef.current?.()
      viewGhostCleanupRef.current = null
      tabReorderCleanupRef.current?.()
      tabReorderCleanupRef.current = null
      for (const anim of tabReorderAnimsRef.current) {
        anim.cancel()
      }
      tabReorderAnimsRef.current = []
    }
  }, [])

  useEffect(() => {
    return store.subscribe((next, prev) => {
      const vaultKeyChanged =
        next.vaultKeyMeta?.keyId !== prev.vaultKeyMeta?.keyId ||
        next.vaultKeyMeta?.mtime !== prev.vaultKeyMeta?.mtime
      const requireAuthTurnedOn =
        Boolean(next.settings?.requireSystemAuth) && !prev.settings?.requireSystemAuth
      const keyMismatchAppeared =
        next.keyMismatchPaths.length > 0 && prev.keyMismatchPaths.length === 0
      const invalidated =
        next.status !== 'ready' ||
        next.directoryPath !== prev.directoryPath ||
        next.directoryGeneration !== prev.directoryGeneration ||
        next.protectionEpoch !== prev.protectionEpoch ||
        !next.deviceAuthorized ||
        (prev.viewVerified && !next.viewVerified) ||
        vaultKeyChanged ||
        requireAuthTurnedOn ||
        keyMismatchAppeared
      if (invalidated || next.blurCounter !== prev.blurCounter) {
        if (invalidated) revealSeqRef.current += 1
        setRevealedValues({})
      } else if (next.recordsByPath !== prev.recordsByPath || next.schema !== prev.schema) {
        const currentEntries = revealedValuesRef.current
        const keys = Object.keys(currentEntries)
        const fieldKindsChanged =
          next.schema !== prev.schema && didFieldDefKindsChange(prev.schema, next.schema)
        let pruned = false
        const kept: Record<string, RevealedEntry> = {}
        for (const key of keys) {
          const entry = currentEntries[key]
          if (!entry) continue
          const rec = Object.hasOwn(next.recordsByPath, entry.recordPath)
            ? next.recordsByPath[entry.recordPath]
            : undefined
          const ctx: FieldCipherContext | null = key.startsWith(`${entry.recordPath}:field:`)
            ? {
                recordId: entry.recordId,
                scope: 'field',
                targetId: key.slice(entry.recordPath.length + 7)
              }
            : key.startsWith(`${entry.recordPath}:local:`)
              ? {
                  recordId: entry.recordId,
                  scope: 'local',
                  targetId: key.slice(entry.recordPath.length + 7)
                }
              : null
          const liveKind = rec && ctx ? resolveLiveFieldKind(next.schema, rec, ctx) : undefined
          if (
            rec &&
            ctx &&
            liveKind !== undefined &&
            entry.kind === liveKind &&
            rec.recordId === entry.recordId &&
            getFieldCiphertext(rec, ctx) === entry.ciphertext
          ) {
            kept[key] = entry
          } else {
            pruned = true
          }
        }
        if (pruned || fieldKindsChanged) {
          revealSeqRef.current += 1
        }
        if (pruned) {
          setRevealedValues(kept)
        }
      }
      if (next.schema !== prev.schema) setDeleteConfirm(null)
      if (next.directoryPath !== prev.directoryPath) {
        lastAppliedDefaultDirRef.current = null
        setLayoutMode('split')
        setSearchQuery('')
        setViewFilters(EMPTY_TABLE_FILTER_STATE)
        setAllViewLayout(undefined)
        setSavedHiddenNotice(null)
        setFilterPrunedNotice(false)
        setPaneNotice(null)
        setSelectedRecordPath(null)
        setPartialViewsRetryNeeded(false)
        setActiveViewMenuOpen(false)
        setViewSlide({ active: false, dir: 1 })
        pendingTabReorderRef.current = null
      }
      if (
        next.status === 'ready' &&
        next.views !== null &&
        next.directoryPath !== null &&
        next.directoryPath !== lastAppliedDefaultDirRef.current
      ) {
        const def = next.views.defaultView
        const resolvedDefault =
          def && def !== ALL_RECORDS_VIEW_ID && next.views.views.some((item) => item.id === def)
            ? def
            : ALL_RECORDS_VIEW_ID
        setActiveViewId(resolvedDefault)
        lastAppliedDefaultDirRef.current = next.directoryPath
      } else if (next.schema && next.schema !== prev.schema) {
        setViewFilters((curr) => {
          if (curr.rules.length === 0) return curr
          const currViewId = activeViewIdRef.current
          const currCustomView =
            currViewId === ALL_RECORDS_VIEW_ID
              ? null
              : (next.views?.views.find((v) => v.id === currViewId) ?? null)
          const tplIds = resolveViewTemplateIds(next.schema!, currCustomView)
          const model = resolveActiveTableModel(next.schema!, tplIds, tplIds.length > 1)
          const allowedFields = new Set(model.filterableFieldIds)
          if (tplIds.length > 1) {
            allowedFields.add(SYSTEM_COL_TEMPLATE)
          }
          const pruned = pruneInvalidColumnFilters(allowedFields, curr)
          if (pruned.droppedFieldIds.length > 0) {
            setFilterPrunedNotice(true)
            return pruned.nextFilters
          }
          return curr
        })
      }
    })
  }, [store])

  const pushGoodToast = (message: string) => {
    setPaneNotice(null)
    if (activeGoodToastIdRef.current) {
      toastManager.close(activeGoodToastIdRef.current)
    }
    activeGoodToastIdRef.current = toastManager.add({
      title: message,
      timeout: 2600,
      type: 'good'
    })
  }

  const closeDetailDrawer = () => {
    revealSeqRef.current += 1
    fieldRequests.current.clear()
    setRevealedValues({})
    setDetailOpen(false)
    setSelectedRecordPath(null)
  }

  const hasOpenOverlay = Boolean(
    pendingEncryptConfirm ||
    deleteConfirm ||
    recordDialog.open ||
    templateDialog.open ||
    viewDialog.open ||
    managing ||
    detailOpen
  )

  useEffect(() => {
    if (!registerEscapeHandler || !hasOpenOverlay) return undefined
    return registerEscapeHandler(() => {
      // Obsidian handles Escape in capture, before the select can dismiss itself.
      if (portalContainer?.querySelector('[data-slot="select-popup"][data-open]')) return false
      if (pendingEncryptConfirm) {
        setPendingEncryptConfirm(null)
        return true
      }
      if (deleteConfirm) {
        setDeleteConfirm(null)
        return true
      }
      if (recordDialog.open) {
        if (recordCloseRequestRef.current) {
          recordCloseRequestRef.current()
        } else {
          setRecordDialog((prev) => ({ ...prev, open: false }))
        }
        return true
      }
      if (templateDialog.open) {
        if (templateCloseRequestRef.current) {
          templateCloseRequestRef.current()
        } else {
          setTemplateDialog((prev) => ({ ...prev, open: false }))
        }
        return true
      }
      if (viewDialog.open) {
        if (viewCloseRequestRef.current) {
          viewCloseRequestRef.current()
        } else {
          setViewDialog((prev) => ({ ...prev, open: false }))
        }
        return true
      }
      if (detailOpen) {
        revealSeqRef.current += 1
        fieldRequests.current.clear()
        setRevealedValues({})
        setDetailOpen(false)
        setSelectedRecordPath(null)
        return true
      }
      if (managing) {
        if (configCloseRequestRef.current) {
          configCloseRequestRef.current()
        } else {
          setManaging(false)
        }
        return true
      }
      return false
    })
  }, [
    registerEscapeHandler,
    portalContainer,
    hasOpenOverlay,
    pendingEncryptConfirm,
    deleteConfirm,
    recordDialog.open,
    templateDialog.open,
    viewDialog.open,
    detailOpen,
    managing
  ])

  const templateEntries = useMemo(() => (schema ? Object.entries(schema.templates) : []), [schema])
  const enabledTemplateEntries = useMemo(
    () => templateEntries.filter(([, tpl]) => tpl.enabled),
    [templateEntries]
  )

  const customViews = useMemo(() => views?.views ?? [], [views])
  const customViewsOrderKey = useMemo(
    () => customViews.map((view) => view.id).join('\u001f'),
    [customViews]
  )

  useLayoutEffect(() => {
    const pending = pendingTabReorderRef.current
    if (!pending || pending.expectedOrderKey !== customViewsOrderKey) return
    pendingTabReorderRef.current = null

    tabReorderCleanupRef.current?.()
    tabReorderCleanupRef.current = null
    const runId = ++tabReorderRunIdRef.current
    for (const anim of tabReorderAnimsRef.current) {
      anim.cancel()
    }
    tabReorderAnimsRef.current = []

    if (reduceMotion) return
    const list = viewTabsListRef.current
    if (!list) return

    const { duration, easing } = toCssTiming(motionTokens.spring.selection)
    if (duration <= 0) return

    const moves: Array<{
      readonly content: HTMLElement
      readonly tab: HTMLElement | null
      readonly id: string
      readonly dx: number
    }> = []
    for (const content of list.querySelectorAll<HTMLElement>('[data-view-tab-content]')) {
      const id = content.dataset.viewTabContent
      if (!id) continue
      const prevLeft = pending.beforeTabs.get(id)
      if (prevLeft === undefined) continue
      const dx = prevLeft - getRelativeTabLeft(list, content)
      if (Math.abs(dx) < 0.5) continue
      moves.push({
        content,
        tab: content.closest<HTMLElement>('[data-animate-ui-tab]'),
        id,
        dx
      })
    }
    if (moves.length === 0) return

    const startTime = performance.now()
    const running: Animation[] = []

    for (const { content, tab, id, dx } of moves) {
      if (typeof content.animate !== 'function') continue
      if (tab) {
        tab.style.zIndex = id === pending.movedId ? '3' : '1'
      }
      const anim = content.animate([{ translate: `${dx}px 0px` }, { translate: '0px 0px' }], {
        duration,
        easing,
        fill: 'backwards',
        composite: 'add'
      })
      anim.startTime = startTime
      const clearZIndex = () => {
        if (tab && tabReorderRunIdRef.current === runId) {
          tab.style.zIndex = ''
        }
      }
      void anim.finished.then(clearZIndex, clearZIndex)
      running.push(anim)
    }

    const indicator = list.querySelector<HTMLElement>('[data-slot="tabs-indicator"]')
    const activeTab = list.querySelector<HTMLElement>('[data-animate-ui-tab][aria-selected="true"]')
    if (
      indicator &&
      activeTab &&
      pending.beforeIndicatorLeft !== null &&
      typeof indicator.animate === 'function'
    ) {
      const expectedIndicatorLeft = getRelativeTabLeft(list, activeTab)
      const indicatorDx = pending.beforeIndicatorLeft - expectedIndicatorLeft
      if (Math.abs(indicatorDx) >= 0.5) {
        let disposed = false
        let observer: MutationObserver | null = null
        let fallbackTimer: number | null = null

        const stopWaiting = () => {
          if (disposed) return
          disposed = true
          observer?.disconnect()
          observer = null
          if (fallbackTimer !== null) {
            window.clearTimeout(fallbackTimer)
            fallbackTimer = null
          }
        }

        const startIndicatorGlide = () => {
          stopWaiting()
          if (
            tabReorderRunIdRef.current !== runId ||
            (typeof indicator.getAnimations === 'function' && indicator.getAnimations().length > 0)
          ) {
            return
          }
          const anim = indicator.animate(
            [{ translate: `${indicatorDx}px 0px` }, { translate: '0px 0px' }],
            { duration, easing, fill: 'backwards', composite: 'add' }
          )
          anim.startTime = startTime
          running.push(anim)
          tabReorderAnimsRef.current = running
        }

        const currentLeft = parseFloat(indicator.style.left)
        if (Number.isFinite(currentLeft) && Math.abs(currentLeft - expectedIndicatorLeft) < 1) {
          startIndicatorGlide()
        } else {
          observer = new MutationObserver(() => {
            const left = parseFloat(indicator.style.left)
            if (Number.isFinite(left) && Math.abs(left - expectedIndicatorLeft) < 1) {
              startIndicatorGlide()
            }
          })
          observer.observe(indicator, { attributes: true, attributeFilter: ['style'] })
          fallbackTimer = window.setTimeout(stopWaiting, 150)
          tabReorderCleanupRef.current = stopWaiting
        }
      }
    }

    tabReorderAnimsRef.current = running
  }, [customViewsOrderKey, motionTokens.spring.selection, reduceMotion])
  const activeCustomView = useMemo(
    () =>
      activeViewId === ALL_RECORDS_VIEW_ID
        ? null
        : (customViews.find((view) => view.id === activeViewId) ?? null),
    [activeViewId, customViews]
  )
  const effectiveViewId = activeCustomView ? activeCustomView.id : ALL_RECORDS_VIEW_ID
  const viewTemplateIdsKey = useMemo(
    () => (schema ? resolveViewTemplateIds(schema, activeCustomView).join('\u001f') : ''),
    [schema, activeCustomView]
  )
  const viewTemplateIds = useMemo(
    () => (viewTemplateIdsKey.length > 0 ? viewTemplateIdsKey.split('\u001f') : []),
    [viewTemplateIdsKey]
  )
  const effectiveLayoutMode: 'split' | 'merged' =
    activeCustomView && viewTemplateIds.length >= 2 ? layoutMode : 'split'

  const indexedRecords = useMemo(() => {
    const out: IndexedTableRecord[] = []
    for (const path of orderedRecordPaths) {
      const derived = Object.hasOwn(derivedByPath, path) ? derivedByPath[path] : undefined
      if (derived) {
        out.push(derived)
      }
    }
    return out
  }, [orderedRecordPaths, derivedByPath])

  const viewTemplateIdSet = useMemo(() => new Set(viewTemplateIds), [viewTemplateIds])
  const isAllRecordsView = activeCustomView === null
  const viewAllRecords = useMemo(
    () =>
      isAllRecordsView
        ? indexedRecords
        : indexedRecords.filter((item) => viewTemplateIdSet.has(item.record.templateId)),
    [isAllRecordsView, indexedRecords, viewTemplateIdSet]
  )

  const activeCustomViewId = activeCustomView?.id ?? null
  const tableSections = useMemo((): ReadonlyArray<{
    readonly tableKey: string
    readonly title: string
    readonly templateIds: readonly string[]
    readonly merged: boolean
    readonly showTemplateColumn: boolean
    readonly rows: readonly IndexedTableRecord[]
    readonly splitTemplateId: string | undefined
  }> => {
    if (!schema) return []
    if (activeCustomViewId === null) {
      const hasUnknownTemplate = viewAllRecords.some(
        (item) => !Object.hasOwn(schema.templates, item.record.templateId)
      )
      return [
        {
          tableKey: 'all',
          title: t('workbench.views.allRecords'),
          templateIds: viewTemplateIds,
          merged: viewTemplateIds.length > 1,
          showTemplateColumn: viewTemplateIds.length > 1 || hasUnknownTemplate,
          rows: viewAllRecords,
          splitTemplateId: undefined
        }
      ]
    }
    if (viewTemplateIds.length === 0) return []
    if (effectiveLayoutMode === 'merged' && viewTemplateIds.length >= 2) {
      return [
        {
          tableKey: 'merged',
          title: t('workbench.views.mergedTableTitle'),
          templateIds: viewTemplateIds,
          merged: true,
          showTemplateColumn: true,
          rows: viewAllRecords,
          splitTemplateId: undefined
        }
      ]
    }
    return viewTemplateIds.map((tplId) => {
      const sourceItems = viewAllRecords.filter((item) => item.record.templateId === tplId)
      const tplName = Object.hasOwn(schema.templates, tplId)
        ? (schema.templates[tplId]?.name ?? tplId)
        : tplId
      return {
        tableKey: `split:${tplId}`,
        title: tplName,
        templateIds: [tplId],
        merged: false,
        showTemplateColumn: false,
        rows: sourceItems,
        splitTemplateId: tplId
      }
    })
  }, [schema, activeCustomViewId, viewTemplateIds, effectiveLayoutMode, viewAllRecords, t])

  const viewFilterableFields = useMemo((): readonly ViewFilterFieldOption[] => {
    if (!schema || viewTemplateIds.length === 0) return []
    const isMultiTemplate = viewTemplateIds.length > 1
    const activeLayout =
      activeCustomView === null
        ? allViewLayout
        : isMultiTemplate
          ? activeCustomView.merged
          : Object.hasOwn(activeCustomView.tables, viewTemplateIds[0]!)
            ? activeCustomView.tables[viewTemplateIds[0]!]
            : undefined
    const viewModel = resolveActiveTableModel(
      schema,
      viewTemplateIds,
      isMultiTemplate,
      activeLayout
    )
    const colById = new Map(viewModel.availableColumns.map((col) => [col.fieldId, col]))

    const orderedFieldIds: string[] = []
    if (isMultiTemplate && activeCustomView !== null && effectiveLayoutMode === 'split') {
      const seen = new Set<string>()
      for (const tplId of viewTemplateIds) {
        const tplLayout = Object.hasOwn(activeCustomView.tables, tplId)
          ? activeCustomView.tables[tplId]
          : undefined
        const tplModel = resolveActiveTableModel(schema, [tplId], false, tplLayout)
        for (const colId of tplModel.orderedColumnIds) {
          if (seen.has(colId)) continue
          seen.add(colId)
          orderedFieldIds.push(colId)
        }
      }
      for (const colId of viewModel.orderedColumnIds) {
        if (seen.has(colId)) continue
        seen.add(colId)
        orderedFieldIds.push(colId)
      }
    } else {
      orderedFieldIds.push(...viewModel.orderedColumnIds)
    }

    const out: ViewFilterFieldOption[] = []
    for (const fieldId of orderedFieldIds) {
      const col = colById.get(fieldId)
      if (!col || !col.filterable) continue
      let scopeHint = ''
      if (isMultiTemplate) {
        const owners = viewTemplateIds.filter((tid) =>
          schema.templates[tid]?.fields.some((usage) => usage.id === col.fieldId)
        )
        if (owners.length === 1) {
          const ownerName = schema.templates[owners[0]!]?.name ?? ''
          if (ownerName && !col.disambiguatedLabel.includes(ownerName)) {
            scopeHint = ownerName
          }
        }
      }
      out.push({
        fieldId: col.fieldId,
        label: isMultiTemplate ? col.disambiguatedLabel : col.label,
        scopeHint,
        kind: col.kind,
        ...(col.listId !== undefined ? { listId: col.listId } : {})
      })
    }

    if (isMultiTemplate) {
      out.push({
        fieldId: SYSTEM_COL_TEMPLATE,
        label: t('workbench.table.templateColumn'),
        scopeHint: '',
        kind: 'system'
      })
    }

    return out
  }, [schema, viewTemplateIds, activeCustomView, effectiveLayoutMode, allViewLayout, t])

  const viewRecords = useMemo(() => viewAllRecords.map((item) => item.record), [viewAllRecords])

  const hasAnyActiveFilter = useMemo(() => hasActiveColumnFilters(viewFilters), [viewFilters])

  const filteredRecords = useMemo(() => {
    if (!schema) return []
    const hasSearch = searchQuery.trim().length > 0
    if (!hasSearch && !hasAnyActiveFilter) return viewAllRecords
    return viewAllRecords.filter((item) => {
      if (hasSearch && item.searchEntry && !matchesSearchQuery(item.searchEntry, searchQuery)) {
        return false
      }
      if (hasAnyActiveFilter && !matchesColumnFilters(schema, item.record, viewFilters)) {
        return false
      }
      return true
    })
  }, [schema, viewAllRecords, searchQuery, hasAnyActiveFilter, viewFilters])

  const activeItem = useMemo(
    () =>
      selectedRecordPath !== null
        ? (filteredRecords.find((item) => item.record.path === selectedRecordPath) ?? null)
        : null,
    [filteredRecords, selectedRecordPath]
  )
  const activeRecord = activeItem?.record ?? null
  const activeRecordPath = activeRecord?.path ?? null
  const activeRecordId = activeRecord?.recordId ?? null
  useLayoutEffect(() => {
    const prev = activeTargetRef.current
    if (prev.path !== activeRecordPath || prev.recordId !== activeRecordId) {
      activeTargetRef.current = { path: activeRecordPath, recordId: activeRecordId }
      fieldRequests.current.clear()
      revealSeqRef.current += 1
      queueMicrotask(() => {
        if (!mountedRef.current) return
        setRevealedValues((curr) => (Object.keys(curr).length === 0 ? curr : {}))
      })
    }
  }, [activeRecordPath, activeRecordId])
  const activeFormView = useMemo(
    () => (schema && activeItem ? buildRecordFormView(schema, activeItem.record) : null),
    [schema, activeItem]
  )

  const clearViewGhost = () => {
    viewGhostCleanupRef.current?.()
    viewGhostCleanupRef.current = null
  }

  const launchViewExitGhost = (dir: -1 | 1) => {
    clearViewGhost()
    const stage = viewStageRef.current
    const content = viewContentRef.current
    if (!stage || !content || typeof content.animate !== 'function') return
    const ghost = sanitizeExitGhost(content)
    stage.append(ghost)
    const keyframes: Keyframe[] = reduceMotion
      ? [
          { opacity: 1, filter: 'blur(0px)' },
          { opacity: 0, filter: motionTokens.blur.panel }
        ]
      : [
          { opacity: 1, transform: 'translateX(0px)' },
          { opacity: 0, transform: `translateX(${-dir * VIEW_SLIDE_DISTANCE}px)` }
        ]
    const animation = ghost.animate(keyframes, {
      duration: (reduceMotion ? 150 : 200) * motionTokens.tempo,
      easing: `cubic-bezier(${motionTokens.ease.leave.join(',')})`,
      fill: 'forwards'
    })
    const cleanup = () => {
      animation.cancel()
      ghost.remove()
      if (viewGhostCleanupRef.current === cleanup) {
        viewGhostCleanupRef.current = null
      }
    }
    viewGhostCleanupRef.current = cleanup
    void animation.finished.then(cleanup, cleanup)
  }

  const handleSelectView = (nextViewId: string) => {
    tabReorderCleanupRef.current?.()
    tabReorderCleanupRef.current = null
    for (const anim of tabReorderAnimsRef.current) {
      anim.cancel()
    }
    tabReorderAnimsRef.current = []
    if (nextViewId !== effectiveViewId) {
      const viewOrder = [ALL_RECORDS_VIEW_ID, ...customViews.map((view) => view.id)]
      const prevIdx = viewOrder.indexOf(effectiveViewId)
      const nextIdx = viewOrder.indexOf(nextViewId)
      const dir: -1 | 1 = prevIdx !== -1 && nextIdx !== -1 && nextIdx < prevIdx ? -1 : 1
      setViewSlide({ active: true, dir })
      launchViewExitGhost(dir)
    } else {
      clearViewGhost()
    }
    revealSeqRef.current += 1
    setRevealedValues({})
    setDetailOpen(false)
    setSelectedRecordPath(null)
    setActiveViewMenuOpen(false)
    setActiveViewId(nextViewId)
    setLayoutMode('split')
    setSearchQuery('')
    setViewFilters(EMPTY_TABLE_FILTER_STATE)
    setSavedHiddenNotice(null)
    setFilterPrunedNotice(false)
  }

  const handleChangeLayoutMode = (nextMode: 'split' | 'merged') => {
    if (nextMode === layoutMode) return
    revealSeqRef.current += 1
    setRevealedValues({})
    setDetailOpen(false)
    setLayoutMode(nextMode)
    setSavedHiddenNotice(null)
  }

  const handleSelectRecord = (recordPath: string) => {
    revealSeqRef.current += 1
    setRevealedValues({})
    setSelectedRecordPath(recordPath)
    setDetailOpen(true)
  }

  const openEditRecordByPath = (recordPath: string) => {
    const targetRecord = Object.hasOwn(recordsByPath, recordPath)
      ? recordsByPath[recordPath]
      : undefined
    const frozenSnap = Object.hasOwn(snapshotsByPath, recordPath)
      ? snapshotsByPath[recordPath]
      : undefined
    if (!targetRecord || !frozenSnap || directoryPath === null || !isRecordWritable(targetRecord)) {
      return
    }
    setRecordDialog({
      open: true,
      mode: 'edit',
      templateId: targetRecord.templateId,
      recordPath: targetRecord.path,
      record: targetRecord,
      snapshot: frozenSnap,
      directoryPath,
      directoryGeneration
    })
  }

  const openDeleteRecordByPath = (recordPath: string) => {
    const targetRecord = Object.hasOwn(recordsByPath, recordPath)
      ? recordsByPath[recordPath]
      : undefined
    const frozenSnap = Object.hasOwn(snapshotsByPath, recordPath)
      ? snapshotsByPath[recordPath]
      : undefined
    if (!targetRecord || !frozenSnap || directoryPath === null || !isRecordWritable(targetRecord)) {
      return
    }
    setDeleteConfirm({
      recordPath: targetRecord.path,
      shortId: deriveRecordShortId(targetRecord),
      snapshot: frozenSnap,
      expectedDirectoryPath: directoryPath,
      expectedDirectoryGeneration: directoryGeneration
    })
  }

  const handleCopyPrimaryValue = (record: ParsedRecord) => {
    if (!schema) return
    const formView = buildRecordFormView(schema, record)
    for (const field of formView.templateFields) {
      if (field.status === 'public' && field.value !== undefined) {
        const display = formatDisplayFieldValue(field.kind, field.value, displayLanguage)
        if (display.trim().length > 0) {
          void writeClipboard(display)
          return
        }
      }
    }
  }

  const handleCommitTableLayout = async (
    target:
      | { readonly kind: 'all' }
      | { readonly kind: 'split'; readonly templateId: string }
      | { readonly kind: 'merged' },
    nextLayout: TableLayoutConfig
  ) => {
    if (target.kind === 'all') {
      setAllViewLayout(nextLayout)
      return
    }
    if (!activeCustomView || !views || !actions?.saveViews) return
    const nextViews = updateViewTableLayout(
      views,
      activeCustomView.id,
      target.kind === 'merged'
        ? { kind: 'merged' }
        : { kind: 'split', templateId: target.templateId },
      () => nextLayout
    )
    const res = await actions.saveViews(nextViews)
    if (!res.ok) {
      setPaneNotice({
        tone: 'danger',
        actionReason: res.reason,
        ...(res.detail ? { detail: res.detail } : {})
      })
    }
  }

  const handleCommitTableLayoutPatch = async (
    viewId: string,
    target: ViewLayoutTarget,
    patch: TableLayoutPatch
  ) => {
    if (!actions?.updateViewTableLayout) return
    const res = await actions.updateViewTableLayout(viewId, target, patch)
    if (!res.ok) {
      setPaneNotice({
        tone: 'danger',
        actionReason: res.reason,
        ...(res.detail ? { detail: res.detail } : {})
      })
    }
  }

  const appendTemplate = async (viewId: string, viewName: string, templateId: string) => {
    if (
      !actions?.appendViewTemplate ||
      store.getState().directoryGeneration !== directoryGeneration
    )
      return
    const result = await actions.appendViewTemplate(viewId, templateId)
    if (!mountedRef.current || store.getState().directoryGeneration !== directoryGeneration) return
    setPaneNotice(
      result.ok
        ? null
        : { tone: 'warn', key: 'templateBuilder.appendFailed', viewId, viewName, templateId }
    )
  }

  const defaultViewId = views?.defaultView ?? ALL_RECORDS_VIEW_ID

  const handleSetDefaultView = async (viewId: string) => {
    if (!views || !actions?.saveViews) return
    setActiveViewMenuOpen(false)
    const nextViews = setDefaultViewInConfig(views, viewId)
    if (nextViews === views) return
    const res = await actions.saveViews(
      nextViews,
      viewsRaw !== null ? { expectedViewsRaw: viewsRaw } : undefined
    )
    if (!mountedRef.current) return
    if (!res.ok) {
      setPaneNotice({
        tone: 'danger',
        actionReason: res.reason,
        ...(res.detail ? { detail: res.detail } : {})
      })
      return
    }
    if (viewId === ALL_RECORDS_VIEW_ID) {
      pushGoodToast(t('workbench.views.defaultViewCleared'))
    } else {
      const viewName = views.views.find((item) => item.id === viewId)?.name ?? ''
      pushGoodToast(t('workbench.views.defaultViewSet', { name: viewName }))
    }
  }

  const handleQuickReorderView = async (viewId: string, delta: -1 | 1) => {
    if (!views || !actions?.saveViews) return
    setActiveViewMenuOpen(false)
    const nextViews = reorderViewsInConfig(views, viewId, delta)
    const expectedOrderKey = nextViews.views.map((view) => view.id).join('\u001f')
    if (!reduceMotion && expectedOrderKey !== customViewsOrderKey) {
      const list = viewTabsListRef.current
      if (list) {
        const beforeTabs = new Map<string, number>()
        for (const content of list.querySelectorAll<HTMLElement>('[data-view-tab-content]')) {
          const id = content.dataset.viewTabContent
          if (id) {
            beforeTabs.set(id, getRelativeTabLeft(list, content))
          }
        }
        const indicator = list.querySelector<HTMLElement>('[data-slot="tabs-indicator"]')
        pendingTabReorderRef.current = {
          movedId: viewId,
          expectedOrderKey,
          beforeTabs,
          beforeIndicatorLeft: indicator ? getRelativeTabLeft(list, indicator) : null
        }
      }
    }
    const res = await actions.saveViews(
      nextViews,
      viewsRaw !== null ? { expectedViewsRaw: viewsRaw } : undefined
    )
    if (!mountedRef.current) return
    if (!res.ok) {
      if (pendingTabReorderRef.current?.expectedOrderKey === expectedOrderKey) {
        pendingTabReorderRef.current = null
      }
      setPaneNotice({
        tone: 'danger',
        actionReason: res.reason,
        ...(res.detail ? { detail: res.detail } : {})
      })
    }
  }

  const writeClipboard = async (text: string, isStillValid?: () => boolean): Promise<boolean> => {
    if (isStillValid && !isStillValid()) {
      return false
    }
    const doc = portalContainer?.ownerDocument ?? document
    const nav = doc.defaultView?.navigator ?? (typeof navigator !== 'undefined' ? navigator : null)
    if (!nav?.clipboard?.writeText) {
      if (!isStillValid || isStillValid()) {
        setPaneNotice({ tone: 'warn', key: 'workbench.records.clipboardUnavailable' })
      }
      return false
    }
    try {
      if (isStillValid && !isStillValid()) {
        return false
      }
      await nav.clipboard.writeText(text)
      if (!isStillValid || isStillValid()) {
        pushGoodToast(t('workbench.records.copied'))
      }
      return true
    } catch {
      if (!isStillValid || isStillValid()) {
        setPaneNotice({ tone: 'danger', key: 'workbench.records.copyFailed' })
      }
      return false
    }
  }

  const getValidRevealedEntry = (
    record: ParsedRecord,
    ctx: FieldCipherContext
  ): RevealedEntry | null => {
    if (status !== 'ready' || !deviceAuthorized || keyMismatchPaths.length > 0) return null
    if (settings?.requireSystemAuth && !viewVerified) return null
    if (activeRecord?.path !== record.path || activeRecord.recordId !== record.recordId) return null
    const liveKind = resolveLiveFieldKind(schema, record, ctx)
    if (liveKind === undefined) return null
    const key = makeRevealKey(record.path, ctx)
    if (!Object.hasOwn(revealedValues, key)) return null
    const entry = revealedValues[key]
    if (!entry) return null
    const currentCiphertext = getFieldCiphertext(record, ctx)
    if (
      !currentCiphertext ||
      entry.kind !== liveKind ||
      entry.recordPath !== record.path ||
      entry.recordId !== record.recordId ||
      entry.ciphertext !== currentCiphertext ||
      entry.directoryPath !== directoryPath ||
      entry.directoryGeneration !== directoryGeneration ||
      entry.protectionEpoch !== protectionEpoch ||
      entry.blurCounter !== blurCounter
    ) {
      return null
    }
    return entry
  }

  const makeRevealRequestValidator = (
    record: ParsedRecord,
    ctx: FieldCipherContext,
    ciphertext: string,
    expectedKind: FieldKind
  ) => {
    const capturedSeq = revealSeqRef.current
    const focus = captureAuthFocus(store, panelRef.current)
    const key = makeRevealKey(record.path, ctx)
    const request = fieldRequests.current.get(key)
    const snapshot = store.getState()
    const isTargetStillValid = () => {
      if (
        !mountedRef.current ||
        revealSeqRef.current !== capturedSeq ||
        fieldRequests.current.get(key) !== request
      )
        return false
      if (
        activeTargetRef.current.path !== record.path ||
        activeTargetRef.current.recordId !== record.recordId
      ) {
        return false
      }
      const curr = store.getState()
      if (
        curr.status !== 'ready' ||
        !curr.deviceAuthorized ||
        curr.keyMismatchPaths.length > 0 ||
        (snapshot.viewVerified && !curr.viewVerified) ||
        curr.directoryPath !== snapshot.directoryPath ||
        curr.directoryGeneration !== snapshot.directoryGeneration ||
        curr.protectionEpoch !== snapshot.protectionEpoch ||
        !focus.isCurrent()
      ) {
        return false
      }
      const currRec = Object.hasOwn(curr.recordsByPath, record.path)
        ? curr.recordsByPath[record.path]
        : undefined
      if (!currRec || currRec.recordId !== record.recordId) return false
      if (resolveLiveFieldKind(curr.schema, currRec, ctx) !== expectedKind) return false
      return getFieldCiphertext(currRec, ctx) === ciphertext
    }
    const isDeliveryAuthorized = () => {
      if (!isTargetStillValid()) return false
      const curr = store.getState()
      return !curr.settings?.requireSystemAuth || curr.viewVerified
    }
    return { isTargetStillValid, isDeliveryAuthorized, focus }
  }

  const handleToggleReveal = async (
    record: ParsedRecord,
    ctx: FieldCipherContext,
    kind: FieldKind | undefined
  ) => {
    const key = makeRevealKey(record.path, ctx)
    fieldRequests.current.set(key, (fieldRequests.current.get(key) ?? 0) + 1)
    if (getValidRevealedEntry(record, ctx) !== null) {
      setRevealedValues((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
      return
    }
    if (!actions || kind === undefined) return
    const ciphertext = getFieldCiphertext(record, ctx)
    if (!ciphertext) return
    const captured = store.getState()
    if (resolveLiveFieldKind(captured.schema, record, ctx) !== kind) return
    const validator = makeRevealRequestValidator(record, ctx, ciphertext, kind)
    const res = await actions.decryptField(
      record.path,
      ctx,
      validator.isTargetStillValid,
      validator.focus
    )
    if (!validator.isDeliveryAuthorized()) return
    if (!res.ok) {
      setPaneNotice({
        tone: 'danger',
        actionReason: res.reason,
        ...(res.detail ? { detail: res.detail } : {})
      })
      return
    }
    const curr = store.getState()
    const entry: RevealedEntry = {
      value: res.data,
      kind,
      recordPath: record.path,
      recordId: record.recordId,
      ciphertext,
      directoryPath: captured.directoryPath,
      directoryGeneration: curr.directoryGeneration,
      protectionEpoch: curr.protectionEpoch,
      blurCounter: curr.blurCounter
    }
    setRevealedValues((prev) => ({ ...prev, [key]: entry }))
  }

  const handleCopyTotp = async (
    record: ParsedRecord,
    ctx: FieldCipherContext
  ): Promise<boolean> => {
    const ciphertext = getFieldCiphertext(record, ctx)
    if (!ciphertext) return false
    if (resolveLiveFieldKind(store.getState().schema, record, ctx) !== 'totp') return false
    const validator = makeRevealRequestValidator(record, ctx, ciphertext, 'totp')
    const cached = getValidRevealedEntry(record, ctx)
    let seed: string | null = cached && typeof cached.value === 'string' ? cached.value : null

    if (seed === null) {
      if (!actions) return false
      const res = await actions.decryptField(
        record.path,
        ctx,
        validator.isTargetStillValid,
        validator.focus
      )
      if (!validator.isDeliveryAuthorized()) return false
      if (!res.ok) {
        setPaneNotice({
          tone: 'danger',
          actionReason: res.reason,
          ...(res.detail ? { detail: res.detail } : {})
        })
        return false
      }
      if (typeof res.data !== 'string') {
        setPaneNotice({ tone: 'danger', key: 'totp.invalidSeed' })
        return false
      }
      seed = res.data
    }

    if (!validator.isDeliveryAuthorized()) return false
    const totpRes = await generateTotpCode(seed, Date.now())
    if (!validator.isDeliveryAuthorized()) return false
    if (!totpRes.ok) {
      setPaneNotice({ tone: 'danger', key: 'totp.invalidSeed' })
      return false
    }
    return await writeClipboard(totpRes.code, validator.isDeliveryAuthorized)
  }

  const handleCopyEncrypted = async (
    record: ParsedRecord,
    ctx: FieldCipherContext,
    kind: FieldKind | undefined
  ): Promise<boolean> => {
    if (kind === undefined) return false
    if (kind === 'totp') {
      return handleCopyTotp(record, ctx)
    }
    const ciphertext = getFieldCiphertext(record, ctx)
    if (!ciphertext) return false
    if (resolveLiveFieldKind(store.getState().schema, record, ctx) !== kind) return false
    const validator = makeRevealRequestValidator(record, ctx, ciphertext, kind)
    const cached = getValidRevealedEntry(record, ctx)
    if (cached) {
      return writeClipboard(formatRawClipboardValue(cached.value), validator.isDeliveryAuthorized)
    }
    if (!actions) return false
    const res = await actions.decryptField(
      record.path,
      ctx,
      validator.isTargetStillValid,
      validator.focus
    )
    if (!validator.isDeliveryAuthorized()) return false
    if (!res.ok) {
      setPaneNotice({
        tone: 'danger',
        actionReason: res.reason,
        ...(res.detail ? { detail: res.detail } : {})
      })
      return false
    }
    return writeClipboard(formatRawClipboardValue(res.data), validator.isDeliveryAuthorized)
  }

  const renderExtraValue = (text: string) => (
    <>
      <span>{text}</span>
      <FieldCopyButton onCopy={() => writeClipboard(text)} />
    </>
  )

  const renderEncryptedField = (params: {
    readonly record: ParsedRecord
    readonly ctx: FieldCipherContext
    readonly label: string
    readonly kind: FieldKind | undefined
    readonly multiline: boolean
  }) => {
    const { record, ctx, label, kind, multiline } = params
    if (kind === undefined) {
      return (
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-cb-mono text-cb-ink">{t('workbench.records.encryptedMask')}</span>
          <span className="text-cb-caption-lg text-cb-warn">
            {t('workbench.records.missingFieldDefEncryptedHint')}
          </span>
        </span>
      )
    }
    const revealedEntry = getValidRevealedEntry(record, ctx)
    const isRevealed = revealedEntry !== null
    const ciphertext = getFieldCiphertext(record, ctx)
    const isMultilineRecovery =
      kind === 'password' &&
      (multiline ||
        (revealedEntry !== null &&
          typeof revealedEntry.value === 'string' &&
          revealedEntry.value.includes('\n')))

    return (
      <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-cb-control border border-solid border-cb-line/80 bg-cb-bg px-2.5 py-1.5">
        <div className="min-w-0 flex-1">
          {isRevealed ? (
            kind === 'totp' ? (
              <RevealedTotpPanel
                seed={typeof revealedEntry.value === 'string' ? revealedEntry.value : ''}
                onCopy={() => handleCopyTotp(record, ctx)}
              />
            ) : isMultilineRecovery ? (
              <RevealedRecoveryCodesPanel
                text={typeof revealedEntry.value === 'string' ? revealedEntry.value : ''}
                onCopy={(text) =>
                  ciphertext
                    ? writeClipboard(
                        text,
                        makeRevealRequestValidator(record, ctx, ciphertext, kind)
                          .isDeliveryAuthorized
                      )
                    : Promise.resolve(false)
                }
              />
            ) : (
              <span className="font-cb-mono text-cb-body break-all text-cb-ink">
                {formatDisplayFieldValue(kind, revealedEntry.value, displayLanguage)}
              </span>
            )
          ) : (
            <span className="font-cb-mono text-cb-body tracking-[0.06em] text-cb-label">
              {t('workbench.records.encryptedMask')}
            </span>
          )}
        </div>
        {actions ? (
          <div className="flex shrink-0 items-center gap-0.5">
            <Button
              animateIcon
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={keyMismatchPaths.length > 0}
              aria-pressed={isRevealed}
              aria-label={
                isRevealed
                  ? t('recordEditor.hideValueAria', { field: label })
                  : t('recordEditor.showValueAria', { field: label })
              }
              onClick={() => {
                void handleToggleReveal(record, ctx, kind)
              }}
            >
              {isRevealed ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            </Button>
            {!(isRevealed && kind === 'totp') ? (
              <FieldCopyButton
                disabled={keyMismatchPaths.length > 0}
                onCopy={() => handleCopyEncrypted(record, ctx, kind)}
              />
            ) : null}
          </div>
        ) : null}
      </div>
    )
  }

  const handleConfirmEncryptPending = async () => {
    if (!pendingEncryptConfirm || !actions || encryptingPending) return
    const target = pendingEncryptConfirm
    const focus = captureAuthFocus(store, panelRef.current)
    setEncryptingPending(true)
    try {
      const res = await actions.encryptPendingField(
        {
          recordPath: target.recordPath,
          fieldId: target.fieldId,
          snapshot: target.snapshot,
          expectedDirectoryPath: target.expectedDirectoryPath,
          expectedTemplateId: target.expectedTemplateId,
          expectedValue: target.expectedValue,
          expectedSchemaRaw: target.expectedSchemaRaw
        },
        () => {
          const curr = store.getState()
          return (
            mountedRef.current &&
            focus.isCurrent() &&
            curr.directoryPath === target.expectedDirectoryPath &&
            curr.directoryGeneration === target.expectedDirectoryGeneration
          )
        },
        focus
      )
      if (!mountedRef.current) return
      if (!res.ok) {
        setPaneNotice({
          tone: 'danger',
          actionReason: res.reason,
          ...(res.detail ? { detail: res.detail } : {})
        })
        setPendingEncryptConfirm(null)
        return
      }
      pushGoodToast(t('workbench.records.encryptedNotice', { field: target.fieldLabel }))
      setPendingEncryptConfirm(null)
    } finally {
      if (mountedRef.current) {
        setEncryptingPending(false)
      }
    }
  }

  const handleConfirmDeleteRecord = async () => {
    if (!deleteConfirm || !actions || deletingRecord) return
    const target = deleteConfirm
    const curr = store.getState()
    if (
      curr.directoryPath !== target.expectedDirectoryPath ||
      curr.directoryGeneration !== target.expectedDirectoryGeneration
    ) {
      setPaneNotice({ tone: 'danger', actionReason: 'stale' })
      setDeleteConfirm(null)
      return
    }
    setDeletingRecord(true)
    try {
      const res = await actions.deleteRecord(
        target.recordPath,
        target.snapshot,
        target.expectedDirectoryPath
      )
      if (!mountedRef.current) return
      if (!res.ok) {
        setPaneNotice({
          tone: 'danger',
          actionReason: res.reason,
          ...(res.detail ? { detail: res.detail } : {})
        })
        setDeleteConfirm(null)
        return
      }
      pushGoodToast(t('workbench.records.deletedNotice'))
      if (selectedRecordPath === target.recordPath) {
        setSelectedRecordPath(null)
        setDetailOpen(false)
      }
      setDeleteConfirm(null)
    } finally {
      if (mountedRef.current) {
        setDeletingRecord(false)
      }
    }
  }

  const openTemplateBuilder = (
    request: Pick<typeof templateDialog, 'mode' | 'templateId' | 'presetId'>
  ) => {
    setTemplateDialog({
      ...request,
      open: true,
      targetView:
        activeCustomView && actions?.appendViewTemplate
          ? { id: activeCustomView.id, name: activeCustomView.name }
          : undefined
    })
  }

  const openCreateRecordDialog = () => {
    const viewEnabledTemplate = viewTemplateIds.find(
      (id) => schema && Object.hasOwn(schema.templates, id) && schema.templates[id]?.enabled
    )
    const preferred = viewEnabledTemplate ?? enabledTemplateEntries[0]?.[0]
    if (!preferred) {
      openTemplateBuilder({ mode: 'create' })
      return
    }
    setRecordDialog({ open: true, mode: 'create', templateId: preferred })
  }

  const activeTemplateFields = activeFormView?.templateFields ?? []
  const populatedDetailFields = activeTemplateFields.filter(
    (field) => field.status !== 'empty' && !(field.status === 'public' && field.value === undefined)
  )
  const emptyDetailFields = activeTemplateFields.filter(
    (field) => field.status === 'empty' || (field.status === 'public' && field.value === undefined)
  )

  const renderDetailActions = (record: ParsedRecord) => {
    if (!actions) return null
    const writable = isRecordWritable(record)
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          animateIcon
          type="button"
          variant="outline"
          size="sm"
          disabled={!writable}
          onClick={() => openEditRecordByPath(record.path)}
        >
          <Pencil data-icon="inline-start" aria-hidden="true" />
          {t('actions.edit')}
        </Button>
        <Button
          animateIcon
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            void actions.openRecordNote(record.path)
          }}
        >
          <FileText data-icon="inline-start" aria-hidden="true" />
          {t('actions.openNote')}
        </Button>
        <Button
          animateIcon
          type="button"
          variant="ghost"
          size="sm"
          className="text-cb-danger hover:bg-cb-danger-bg hover:text-cb-danger"
          disabled={!writable}
          onClick={() => openDeleteRecordByPath(record.path)}
        >
          <Trash2 data-icon="inline-start" aria-hidden="true" />
          {t('actions.delete')}
        </Button>
      </div>
    )
  }

  const renderDetailFieldsBody = () => {
    if (!activeItem || !schema) return null
    return (
      <div className="flex flex-col gap-4">
        {!isRecordWritable(activeItem.record) ? (
          <p className="rounded-cb-control border border-solid border-cb-warn/30 bg-cb-warn-bg px-3 py-2 text-cb-body-sm text-cb-warn">
            {t('workbench.records.readOnlyNotice')}
          </p>
        ) : null}

        {activeItem.record.issues.length > 0 ? (
          <div
            role="alert"
            className="flex flex-col gap-1 rounded-cb-control border border-solid border-cb-danger/30 bg-cb-danger-bg px-3 py-2.5 text-cb-body-sm text-cb-danger"
          >
            <span className="font-cb-heading">{t('workbench.records.issuesTitle')}</span>
            {activeItem.record.issues.map((issue) => (
              <span key={`${issue.kind}:${issue.fieldId ?? ''}:${issue.message}`}>
                {issue.message}
              </span>
            ))}
          </div>
        ) : null}

        {populatedDetailFields.length > 0 ? (
          <dl key={activeItem.record.path} className="flex flex-col divide-y divide-cb-line/70">
            {populatedDetailFields.map((field) => {
              const displayText =
                field.status === 'public' && field.value !== undefined
                  ? formatDisplayFieldValue(field.kind, field.value, displayLanguage)
                  : null

              return (
                <div
                  key={field.fieldId}
                  className="flex flex-col gap-1.5 py-2.5 first:pt-0 last:pb-0"
                >
                  <dt className="flex flex-col gap-0.5">
                    <span className="text-cb-caption-lg font-cb-body text-cb-label">
                      {field.label}
                    </span>
                    {field.description ? (
                      <span className="text-cb-caption-sm text-cb-faint">{field.description}</span>
                    ) : null}
                  </dt>
                  <dd className="flex w-full flex-wrap items-center justify-between gap-2 text-left text-cb-body-lg text-cb-ink">
                    {field.status === 'conflict' ? (
                      <Badge variant="destructive">{t('workbench.records.conflictBadge')}</Badge>
                    ) : field.status === 'pending-encryption' ? (
                      <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-cb-control border border-solid border-cb-warn/30 bg-cb-warn-bg/50 px-2.5 py-1.5">
                        <span className="font-cb-mono text-cb-label">
                          {t('workbench.records.encryptedMask')}
                        </span>
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                disabled={
                                  !isRecordWritable(activeItem.record) ||
                                  keyMismatchPaths.length > 0
                                }
                                className="border-cb-warn/20 bg-cb-warn-bg text-cb-warn shadow-none hover:bg-[color-mix(in_srgb,var(--cb-warn)_14%,var(--cb-warn-bg))] hover:text-cb-warn"
                                onClick={() => {
                                  const frozenSnap = Object.hasOwn(
                                    snapshotsByPath,
                                    activeItem.record.path
                                  )
                                    ? snapshotsByPath[activeItem.record.path]
                                    : undefined
                                  if (
                                    !frozenSnap ||
                                    directoryPath === null ||
                                    schemaRaw === null ||
                                    field.value === undefined
                                  ) {
                                    return
                                  }
                                  setPendingEncryptConfirm({
                                    recordPath: activeItem.record.path,
                                    recordId: activeItem.shortId,
                                    fieldId: field.fieldId,
                                    fieldLabel: field.label,
                                    snapshot: frozenSnap,
                                    expectedDirectoryPath: directoryPath,
                                    expectedDirectoryGeneration: directoryGeneration,
                                    expectedTemplateId: activeItem.record.templateId,
                                    expectedValue: field.value,
                                    expectedSchemaRaw: schemaRaw
                                  })
                                }}
                              />
                            }
                          >
                            {t('workbench.records.pendingEncryptionBadge')}
                          </TooltipTrigger>
                          <TooltipContent container={portalContainer ?? null}>
                            {t('workbench.records.pendingEncryptionTooltip')}
                          </TooltipContent>
                        </Tooltip>
                      </div>
                    ) : field.status === 'encrypted' ? (
                      renderEncryptedField({
                        record: activeItem.record,
                        ctx: {
                          recordId: activeItem.record.recordId,
                          scope: 'field',
                          targetId: field.fieldId
                        },
                        label: field.label,
                        kind: field.kind,
                        multiline: field.multiline
                      })
                    ) : field.status === 'public' && displayText !== null ? (
                      <>
                        <div className="min-w-0 flex-1">
                          {field.kind === 'choice' && isStringList(field.value) ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {field.value.map((itemVal) => {
                                const matched = findMatchingOption(schema, field.listId, itemVal)
                                return (
                                  <Badge
                                    key={itemVal}
                                    variant="soft"
                                    className={
                                      matched?.color
                                        ? OPTION_COLOR_BADGE_CLASSES[matched.color]
                                        : undefined
                                    }
                                  >
                                    {matched?.icon ? (
                                      <OptionIconView
                                        icon={matched.icon}
                                        iconAssetsById={iconAssetsById}
                                        fallbackText={itemVal}
                                        className="mr-1 size-3.5"
                                      />
                                    ) : null}
                                    {itemVal}
                                  </Badge>
                                )
                              })}
                            </div>
                          ) : field.kind === 'platform' ? (
                            <span className="inline-flex items-center gap-1.5">
                              <OptionIconView
                                icon={findMatchingOption(schema, field.listId, displayText)?.icon}
                                iconAssetsById={iconAssetsById}
                                fallbackText={displayText}
                              />
                              <span className="font-cb-body">{displayText}</span>
                            </span>
                          ) : (
                            <span
                              className={cn(
                                field.kind === 'number' && 'font-cb-mono tabular-nums',
                                field.multiline && 'whitespace-pre-wrap'
                              )}
                            >
                              {displayText}
                            </span>
                          )}
                        </div>
                        <FieldCopyButton onCopy={() => writeClipboard(displayText)} />
                      </>
                    ) : (
                      <span className="text-cb-faint">{t('workbench.records.valueEmpty')}</span>
                    )}
                  </dd>
                </div>
              )
            })}
          </dl>
        ) : null}

        {emptyDetailFields.length > 0 ? (
          <EmptyDetailFieldsCollapsible
            key={`empty:${activeItem.record.path}`}
            defaultOpen={populatedDetailFields.length === 0}
            toggleLabel={t('workbench.records.emptyFieldsToggle', {
              count: emptyDetailFields.length
            })}
            emptyValueLabel={t('workbench.records.valueEmpty')}
            fields={emptyDetailFields}
          />
        ) : null}

        {/* Extra fields: removed historical fields + local fields */}
        <section className="flex flex-col gap-2.5 border-t border-solid border-cb-line pt-3.5">
          <h3 className="text-cb-body-sm font-cb-heading text-cb-ink">
            {t('workbench.records.extraFieldsTitle')}
          </h3>
          {(activeFormView?.removedFields.length ?? 0) === 0 &&
          (activeFormView?.localFields.length ?? 0) === 0 ? (
            <p className="text-cb-body-sm text-cb-label">{t('workbench.records.noExtraFields')}</p>
          ) : (
            <dl key={`extra:${activeItem.record.path}`} className="flex flex-col gap-2.5">
              {(activeFormView?.removedFields ?? []).map((removed) => {
                const label = removed.name ?? removed.fieldId
                return (
                  <div
                    key={`rm-${removed.fieldId}`}
                    className="flex flex-col gap-1 border-b border-solid border-cb-line/60 pb-2 text-cb-body last:border-b-0 last:pb-0"
                  >
                    <dt className="flex items-center gap-1.5 text-cb-caption-lg text-cb-label">
                      <span>{label}</span>
                      <Badge variant="neutral" className="h-cb-badge-sm px-1.5 text-cb-badge-sm">
                        {t('workbench.records.removedFieldBadge')}
                      </Badge>
                    </dt>
                    <dd className="flex w-full items-center justify-between gap-2 text-cb-ink">
                      {removed.status === 'conflict' ? (
                        <Badge variant="destructive">{t('workbench.records.conflictBadge')}</Badge>
                      ) : removed.status === 'encrypted' ? (
                        renderEncryptedField({
                          record: activeItem.record,
                          ctx: {
                            recordId: activeItem.record.recordId,
                            scope: 'field',
                            targetId: removed.fieldId
                          },
                          label,
                          kind: removed.kind,
                          multiline: false
                        })
                      ) : removed.value !== undefined ? (
                        renderExtraValue(
                          formatDisplayFieldValue(
                            removed.kind ?? 'text',
                            removed.value,
                            displayLanguage
                          )
                        )
                      ) : (
                        <span className="text-cb-faint">{t('workbench.records.valueEmpty')}</span>
                      )}
                    </dd>
                  </div>
                )
              })}

              {(activeFormView?.localFields ?? []).map((local) => (
                <div
                  key={`loc-${local.id}`}
                  className="flex flex-col gap-1 border-b border-solid border-cb-line/60 pb-2 text-cb-body last:border-b-0 last:pb-0"
                >
                  <dt className="flex items-center gap-1.5 text-cb-caption-lg text-cb-label">
                    <span>{local.name}</span>
                    <Badge variant="neutral" className="h-cb-badge-sm px-1.5 text-cb-badge-sm">
                      {t('workbench.records.localFieldBadge')}
                    </Badge>
                  </dt>
                  <dd className="flex w-full items-center justify-between gap-2 text-cb-ink">
                    {local.encrypted !== undefined ? (
                      renderEncryptedField({
                        record: activeItem.record,
                        ctx: {
                          recordId: activeItem.record.recordId,
                          scope: 'local',
                          targetId: local.id
                        },
                        label: local.name,
                        kind: local.kind,
                        multiline: false
                      })
                    ) : local.value !== undefined ? (
                      renderExtraValue(
                        formatDisplayFieldValue(local.kind, local.value, displayLanguage)
                      )
                    ) : (
                      <span className="text-cb-faint">{t('workbench.records.valueEmpty')}</span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      </div>
    )
  }

  const isConfigPage = managing && status === 'ready' && schema !== null && actions !== undefined
  const canManageViews = Boolean(actions?.saveViews && views && viewsCorruptDetail === null)
  const activeCustomViewIndex = activeCustomView
    ? customViews.findIndex((view) => view.id === activeCustomView.id)
    : -1
  const activeViewDescription = activeCustomView?.description?.trim() ?? ''
  const isDetailDrawerOpen =
    status === 'ready' && schema !== null && !isConfigPage && detailOpen && activeItem !== null

  const openConfigPage = () => {
    revealSeqRef.current += 1
    fieldRequests.current.clear()
    setRevealedValues({})
    setDetailOpen(false)
    setHasSwitchedRoute(true)
    setManaging(true)
  }

  const requestCloseConfig = () => {
    if (configCloseRequestRef.current) {
      configCloseRequestRef.current()
    } else {
      setHasSwitchedRoute(true)
      setManaging(false)
      queueMicrotask(() => manageRef.current?.focus({ preventScroll: true }))
    }
  }

  useLayoutEffect(() => {
    if (isConfigPage) {
      configBackRef.current?.focus({ preventScroll: true })
    }
  }, [isConfigPage])

  return (
    <ToastProvider toastManager={toastManager} timeout={2600}>
      <div
        ref={panelRef}
        className="relative flex h-full min-w-0 flex-col overflow-hidden bg-cb-canvas text-cb-text"
      >
        {/* Layer 1: Persistent top Logo & route bar */}
        <header className="z-10 shrink-0 border-b border-solid border-cb-line/80 bg-cb-canvas">
          <div className="mx-auto flex w-full max-w-cb-content flex-wrap items-center justify-between gap-4 px-cb-pad py-3.5 cb-compact:py-2.5">
            <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
              <h1 className="min-w-0 text-[22px] leading-none font-bold tracking-wide text-cb-ink sm:text-[24px]">
                {isConfigPage ? (
                  <button
                    type="button"
                    onClick={requestCloseConfig}
                    className="inline-flex max-w-full items-center gap-3 rounded-lg py-0.5 text-cb-ink transition-opacity hover:opacity-80"
                  >
                    <img
                      src={cabinetLogoUrl}
                      alt=""
                      aria-hidden="true"
                      draggable={false}
                      className="size-9 shrink-0 select-none"
                    />
                    <span className="truncate">{t('brand.name')}</span>
                  </button>
                ) : (
                  <span className="inline-flex max-w-full items-center gap-3 py-0.5">
                    <img
                      src={cabinetLogoUrl}
                      alt=""
                      aria-hidden="true"
                      draggable={false}
                      className="size-9 shrink-0 select-none"
                    />
                    <span className="truncate">{t('brand.name')}</span>
                  </span>
                )}
              </h1>

              <span
                aria-hidden="true"
                className="shrink-0 text-[18px] leading-none font-light text-cb-outline select-none"
              >
                /
              </span>

              <nav aria-label={t('workbench.navAriaLabel')} className="flex min-w-0 items-center">
                <ReducedMotionConfig>
                  <TopRouteLabel
                    routeKey={isConfigPage ? 'config' : 'workbench'}
                    label={isConfigPage ? t('configManager.title') : t('workbench.title')}
                    animateOnMount={hasSwitchedRoute}
                  />
                </ReducedMotionConfig>
              </nav>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {isConfigPage ? (
                <Fade transition={motionTokens.transition.swap} className="inline-flex">
                  <Button
                    ref={configBackRef}
                    animateIcon
                    type="button"
                    variant="outline"
                    size="lg"
                    className="rounded-cb-toolbar px-3 text-cb-body"
                    onClick={requestCloseConfig}
                  >
                    <ArrowLeft data-icon="inline-start" className="size-3.5" aria-hidden="true" />
                    {t('configManager.back')}
                  </Button>
                </Fade>
              ) : null}

              {status === 'ready' && viewVerified ? (
                <Button
                  animateIcon
                  type="button"
                  variant="outline"
                  size="lg"
                  className="rounded-cb-toolbar border-cb-good/20 bg-cb-good-bg px-3 text-cb-body-sm text-cb-good shadow-none hover:bg-[color-mix(in_srgb,var(--cb-good)_14%,var(--cb-good-bg))] hover:text-cb-good"
                  aria-label={t('workbench.lockSessionAriaLabel')}
                  onClick={onLockSession}
                >
                  <Lock className="size-3.5" aria-hidden="true" />
                  {t('workbench.badges.verifiedLock')}
                </Button>
              ) : status === 'ready' && !deviceAuthorized ? (
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  className="rounded-cb-toolbar border-cb-warn/20 bg-cb-warn-bg px-3 text-cb-body-sm text-cb-warn shadow-none hover:bg-[color-mix(in_srgb,var(--cb-warn)_14%,var(--cb-warn-bg))] hover:text-cb-warn"
                  onClick={onOpenSettings}
                >
                  <ShieldAlert className="size-3.5" aria-hidden="true" />
                  {t('workbench.badges.unauthorized')}
                </Button>
              ) : null}

              <Menu open={moreMenuOpen} onOpenChange={setMoreMenuOpen}>
                <Tooltip disabled={moreMenuOpen}>
                  <TooltipTrigger
                    render={
                      <MenuTrigger
                        render={
                          <Button
                            ref={manageRef}
                            animateIcon
                            type="button"
                            variant="outline"
                            size="icon-lg"
                            aria-label={t('actions.moreActions')}
                            className="rounded-cb-toolbar text-cb-label"
                          />
                        }
                      />
                    }
                  >
                    <Ellipsis animation="pulse" className="size-4" aria-hidden="true" />
                  </TooltipTrigger>
                  <TooltipContent container={portalContainer ?? null}>
                    {t('actions.moreActions')}
                  </TooltipContent>
                </Tooltip>
                <MenuContent align="end" container={portalContainer ?? null}>
                  {status === 'ready' && actions ? (
                    isConfigPage ? (
                      <MenuItem onClick={requestCloseConfig}>
                        <ArrowLeft aria-hidden="true" />
                        {t('configManager.back')}
                      </MenuItem>
                    ) : (
                      <MenuItem onClick={openConfigPage}>
                        <SlidersHorizontal aria-hidden="true" />
                        {t('actions.configManager')}
                      </MenuItem>
                    )
                  ) : null}
                  <MenuItem onClick={onOpenSettings}>
                    <Settings aria-hidden="true" />
                    {t('actions.settings')}
                  </MenuItem>
                </MenuContent>
              </Menu>
            </div>
          </div>
        </header>

        {/* Top-level Page Stage */}
        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <main
            hidden={isConfigPage}
            aria-label={t('workbench.title')}
            className="cb-records cb-scroll cb-scroll-stable flex h-full w-full flex-col overflow-x-clip overflow-y-auto bg-cb-canvas"
          >
            <ReducedMotionConfig>
              <WorkbenchPageMotion active={!isConfigPage}>
                <section
                  className="flex min-h-0 min-w-0 flex-1 flex-col gap-5"
                  aria-label={t('workbench.ariaLabel')}
                >
                  {status === 'ready' && schema ? (
                    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-5">
                      {/* Critical & actionable banners */}
                      {keyMismatchPaths.length > 0 ? (
                        <div
                          role="alert"
                          className="flex shrink-0 flex-wrap items-start justify-between gap-3 rounded-xl border border-solid border-cb-danger/30 bg-cb-danger-bg px-4 py-3 text-cb-body-sm text-cb-danger"
                        >
                          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="font-cb-heading">
                              {t('workbench.records.keyMismatchTitle')}
                            </span>
                            <span>{t('workbench.records.keyMismatchDescription')}</span>
                            <span className="font-cb-mono text-cb-caption break-all">
                              {keyMismatchPaths.join(', ')}
                            </span>
                          </div>
                          {actions?.recheckDirectory ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() => {
                                void actions.recheckDirectory?.()
                              }}
                            >
                              {t('workbench.records.recheckDirectory')}
                            </Button>
                          ) : null}
                        </div>
                      ) : null}

                      {viewsCorruptDetail !== null ? (
                        <div
                          role="alert"
                          className="flex shrink-0 flex-wrap items-start justify-between gap-3 rounded-xl border border-solid border-cb-warn/30 bg-cb-warn-bg px-4 py-3 text-cb-body-sm text-cb-warn"
                        >
                          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="font-cb-heading">
                              {t('workbench.records.viewsCorruptTitle')}
                            </span>
                            <span>{t('workbench.records.viewsCorruptDescription')}</span>
                            <span className="font-cb-mono text-cb-caption break-all">
                              {viewsCorruptDetail}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {actions?.openConfigFile ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                onClick={() => {
                                  void actions.openConfigFile?.('_config/views.json')
                                }}
                              >
                                {t('workbench.records.openViewsConfig')}
                              </Button>
                            ) : null}
                            {actions?.recheckDirectory ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                onClick={() => {
                                  void actions.recheckDirectory?.()
                                }}
                              >
                                {t('workbench.records.recheckDirectory')}
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      ) : null}

                      {unreadableRecordPaths.length > 0 ? (
                        <div
                          role="alert"
                          className="flex shrink-0 flex-wrap items-start justify-between gap-3 rounded-xl border border-solid border-cb-warn/30 bg-cb-warn-bg px-4 py-3 text-cb-body-sm text-cb-warn"
                        >
                          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="font-cb-heading">
                              {t('workbench.records.unreadableRecordsTitle')}
                            </span>
                            <span className="font-cb-mono text-cb-caption break-all">
                              {unreadableRecordPaths.join(', ')}
                            </span>
                          </div>
                          {actions?.recheckDirectory ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() => {
                                void actions.recheckDirectory?.()
                              }}
                            >
                              {t('workbench.records.recheckDirectory')}
                            </Button>
                          ) : null}
                        </div>
                      ) : null}

                      {syncError !== null ? (
                        <div
                          role="alert"
                          className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-solid border-cb-danger/30 bg-cb-danger-bg px-4 py-3 text-cb-body-sm text-cb-danger"
                        >
                          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="font-cb-heading">
                              {t('workbench.records.syncErrorTitle')}
                            </span>
                            <span className="break-all">{syncError}</span>
                          </div>
                          {actions?.recheckDirectory ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() => {
                                void actions.recheckDirectory?.()
                              }}
                            >
                              {t('workbench.records.recheckDirectory')}
                            </Button>
                          ) : null}
                        </div>
                      ) : null}

                      {paneNotice ? (
                        <output
                          className={cn(
                            'flex shrink-0 items-center justify-between gap-3 rounded-xl border border-solid px-4 py-2.5 text-cb-body-sm',
                            paneNotice.tone === 'warn'
                              ? 'border-cb-warn/30 bg-cb-warn-bg text-cb-warn'
                              : 'border-cb-danger/30 bg-cb-danger-bg text-cb-danger'
                          )}
                        >
                          <span>
                            {'actionReason' in paneNotice
                              ? formatWorkbenchActionError(
                                  t,
                                  paneNotice.actionReason,
                                  paneNotice.detail
                                )
                              : paneNotice.key === 'templateBuilder.appendFailed'
                                ? t(paneNotice.key, { name: paneNotice.viewName })
                                : t(paneNotice.key)}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {'key' in paneNotice &&
                            paneNotice.key === 'templateBuilder.appendFailed' ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                onClick={() =>
                                  void appendTemplate(
                                    paneNotice.viewId,
                                    paneNotice.viewName,
                                    paneNotice.templateId
                                  )
                                }
                              >
                                {t('templateBuilder.retryAppend')}
                              </Button>
                            ) : null}
                            {partialViewsRetryNeeded &&
                            'key' in paneNotice &&
                            paneNotice.key === 'configManager.templates.partialSaveNotice' &&
                            actions?.applyStarterViewsOnly ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                onClick={() => {
                                  void actions.applyStarterViewsOnly?.().then((res) => {
                                    if (res.ok) {
                                      setPartialViewsRetryNeeded(false)
                                      pushGoodToast(t('configManager.templates.starterViewsLoaded'))
                                    } else {
                                      setPaneNotice({
                                        tone: 'danger',
                                        actionReason: res.reason,
                                        ...(res.detail ? { detail: res.detail } : {})
                                      })
                                    }
                                    return undefined
                                  })
                                }}
                              >
                                {t('configManager.templates.retryStarterViews')}
                              </Button>
                            ) : null}
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label={t('actions.close')}
                              onClick={() => setPaneNotice(null)}
                            >
                              <X aria-hidden="true" />
                            </Button>
                          </div>
                        </output>
                      ) : null}

                      {filterPrunedNotice ? (
                        <output className="flex shrink-0 items-center justify-between gap-3 rounded-xl border border-solid border-cb-warn/30 bg-cb-warn-bg px-4 py-2.5 text-cb-body-sm text-cb-warn">
                          <span>{t('workbench.views.filterPrunedNotice')}</span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={t('actions.close')}
                            onClick={() => setFilterPrunedNotice(false)}
                          >
                            <X aria-hidden="true" />
                          </Button>
                        </output>
                      ) : null}

                      {savedHiddenNotice ? (
                        <output className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-solid border-cb-accent/25 bg-cb-soft px-4 py-2.5 text-cb-body-sm text-cb-accent">
                          <span>
                            {t('workbench.views.savedHiddenNotice', {
                              id: savedHiddenNotice.shortId
                            })}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              onClick={() => {
                                const targetRecord = recordsByPath[savedHiddenNotice.recordPath]
                                setSearchQuery('')
                                setViewFilters(EMPTY_TABLE_FILTER_STATE)
                                if (
                                  targetRecord &&
                                  !viewTemplateIdSet.has(targetRecord.templateId)
                                ) {
                                  setActiveViewId(ALL_RECORDS_VIEW_ID)
                                  setLayoutMode('split')
                                }
                                setSelectedRecordPath(savedHiddenNotice.recordPath)
                                setDetailOpen(true)
                                setSavedHiddenNotice(null)
                              }}
                            >
                              {t('actions.viewRecord')}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label={t('actions.close')}
                              onClick={() => setSavedHiddenNotice(null)}
                            >
                              <X aria-hidden="true" />
                            </Button>
                          </div>
                        </output>
                      ) : null}

                      {/* Layer 2: Primary View Switcher Bar */}
                      <div className="flex min-w-0 items-center gap-2 cb-compact:gap-1.5">
                        <Tabs
                          className="max-w-full min-w-0"
                          value={effectiveViewId}
                          onValueChange={(value) => {
                            if (typeof value === 'string') handleSelectView(value)
                          }}
                        >
                          <TabsList
                            ref={viewTabsListRef}
                            variant="line"
                            aria-label={t('workbench.views.allRecords')}
                          >
                            <TabsTrigger value={ALL_RECORDS_VIEW_ID}>
                              {t('workbench.views.allRecords')}
                            </TabsTrigger>
                            {customViews.map((view) => {
                              const isActive = view.id === effectiveViewId
                              const isDefault = view.id === defaultViewId
                              const viewDescription = view.description?.trim() ?? ''
                              if (!canManageViews) {
                                const readonlyTrigger = (
                                  <TabsTrigger
                                    key={view.id}
                                    value={view.id}
                                    data-default-view={isDefault ? '' : undefined}
                                  >
                                    {isDefault ? (
                                      <DefaultViewStar
                                        className="size-3 shrink-0 fill-current text-cb-star"
                                        aria-hidden="true"
                                      />
                                    ) : null}
                                    <span>{view.name}</span>
                                  </TabsTrigger>
                                )
                                return viewDescription ? (
                                  <Tooltip key={view.id} disabled={isActive}>
                                    <TooltipTrigger render={readonlyTrigger} />
                                    <TooltipContent
                                      side="bottom"
                                      sideOffset={8}
                                      container={portalContainer ?? null}
                                      className="max-w-[260px]"
                                    >
                                      <p className="line-clamp-4 wrap-break-word whitespace-pre-line">
                                        {viewDescription}
                                      </p>
                                    </TooltipContent>
                                  </Tooltip>
                                ) : (
                                  readonlyTrigger
                                )
                              }
                              const tabTrigger = (
                                <TabsTrigger
                                  key={view.id}
                                  value={view.id}
                                  data-default-view={isDefault ? '' : undefined}
                                  aria-haspopup={isActive ? 'menu' : undefined}
                                  aria-expanded={isActive ? activeViewMenuOpen : undefined}
                                  onPointerDown={() => {
                                    activeTabPressRef.current = {
                                      viewId: view.id,
                                      wasActive: isActive
                                    }
                                  }}
                                  onClick={
                                    isActive
                                      ? (evt) => {
                                          const press = activeTabPressRef.current
                                          activeTabPressRef.current = null
                                          if (
                                            press &&
                                            press.viewId === view.id &&
                                            !press.wasActive
                                          ) {
                                            return
                                          }
                                          setActiveViewAnchor(evt.currentTarget)
                                          setActiveViewMenuOpen((prev) => !prev)
                                        }
                                      : () => {
                                          activeTabPressRef.current = null
                                        }
                                  }
                                >
                                  <span
                                    data-view-tab-content={view.id}
                                    className="inline-flex items-center gap-1"
                                  >
                                    {isDefault ? (
                                      <DefaultViewStar
                                        className="size-3 shrink-0 fill-current text-cb-star"
                                        aria-hidden="true"
                                      />
                                    ) : null}
                                    <span>{view.name}</span>
                                    {isActive ? (
                                      <motion.span
                                        aria-hidden="true"
                                        initial={reduceMotion ? false : { opacity: 0, scale: 0.8 }}
                                        animate={{
                                          opacity: 1,
                                          scale: 1,
                                          rotate: activeViewMenuOpen ? 180 : 0
                                        }}
                                        transition={
                                          reduceMotion
                                            ? motionTokens.transition.instant
                                            : motionTokens.transition.overlay
                                        }
                                        className={cn(
                                          'inline-flex shrink-0 items-center justify-center transition-colors duration-300',
                                          activeViewMenuOpen ? 'text-cb-ink' : 'text-cb-faint'
                                        )}
                                      >
                                        <ChevronDown className="size-3.5" aria-hidden="true" />
                                      </motion.span>
                                    ) : null}
                                  </span>
                                </TabsTrigger>
                              )
                              return viewDescription ? (
                                <Tooltip key={view.id} disabled={isActive}>
                                  <TooltipTrigger render={tabTrigger} />
                                  <TooltipContent
                                    side="bottom"
                                    sideOffset={8}
                                    container={portalContainer ?? null}
                                    className="max-w-[260px]"
                                  >
                                    <p className="line-clamp-4 wrap-break-word whitespace-pre-line">
                                      {viewDescription}
                                    </p>
                                  </TooltipContent>
                                </Tooltip>
                              ) : (
                                tabTrigger
                              )
                            })}
                          </TabsList>
                        </Tabs>

                        {canManageViews && activeCustomView ? (
                          <Menu
                            open={activeViewMenuOpen}
                            onOpenChange={(nextOpen, details) => {
                              if (!nextOpen && activeViewAnchor !== null) {
                                if (
                                  details.reason === 'outside-press' &&
                                  details.event.target instanceof Node &&
                                  activeViewAnchor.contains(details.event.target)
                                ) {
                                  details.cancel()
                                  return
                                }
                                if (
                                  details.reason === 'focus-out' &&
                                  'relatedTarget' in details.event &&
                                  details.event.relatedTarget instanceof Node &&
                                  activeViewAnchor.contains(details.event.relatedTarget)
                                ) {
                                  details.cancel()
                                  return
                                }
                              }
                              setActiveViewMenuOpen(nextOpen)
                            }}
                          >
                            <MenuContent
                              anchor={activeViewAnchor}
                              align="start"
                              sideOffset={6}
                              container={portalContainer ?? null}
                              className={cn(activeViewDescription && 'max-w-[260px]')}
                            >
                              {activeViewDescription ? (
                                <ViewDescriptionCollapsible
                                  key={activeViewDescription}
                                  description={activeViewDescription}
                                  expandLabel={t('workbench.views.expandDescription')}
                                  collapseLabel={t('workbench.views.collapseDescription')}
                                />
                              ) : null}
                              <MenuItem
                                onClick={() => {
                                  setActiveViewMenuOpen(false)
                                  setViewDialog({
                                    open: true,
                                    mode: 'edit',
                                    viewId: activeCustomView.id
                                  })
                                }}
                              >
                                <Pencil aria-hidden="true" />
                                {t('actions.editView')}
                              </MenuItem>
                              {actions ? (
                                <MenuItem
                                  onClick={() => {
                                    setActiveViewMenuOpen(false)
                                    openTemplateBuilder({ mode: 'create' })
                                  }}
                                >
                                  <Plus aria-hidden="true" />
                                  {t('actions.newTemplateInView')}
                                </MenuItem>
                              ) : null}
                              <MenuItem
                                onClick={() => {
                                  setActiveViewMenuOpen(false)
                                  const activeIsDefault = activeCustomView.id === defaultViewId
                                  void handleSetDefaultView(
                                    activeIsDefault ? ALL_RECORDS_VIEW_ID : activeCustomView.id
                                  )
                                }}
                              >
                                <Star
                                  className={
                                    activeCustomView.id === defaultViewId
                                      ? 'fill-current text-cb-star'
                                      : undefined
                                  }
                                  aria-hidden="true"
                                />
                                {activeCustomView.id === defaultViewId
                                  ? t('viewEditor.unsetDefaultViewLabel')
                                  : t('viewEditor.defaultViewLabel')}
                              </MenuItem>
                              {customViews.length > 1 ? (
                                <>
                                  <MenuItem
                                    disabled={activeCustomViewIndex <= 0}
                                    onClick={() => {
                                      setActiveViewMenuOpen(false)
                                      void handleQuickReorderView(activeCustomView.id, -1)
                                    }}
                                  >
                                    <ArrowLeft aria-hidden="true" />
                                    {t('viewEditor.moveLeft')}
                                  </MenuItem>
                                  <MenuItem
                                    disabled={
                                      activeCustomViewIndex === -1 ||
                                      activeCustomViewIndex >= customViews.length - 1
                                    }
                                    onClick={() => {
                                      setActiveViewMenuOpen(false)
                                      void handleQuickReorderView(activeCustomView.id, 1)
                                    }}
                                  >
                                    <ArrowRight aria-hidden="true" />
                                    {t('viewEditor.moveRight')}
                                  </MenuItem>
                                </>
                              ) : null}
                            </MenuContent>
                          </Menu>
                        ) : null}

                        {canManageViews ? (
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="shrink-0 rounded-cb-tab text-cb-label hover:text-cb-ink"
                                  aria-label={t('actions.newView')}
                                  onClick={() => setViewDialog({ open: true, mode: 'create' })}
                                />
                              }
                            >
                              <Plus className="size-4" aria-hidden="true" />
                            </TooltipTrigger>
                            <TooltipContent container={portalContainer ?? null}>
                              {t('actions.newView')}
                            </TooltipContent>
                          </Tooltip>
                        ) : null}
                      </div>

                      {/* Main Content: Directional Slide Transition for Active View Workspace */}
                      <div ref={viewStageRef} className="relative flex min-w-0 flex-col">
                        <motion.div
                          ref={viewContentRef}
                          key={effectiveViewId}
                          initial={
                            viewSlide.active
                              ? reduceMotion
                                ? { opacity: 0, filter: motionTokens.blur.panel }
                                : {
                                    opacity: 0,
                                    x: viewSlide.dir * VIEW_SLIDE_DISTANCE
                                  }
                              : false
                          }
                          animate={
                            reduceMotion
                              ? {
                                  opacity: 1,
                                  filter: 'blur(0px)',
                                  transitionEnd: { filter: 'none' }
                                }
                              : { opacity: 1, x: 0 }
                          }
                          transition={viewSlideEnterTransition}
                          className="relative z-1 flex min-w-0 flex-col"
                        >
                          {templateEntries.length === 0 && indexedRecords.length === 0 ? (
                            <div className="flex flex-col items-center justify-center gap-3.5 rounded-2xl border border-solid border-cb-line bg-cb-bg px-6 py-16 text-center shadow-cb-secondary">
                              <p className="text-cb-title font-cb-heading text-cb-ink">
                                {t('workbench.records.noTemplatesTitle')}
                              </p>
                              <p className="max-w-[420px] text-cb-body text-cb-label">
                                {t('workbench.records.noTemplatesDescription')}
                              </p>
                              {actions ? (
                                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                                  <Button
                                    type="button"
                                    size="lg"
                                    className="rounded-cb-toolbar px-4"
                                    onClick={() => openTemplateBuilder({ mode: 'create' })}
                                  >
                                    <Plus data-icon="inline-start" aria-hidden="true" />
                                    {t('actions.newTemplate')}
                                  </Button>
                                  {actions.applyStarterPresets &&
                                  viewsCorruptDetail === null &&
                                  isBlankDirectoryConfig(schema, views) ? (
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="lg"
                                      className="rounded-cb-toolbar px-4"
                                      onClick={() => {
                                        void actions.applyStarterPresets?.().then((res) => {
                                          if (res.ok) {
                                            setPartialViewsRetryNeeded(false)
                                            pushGoodToast(
                                              t('configManager.templates.starterLoaded')
                                            )
                                          } else if (
                                            res.partialSaved?.schema &&
                                            !res.partialSaved.views
                                          ) {
                                            setPartialViewsRetryNeeded(true)
                                            setPaneNotice({
                                              tone: 'danger',
                                              key: 'configManager.templates.partialSaveNotice'
                                            })
                                          } else {
                                            setPaneNotice({
                                              tone: 'danger',
                                              actionReason: res.reason,
                                              ...(res.detail ? { detail: res.detail } : {})
                                            })
                                          }
                                          return undefined
                                        })
                                      }}
                                    >
                                      {t('actions.loadStarterPresets')}
                                    </Button>
                                  ) : null}
                                </div>
                              ) : null}
                            </div>
                          ) : activeCustomView && viewTemplateIds.length === 0 ? (
                            <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-solid border-cb-line bg-cb-bg px-6 py-14 text-center shadow-cb-secondary">
                              <p className="text-cb-title-sm font-cb-heading text-cb-ink">
                                {t('workbench.views.emptyViewTitle')}
                              </p>
                              <p className="text-cb-body text-cb-label">
                                {t('workbench.views.emptyViewDescription')}
                              </p>
                              {actions?.saveViews ? (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="default"
                                  className="rounded-cb-toolbar"
                                  onClick={() =>
                                    setViewDialog({
                                      open: true,
                                      mode: 'edit',
                                      viewId: activeCustomView.id
                                    })
                                  }
                                >
                                  {t('actions.editView')}
                                </Button>
                              ) : null}
                            </div>
                          ) : (
                            <div className="flex min-w-0 flex-col gap-3">
                              {/* Layer 3: Active View Toolbar (Search, Unified Filter, Multi-template Layout Toggle & Record Creation) */}
                              <div className="flex flex-col gap-2">
                                <div className="flex flex-wrap items-center justify-between gap-2.5">
                                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                                    <search className="relative flex w-full max-w-[300px] min-w-cb-field flex-1 items-center cb-compact:max-w-none">
                                      <label htmlFor={searchId} className="sr-only">
                                        {t('workbench.records.searchLabel')}
                                      </label>
                                      <Search
                                        className="pointer-events-none absolute left-3 size-3.5 text-cb-faint"
                                        aria-hidden="true"
                                      />
                                      <Input
                                        id={searchId}
                                        type="search"
                                        className="h-9 w-full rounded-cb-toolbar bg-cb-bg pr-8 pl-9 text-cb-body placeholder:text-cb-faint"
                                        value={searchQuery}
                                        placeholder={t('workbench.records.searchLabel')}
                                        title={t('workbench.records.searchPlaceholder')}
                                        onChange={(evt) => setSearchQuery(evt.currentTarget.value)}
                                        onKeyDown={(evt) => {
                                          if (evt.key === 'Escape') {
                                            if (searchQuery.length > 0) {
                                              evt.stopPropagation()
                                              setSearchQuery('')
                                            }
                                            evt.currentTarget.blur()
                                          }
                                        }}
                                      />
                                      {searchQuery.length > 0 ? (
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="icon-xs"
                                          className="absolute right-1.5"
                                          aria-label={t('actions.clearSearch')}
                                          onClick={() => setSearchQuery('')}
                                        >
                                          <X aria-hidden="true" />
                                        </Button>
                                      ) : null}
                                    </search>

                                    {viewFilterableFields.length > 0 ? (
                                      <TableFilterTrigger
                                        key={`${directoryPath ?? ''}:${effectiveViewId}`}
                                        schema={schema}
                                        records={viewRecords}
                                        fields={viewFilterableFields}
                                        filters={viewFilters}
                                        iconAssetsById={iconAssetsById}
                                        portalContainer={portalContainer ?? null}
                                        onChangeFilters={setViewFilters}
                                      />
                                    ) : null}

                                    {activeCustomView && viewTemplateIds.length >= 2 ? (
                                      <div className="flex flex-wrap items-center gap-2.5">
                                        <nav
                                          aria-label={t('workbench.views.layoutNavLabel')}
                                          className="flex shrink-0 items-center"
                                        >
                                          <ToggleGroup
                                            variant="segmented"
                                            multiple={false}
                                            value={[effectiveLayoutMode]}
                                            onValueChange={(nextValues) => {
                                              const next = nextValues[0]
                                              if (next === 'split' || next === 'merged') {
                                                handleChangeLayoutMode(next)
                                              }
                                            }}
                                          >
                                            <ToggleGroupItem value="split">
                                              {t('workbench.views.splitLayout')}
                                            </ToggleGroupItem>
                                            <ToggleGroupItem value="merged">
                                              {t('workbench.views.mergedLayout')}
                                            </ToggleGroupItem>
                                          </ToggleGroup>
                                        </nav>
                                        <span className="text-cb-caption-lg text-cb-faint tabular-nums cb-compact:hidden">
                                          {t('workbench.views.summaryCount', {
                                            shown: filteredRecords.length,
                                            total: viewAllRecords.length
                                          })}
                                        </span>
                                      </div>
                                    ) : null}
                                  </div>

                                  {actions && templateEntries.length > 0 ? (
                                    <div className="flex shrink-0 items-center gap-2">
                                      {(() => {
                                        const enabledViewTemplates = activeCustomView
                                          ? viewTemplateIds.filter((id) =>
                                              Boolean(schema.templates[id]?.enabled)
                                            )
                                          : []
                                        if (enabledViewTemplates.length >= 2) {
                                          return (
                                            <Menu>
                                              <MenuTrigger
                                                render={
                                                  <Button
                                                    type="button"
                                                    data-slot="new-record"
                                                    size="lg"
                                                    className="rounded-cb-toolbar px-4 text-cb-body font-semibold"
                                                  />
                                                }
                                              >
                                                <Plus data-icon="inline-start" aria-hidden="true" />
                                                <span>{t('actions.newRecord')}</span>
                                                <ChevronDown
                                                  className="size-3.5 transition-transform duration-350 ease-[cubic-bezier(0.215,0.61,0.355,1)] group-data-popup-open/button:rotate-180 motion-reduce:transition-none"
                                                  aria-hidden="true"
                                                />
                                              </MenuTrigger>
                                              <MenuContent
                                                align="end"
                                                container={portalContainer ?? null}
                                              >
                                                <div className="px-2.5 pt-1 pb-1 text-cb-caption font-medium text-cb-faint">
                                                  {t('workbench.table.chooseTemplateToCreate')}
                                                </div>
                                                {enabledViewTemplates.map((tplId) => (
                                                  <MenuItem
                                                    key={tplId}
                                                    onClick={() =>
                                                      setRecordDialog({
                                                        open: true,
                                                        mode: 'create',
                                                        templateId: tplId
                                                      })
                                                    }
                                                  >
                                                    <Plus aria-hidden="true" />
                                                    {schema.templates[tplId]?.name ?? tplId}
                                                  </MenuItem>
                                                ))}
                                              </MenuContent>
                                            </Menu>
                                          )
                                        }
                                        return (
                                          <Button
                                            type="button"
                                            data-slot="new-record"
                                            size="lg"
                                            disabled={enabledTemplateEntries.length === 0}
                                            className="rounded-cb-toolbar px-4 text-cb-body font-semibold"
                                            onClick={openCreateRecordDialog}
                                          >
                                            <Plus data-icon="inline-start" aria-hidden="true" />
                                            {t('actions.newRecord')}
                                          </Button>
                                        )
                                      })()}
                                    </div>
                                  ) : null}
                                </div>

                                <TableFilterPills
                                  key={`${directoryPath ?? ''}:${effectiveViewId}:pills`}
                                  schema={schema}
                                  records={viewRecords}
                                  fields={viewFilterableFields}
                                  filters={viewFilters}
                                  iconAssetsById={iconAssetsById}
                                  portalContainer={portalContainer ?? null}
                                  onChangeFilters={setViewFilters}
                                />
                              </div>

                              {/* Layer 4: Independent Elevated Template Cards */}
                              <div className="cb-tables flex min-w-0 flex-col gap-5">
                                {tableSections.map((section) => {
                                  const splitTplId = section.splitTemplateId
                                  const splitTplEnabled =
                                    splitTplId !== undefined &&
                                    Object.hasOwn(schema.templates, splitTplId) &&
                                    Boolean(schema.templates[splitTplId]?.enabled)
                                  const sectionLayout =
                                    activeCustomView === null
                                      ? allViewLayout
                                      : section.merged
                                        ? activeCustomView.merged
                                        : splitTplId !== undefined &&
                                            Object.hasOwn(activeCustomView.tables, splitTplId)
                                          ? activeCustomView.tables[splitTplId]
                                          : undefined
                                  const isSingleCard = tableSections.length === 1
                                  return (
                                    <RecordsDataTable
                                      key={`${effectiveViewId}:${section.tableKey}`}
                                      tableKey={section.tableKey}
                                      title={section.title}
                                      schema={schema}
                                      templateIds={section.templateIds}
                                      merged={section.merged}
                                      showTemplateColumn={section.showTemplateColumn}
                                      isSingleTableView={isSingleCard}
                                      collapsible={!isSingleCard}
                                      templateDisabled={
                                        splitTplId !== undefined && !splitTplEnabled
                                      }
                                      {...(sectionLayout ? { layout: sectionLayout } : {})}
                                      rows={section.rows}
                                      searchQuery={searchQuery}
                                      columnFilters={viewFilters}
                                      iconAssetsById={iconAssetsById}
                                      selectedRecordPath={
                                        detailOpen ? (activeItem?.record.path ?? null) : null
                                      }
                                      portalContainer={portalContainer ?? null}
                                      {...(splitTplId !== undefined && actions
                                        ? {
                                            onEditTemplate: () => {
                                              setTemplateDialog({
                                                open: true,
                                                mode: 'edit',
                                                templateId: splitTplId
                                              })
                                            }
                                          }
                                        : {})}
                                      {...(actions &&
                                      (activeCustomView === null || section.merged || isSingleCard)
                                        ? {
                                            onNewTemplate: () =>
                                              openTemplateBuilder({ mode: 'create' })
                                          }
                                        : {})}
                                      {...(actions ? { onOpenConfigLibrary: openConfigPage } : {})}
                                      {...(splitTplId !== undefined && splitTplEnabled && actions
                                        ? {
                                            onQuickCreate: () => {
                                              setRecordDialog({
                                                open: true,
                                                mode: 'create',
                                                templateId: splitTplId
                                              })
                                            }
                                          }
                                        : splitTplId === undefined &&
                                            enabledTemplateEntries.length > 0 &&
                                            actions
                                          ? { onQuickCreate: openCreateRecordDialog }
                                          : {})}
                                      onClearSearchAndFilters={() => {
                                        setSearchQuery('')
                                        setViewFilters(EMPTY_TABLE_FILTER_STATE)
                                      }}
                                      onSelectRecord={handleSelectRecord}
                                      onCopyPrimaryValue={handleCopyPrimaryValue}
                                      {...(actions
                                        ? {
                                            onEditRecord: openEditRecordByPath,
                                            onOpenRecordNote: (recordPath: string) => {
                                              void actions.openRecordNote(recordPath)
                                            },
                                            onDeleteRecord: openDeleteRecordByPath,
                                            canWriteRecord: isRecordWritable
                                          }
                                        : {})}
                                      onCommitLayout={(nextLayout) => {
                                        if (activeCustomView === null) {
                                          void handleCommitTableLayout({ kind: 'all' }, nextLayout)
                                        } else if (section.merged) {
                                          void handleCommitTableLayout(
                                            { kind: 'merged' },
                                            nextLayout
                                          )
                                        } else if (splitTplId !== undefined) {
                                          void handleCommitTableLayout(
                                            { kind: 'split', templateId: splitTplId },
                                            nextLayout
                                          )
                                        }
                                      }}
                                      {...(activeCustomView !== null &&
                                      actions?.updateViewTableLayout
                                        ? {
                                            onCommitLayoutPatch: (patch: TableLayoutPatch) => {
                                              if (section.merged) {
                                                void handleCommitTableLayoutPatch(
                                                  activeCustomView.id,
                                                  { kind: 'merged' },
                                                  patch
                                                )
                                              } else if (splitTplId !== undefined) {
                                                void handleCommitTableLayoutPatch(
                                                  activeCustomView.id,
                                                  { kind: 'split', templateId: splitTplId },
                                                  patch
                                                )
                                              }
                                            }
                                          }
                                        : {})}
                                    />
                                  )
                                })}
                              </div>
                            </div>
                          )}
                        </motion.div>
                      </div>
                    </div>
                  ) : (
                    <div className="mx-auto w-full max-w-[580px] pt-4">
                      <Card className="rounded-2xl border-cb-line bg-cb-bg shadow-cb-secondary">
                        <CardHeader>
                          <CardTitle>{t('workbench.directoryCard.title')}</CardTitle>
                          <CardDescription>
                            {status === 'unconfigured'
                              ? t('workbench.directoryCard.descUnconfigured')
                              : status === 'loading'
                                ? t('workbench.directoryCard.descLoading')
                                : t('workbench.directoryCard.descError')}
                          </CardDescription>
                        </CardHeader>
                        <CardContent>
                          {status === 'unconfigured' ? (
                            <dl className="flex flex-col gap-3 text-sm">
                              <div className="flex flex-col gap-1 border-b border-solid border-cb-line pb-2.5">
                                <dt className="font-cb-heading text-cb-ink">
                                  {t('workbench.directoryCard.newDirectory')}
                                </dt>
                                <dd className="text-cb-text">
                                  {t('workbench.directoryCard.newDirectoryHint')}
                                </dd>
                              </div>
                              <div className="flex flex-col gap-1">
                                <dt className="font-cb-heading text-cb-ink">
                                  {t('workbench.directoryCard.existingDirectory')}
                                </dt>
                                <dd className="text-cb-text">
                                  {t('workbench.directoryCard.existingDirectoryHint')}
                                </dd>
                              </div>
                            </dl>
                          ) : status === 'loading' ? (
                            <p className="rounded-cb-control border border-solid border-cb-line bg-cb-subtle px-3.5 py-2.5 text-cb-body text-cb-label">
                              {t('workbench.directoryCard.checkingDir', {
                                path: directoryPath ?? ''
                              })}
                            </p>
                          ) : (
                            <div className="flex flex-col gap-2.5">
                              {directoryPath ? (
                                <div className="flex items-center justify-between gap-3 text-xs text-cb-label">
                                  <span className="shrink-0 whitespace-nowrap">
                                    {t('workbench.directoryCard.targetDirLabel')}
                                  </span>
                                  <span className="truncate font-cb-mono text-cb-text">
                                    {directoryPath}
                                  </span>
                                </div>
                              ) : null}
                              <p
                                role="alert"
                                className="rounded-cb-control border border-solid border-cb-danger/30 bg-cb-danger-bg px-3.5 py-2.5 text-cb-body text-cb-danger"
                              >
                                {directoryError
                                  ? formatDirectoryError(t, directoryError)
                                  : t('workbench.directoryCard.mountFailedFallback')}
                              </p>
                              {directoryError?.code === 'unsupported-version' &&
                              actions?.recheckDirectory ? (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => {
                                    void actions.recheckDirectory?.()
                                  }}
                                >
                                  {t('workbench.records.recheckDirectory')}
                                </Button>
                              ) : null}
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    </div>
                  )}
                </section>
              </WorkbenchPageMotion>
            </ReducedMotionConfig>
          </main>

          {/* Unified Slide-Over Record Detail Drawer */}
          {isDetailDrawerOpen && activeItem && schema ? (
            <div className="pointer-events-none absolute inset-0 z-20 flex justify-end overflow-hidden">
              <motion.div
                aria-hidden="true"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.16 }}
                onClick={closeDetailDrawer}
                className="pointer-events-auto absolute inset-0 bg-cb-backdrop"
              />
              <motion.aside
                ref={detailRef}
                data-slot="drawer-content"
                data-open=""
                aria-label={t('workbench.records.detailTitle')}
                initial={{ x: 32, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                transition={{ duration: 0.2, ease: [0.2, 0.62, 0.4, 1] }}
                className="pointer-events-auto relative flex h-full w-full max-w-[460px] flex-col overflow-hidden border-l border-solid border-cb-line bg-cb-bg text-cb-text shadow-cb-pop outline-none"
              >
                <div className="relative flex shrink-0 flex-col gap-3 border-b border-solid border-cb-line px-5 py-4 pr-12">
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="line-clamp-2 text-cb-title-lg leading-snug font-cb-heading tracking-tight text-cb-ink">
                        {activeItem.summary.slice(0, 2).join(' · ') || activeItem.shortId}
                      </h2>
                      <Badge variant="soft">
                        {Object.hasOwn(schema.templates, activeItem.record.templateId)
                          ? (schema.templates[activeItem.record.templateId]?.name ??
                            activeItem.record.templateId)
                          : activeItem.record.templateId}
                      </Badge>
                    </div>
                    <p
                      className="truncate font-cb-mono text-cb-caption text-cb-label"
                      title={activeItem.record.path}
                    >
                      {`${t('workbench.records.recordPathLabel')}: ${activeItem.record.path}`}
                    </p>
                  </div>
                  {renderDetailActions(activeItem.record)}
                  <button
                    type="button"
                    aria-label={t('actions.close')}
                    onClick={closeDetailDrawer}
                    className="absolute top-3.5 right-3.5 inline-flex size-8 items-center justify-center rounded-lg text-cb-label transition-colors hover:bg-cb-subtle hover:text-cb-ink"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </div>
                <div className="cb-detail cb-scroll cb-scroll-stable min-h-0 flex-1 overflow-y-auto bg-cb-surface px-5 py-4">
                  <div className="flex flex-col gap-4">{renderDetailFieldsBody()}</div>
                </div>
              </motion.aside>
            </div>
          ) : null}

          {status === 'ready' && schema && actions ? (
            <ConfigManager
              open={managing}
              onOpenChange={(next) => {
                setHasSwitchedRoute(true)
                setManaging(next)
                if (!next) queueMicrotask(() => manageRef.current?.focus({ preventScroll: true }))
              }}
              requestCloseRef={configCloseRequestRef}
              schema={schema}
              schemaRaw={schemaRaw}
              views={views}
              viewsCorruptDetail={viewsCorruptDetail}
              recordsByPath={recordsByPath}
              unreadableRecordPaths={unreadableRecordPaths}
              iconAssetsById={iconAssetsById}
              portalContainer={portalContainer ?? null}
              onSaveSchema={actions.saveSchema}
              onDeleteSharedField={
                actions.deleteSharedField ??
                (() => Promise.resolve({ ok: false, reason: 'persist-failed' }))
              }
              onDeleteTemplate={
                actions.deleteTemplate ??
                (() => Promise.resolve({ ok: false, reason: 'persist-failed' }))
              }
              onApplyStarterPresets={
                actions.applyStarterPresets ??
                (() => Promise.resolve({ ok: false, reason: 'persist-failed' }))
              }
              {...(actions.applyStarterViewsOnly
                ? { onApplyStarterViewsOnly: actions.applyStarterViewsOnly }
                : {})}
              onImportIconAsset={
                actions.importIconAsset ??
                (() => Promise.resolve({ ok: false, reason: 'invalid-icon' }))
              }
              onOpenTemplateBuilder={(req) => {
                openTemplateBuilder(req)
              }}
              onViewTemplateRecords={(tplId) => {
                const matchingView = customViews.find((view) => view.templates.includes(tplId))
                handleSelectView(matchingView?.id ?? ALL_RECORDS_VIEW_ID)
              }}
            />
          ) : null}
        </div>

        {status === 'ready' && schema && actions ? (
          <>
            {views && actions.saveViews && viewsCorruptDetail === null ? (
              <ViewEditorDialog
                open={viewDialog.open}
                onOpenChange={(nextOpen) => setViewDialog((prev) => ({ ...prev, open: nextOpen }))}
                requestCloseRef={viewCloseRequestRef}
                mode={viewDialog.mode}
                {...(viewDialog.viewId ? { viewId: viewDialog.viewId } : {})}
                schema={schema}
                views={views}
                viewsRaw={viewsRaw}
                portalContainer={portalContainer ?? null}
                onSaveViews={actions.saveViews}
                onSavedViewId={(nextViewId) => {
                  handleSelectView(nextViewId ?? ALL_RECORDS_VIEW_ID)
                }}
              />
            ) : null}

            <TemplateBuilderDialog
              open={templateDialog.open}
              onOpenChange={(nextOpen) =>
                setTemplateDialog((prev) => ({ ...prev, open: nextOpen }))
              }
              requestCloseRef={templateCloseRequestRef}
              mode={templateDialog.mode}
              {...(templateDialog.templateId ? { templateId: templateDialog.templateId } : {})}
              {...(templateDialog.presetId ? { presetId: templateDialog.presetId } : {})}
              schema={schema}
              schemaRaw={schemaRaw}
              portalContainer={portalContainer ?? null}
              activeCustomViewName={templateDialog.targetView?.name}
              onSaveSchema={actions.saveSchema}
              onTemplateCreated={async (newTemplateId, addToCurrentView) => {
                const target = templateDialog.targetView
                if (addToCurrentView && target) {
                  await appendTemplate(target.id, target.name, newTemplateId)
                }
              }}
            />

            <RecordEditorDialog
              open={recordDialog.open}
              onOpenChange={(nextOpen) => setRecordDialog((prev) => ({ ...prev, open: nextOpen }))}
              requestCloseRef={recordCloseRequestRef}
              mode={recordDialog.mode}
              initialTemplateId={recordDialog.templateId || enabledTemplateEntries[0]?.[0] || ''}
              {...(recordDialog.mode === 'edit' && recordDialog.record && recordDialog.snapshot
                ? {
                    record: recordDialog.record,
                    snapshot: recordDialog.snapshot
                  }
                : {})}
              schema={schema}
              store={store}
              portalContainer={portalContainer ?? null}
              {...(recordDialog.mode === 'edit' && recordDialog.recordPath
                ? {
                    onReloadLatest: () => {
                      const curr = store.getState()
                      const path = recordDialog.recordPath!
                      const nextRec = Object.hasOwn(curr.recordsByPath, path)
                        ? curr.recordsByPath[path]
                        : undefined
                      const nextSnap = Object.hasOwn(curr.snapshotsByPath, path)
                        ? curr.snapshotsByPath[path]
                        : undefined
                      if (!nextRec || !nextSnap || curr.directoryPath === null) {
                        return null
                      }
                      const nextDirPath = curr.directoryPath
                      setRecordDialog((prev) => ({
                        ...prev,
                        record: nextRec,
                        snapshot: nextSnap,
                        templateId: nextRec.templateId,
                        directoryPath: nextDirPath,
                        directoryGeneration: curr.directoryGeneration
                      }))
                      return { record: nextRec, snapshot: nextSnap }
                    }
                  }
                : {})}
              onCreateRecord={async (submission) => {
                if (store.getState().directoryGeneration !== directoryGeneration)
                  return { ok: false, reason: 'stale' }
                const res = await actions.createRecord(submission)
                if (res.ok) {
                  const created = res.data
                  const searchEntry = buildSearchIndexEntry(schema, created)
                  const inView = viewTemplateIdSet.has(created.templateId)
                  const visible =
                    inView &&
                    matchesSearchQuery(searchEntry, searchQuery) &&
                    matchesColumnFilters(schema, created, viewFilters)
                  if (visible) {
                    setSelectedRecordPath(created.path)
                    setSavedHiddenNotice(null)
                    pushGoodToast(t('workbench.records.savedNotice'))
                  } else {
                    setSavedHiddenNotice({
                      recordPath: created.path,
                      shortId: deriveRecordShortId(created)
                    })
                    setPaneNotice(null)
                  }
                }
                return res
              }}
              onUpdateRecord={async (recordPath, snapshot, submission) => {
                const curr = store.getState()
                if (
                  recordDialog.directoryPath !== undefined &&
                  (curr.directoryPath !== recordDialog.directoryPath ||
                    curr.directoryGeneration !== recordDialog.directoryGeneration)
                ) {
                  return { ok: false, reason: 'stale' }
                }
                const res = await actions.updateRecord(recordPath, snapshot, submission)
                if (res.ok) {
                  pushGoodToast(t('workbench.records.savedNotice'))
                }
                return res
              }}
            />

            <AlertDialog
              open={pendingEncryptConfirm !== null}
              onOpenChange={(nextOpen) => {
                if (!nextOpen) setPendingEncryptConfirm(null)
              }}
            >
              <AlertDialogContent
                container={portalContainer ?? null}
                initialFocus={encryptCancelRef}
              >
                <AlertDialogHeader>
                  <AlertDialogTitle>{t('confirmDialogs.encryptPending.title')}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {t('confirmDialogs.encryptPending.description', {
                      field: pendingEncryptConfirm?.fieldLabel ?? '',
                      id: pendingEncryptConfirm?.recordId ?? ''
                    })}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <p className="px-5 text-cb-body-sm text-cb-label">
                  {t('confirmDialogs.encryptPending.note')}
                </p>
                <AlertDialogFooter>
                  <Button
                    ref={encryptCancelRef}
                    type="button"
                    variant="text"
                    className="px-4"
                    disabled={encryptingPending}
                    onClick={() => setPendingEncryptConfirm(null)}
                  >
                    {t('actions.cancel')}
                  </Button>
                  <Button
                    type="button"
                    className="px-4"
                    disabled={encryptingPending}
                    onClick={() => {
                      void handleConfirmEncryptPending()
                    }}
                  >
                    {encryptingPending
                      ? t('actions.encrypting')
                      : t('confirmDialogs.encryptPending.confirmButton')}
                  </Button>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            <AlertDialog
              open={deleteConfirm !== null}
              onOpenChange={(nextOpen) => {
                if (!nextOpen) setDeleteConfirm(null)
              }}
            >
              <AlertDialogContent
                container={portalContainer ?? null}
                initialFocus={deleteCancelRef}
              >
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    {t('confirmDialogs.deleteRecord.title', {
                      id: deleteConfirm?.shortId ?? ''
                    })}
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    {t('confirmDialogs.deleteRecord.description', {
                      path: deleteConfirm?.recordPath ?? ''
                    })}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <p className="px-5 text-cb-body-sm text-cb-warn">
                  {t('confirmDialogs.deleteRecord.warning')}
                </p>
                <AlertDialogFooter>
                  <Button
                    ref={deleteCancelRef}
                    type="button"
                    variant="text"
                    className="px-4"
                    disabled={deletingRecord}
                    onClick={() => setDeleteConfirm(null)}
                  >
                    {t('actions.cancel')}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    className="px-4"
                    disabled={deletingRecord}
                    onClick={() => {
                      void handleConfirmDeleteRecord()
                    }}
                  >
                    {deletingRecord
                      ? t('actions.deleting')
                      : t('confirmDialogs.deleteRecord.confirmButton')}
                  </Button>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        ) : null}
        <CabinetToastViewport container={portalContainer ?? null} closeLabel={t('actions.close')} />
      </div>
    </ToastProvider>
  )
}
