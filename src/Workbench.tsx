import { Collapsible } from '@animate-ui/react/primitives/base-ui/collapsible'
import { SlidingNumber } from '@animate-ui/react/primitives/texts/sliding-number'
import {
  Archive,
  ChevronDown,
  Eye,
  EyeOff,
  FileText,
  Layers,
  Lock,
  Monitor,
  Pencil,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X
} from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useStore } from 'zustand'

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/components/ui/cn'
import { SecureCopyButton } from '@/components/ui/copy-action'
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle
} from '@/components/ui/drawer'
import { Input } from '@/components/ui/input'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu'
import { CabinetMotionProvider } from '@/components/ui/motion-provider'
import { Progress } from '@/components/ui/progress'
import { SelectPortal } from '@/components/ui/select'
import { Tabs, UnderlineTabsList, UnderlineTabsTrigger } from '@/components/ui/tabs'
import { CabinetToastViewport, ToastProvider, createToastManager } from '@/components/ui/toast'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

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
import type {
  SystemAuthBiometryType,
  SystemAuthCapability,
  SystemAuthOutcome,
  SystemAuthProvider
} from './system-auth'
import { TemplateBuilderDialog } from './TemplateBuilderDialog'
import { generateTotpCode } from './totp'
import { ViewEditorDialog } from './ViewEditorDialog'
import {
  ALL_RECORDS_VIEW_ID,
  matchesColumnFilters,
  pruneInvalidColumnFilters,
  removeTemplateFromViewInConfig,
  resolveActiveTableModel,
  resolveViewTemplateIds,
  updateViewTableLayout
} from './views'
import type { TableLayoutPatch, ViewLayoutTarget } from './views'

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
  readonly isPopoutWindow: boolean
  readonly systemAuth: SystemAuthProvider
  readonly portalContainer?: HTMLElement | null
  readonly actions?: WorkbenchActions
  readonly registerEscapeHandler?: (handler: () => boolean) => () => void
  readonly onLockSession: () => void
  readonly onTestSystemAuth: (focus?: AuthFocus) => Promise<SystemAuthOutcome>
  readonly onOpenSettings: () => void
}

type CapabilityState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly capability: SystemAuthCapability }
  | { readonly status: 'error' }

const AUTH_REASON_KEYS = {
  unimplemented: 'systemAuth.capabilityReasons.unimplemented',
  'unsupported-platform': 'systemAuth.capabilityReasons.unsupported-platform',
  unavailable: 'systemAuth.capabilityReasons.unavailable',
  available: 'systemAuth.capabilityReasons.available'
} as const satisfies Record<SystemAuthCapability['reason'], string>

const BIOMETRY_KEYS = {
  none: 'systemAuth.biometry.none',
  'touch-id': 'systemAuth.biometry.touch-id',
  'face-id': 'systemAuth.biometry.face-id',
  'optic-id': 'systemAuth.biometry.optic-id',
  unknown: 'systemAuth.biometry.unknown'
} as const satisfies Record<SystemAuthBiometryType, string>

interface TestOutcomeState {
  readonly outcome: SystemAuthOutcome
  readonly blurCounter: number
  readonly wasViewVerified: boolean
}

const FAILURE_OUTCOME_BADGES = {
  cancelled: { tone: 'warn', key: 'systemAuth.testOutcome.cancelled' },
  unavailable: { tone: 'warn', key: 'systemAuth.testOutcome.unavailable' },
  unsupported: { tone: 'warn', key: 'systemAuth.testOutcome.unavailable' },
  unimplemented: { tone: 'warn', key: 'systemAuth.testOutcome.unavailable' },
  failed: { tone: 'danger', key: 'systemAuth.testOutcome.failed' }
} as const satisfies Record<
  Exclude<SystemAuthOutcome, { readonly ok: true }>['reason'],
  { readonly tone: 'good' | 'warn' | 'danger'; readonly key: string }
>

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
    return <span className="text-[12.5px] text-cb-danger">{t('totp.invalidSeed')}</span>
  }
  if (state.status === 'loading') {
    return <span className="font-cb-mono text-cb-label">{t('common.loading')}</span>
  }

  const unitSuffix = t('totp.remaining', { seconds: '' }).trim()
  const isUrgent = state.remainingSeconds <= 5

  return (
    <div className="flex flex-col gap-1.5">
      <div className="inline-flex flex-wrap items-center gap-2">
        <span className="font-cb-mono text-[16px] font-bold tracking-[0.12em] text-cb-ink tabular-nums">
          {state.code}
        </span>
        <Badge
          variant={isUrgent ? 'warn' : 'soft'}
          className="inline-flex items-center gap-0.5 font-cb-mono text-[11px] tabular-nums"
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
        <pre className="m-0 rounded-cb-control border border-solid border-cb-line bg-cb-subtle px-3 py-2 text-left font-cb-mono text-[12.5px] whitespace-pre-wrap text-cb-ink">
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
                <span className="truncate font-cb-mono text-[12.5px] text-cb-ink">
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

export function Workbench(props: WorkbenchProps) {
  const generation = useStore(props.store, (state) => state.directoryGeneration)
  return (
    <CabinetMotionProvider>
      <SelectPortal value={props.portalContainer ?? null}>
        <DirectoryWorkbench key={generation} {...props} />
      </SelectPortal>
    </CabinetMotionProvider>
  )
}

function DirectoryWorkbench({
  store,
  isPopoutWindow,
  systemAuth,
  portalContainer,
  actions,
  registerEscapeHandler,
  onLockSession,
  onTestSystemAuth,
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
  const hasEncryptedData = useStore(store, (s) => s.hasEncryptedData)
  const settings = useStore(store, (s) => s.settings)
  const deviceAuthorized = useStore(store, (s) => s.deviceAuthorized)
  const viewVerified = useStore(store, (s) => s.viewVerified)
  const openPaneCount = useStore(store, (s) => s.openPaneCount)
  const blurCounter = useStore(store, (s) => s.blurCounter)

  const [authState, setAuthState] = useState<CapabilityState>({ status: 'loading' })
  const [testingAuth, setTestingAuth] = useState(false)
  const [testOutcomeState, setTestOutcomeState] = useState<TestOutcomeState | null>(null)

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
  const [filtersByTableKey, setFiltersByTableKey] = useState<
    Readonly<Record<string, Readonly<Record<string, string>>>>
  >({})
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
  const [isCompactLayout, setIsCompactLayout] = useState(false)
  const [narrowDetailOpen, setNarrowDetailOpen] = useState(false)
  const toastManager = useMemo(() => createToastManager(), [])
  const activeGoodToastIdRef = useRef<string | null>(null)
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
  const manageRef = useRef<HTMLButtonElement>(null)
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
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      revealSeqRef.current += 1
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const probe = async () => {
      try {
        const capability = await systemAuth.getCapability()
        if (!cancelled) {
          setAuthState({ status: 'ready', capability })
        }
      } catch {
        if (!cancelled) {
          setAuthState({ status: 'error' })
        }
      }
    }
    void probe()
    return () => {
      cancelled = true
    }
  }, [systemAuth])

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
        setTestOutcomeState(null)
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
        setFiltersByTableKey({})
        setAllViewLayout(undefined)
        setSavedHiddenNotice(null)
        setFilterPrunedNotice(false)
        setPaneNotice(null)
        setSelectedRecordPath(null)
        setPartialViewsRetryNeeded(false)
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
        setFiltersByTableKey((curr) => {
          let changed = false
          const updated: Record<string, Readonly<Record<string, string>>> = {}
          for (const [tableKey, tableFilters] of Object.entries(curr)) {
            if (Object.keys(tableFilters).length === 0) continue
            const tplIds = tableKey.startsWith('split:')
              ? [tableKey.slice(6)]
              : Object.keys(next.schema!.templates)
            const model = resolveActiveTableModel(
              next.schema!,
              tplIds,
              !tableKey.startsWith('split:')
            )
            const pruned = pruneInvalidColumnFilters(model.filterableFieldIds, tableFilters)
            if (pruned.droppedFieldIds.length > 0) {
              changed = true
            }
            if (Object.keys(pruned.nextFilters).length > 0) {
              updated[tableKey] = pruned.nextFilters
            }
          }
          if (changed) {
            setFilterPrunedNotice(true)
            return updated
          }
          return curr
        })
      }
    })
  }, [store])

  useEffect(() => {
    const node = panelRef.current
    if (!node) return undefined
    const win = node.ownerDocument.defaultView
    const syncWidth = () => {
      const width = node.clientWidth
      if (width <= 0) return
      const compact = width < 930
      setIsCompactLayout(compact)
      if (!compact) setNarrowDetailOpen(false)
    }
    syncWidth()
    if (!win || !('ResizeObserver' in win)) return undefined
    const observer = new win.ResizeObserver(syncWidth)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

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

  const hasOpenOverlay = Boolean(
    pendingEncryptConfirm ||
    deleteConfirm ||
    recordDialog.open ||
    templateDialog.open ||
    viewDialog.open ||
    managing ||
    (isCompactLayout && narrowDetailOpen)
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
      if (isCompactLayout && narrowDetailOpen) {
        revealSeqRef.current += 1
        fieldRequests.current.clear()
        setRevealedValues({})
        setNarrowDetailOpen(false)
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
    isCompactLayout,
    narrowDetailOpen,
    managing
  ])

  const templateEntries = useMemo(() => (schema ? Object.entries(schema.templates) : []), [schema])
  const enabledTemplateEntries = useMemo(
    () => templateEntries.filter(([, tpl]) => tpl.enabled),
    [templateEntries]
  )

  const customViews = useMemo(() => views?.views ?? [], [views])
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
  const isMergedView =
    (activeCustomView === null && viewTemplateIds.length > 1) ||
    (activeCustomView !== null && viewTemplateIds.length >= 2 && effectiveLayoutMode === 'merged')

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
    readonly filterSourceRecords: readonly ParsedRecord[]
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
          filterSourceRecords: viewAllRecords.map((item) => item.record),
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
          filterSourceRecords: viewAllRecords.map((item) => item.record),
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
        filterSourceRecords: sourceItems.map((item) => item.record),
        rows: sourceItems,
        splitTemplateId: tplId
      }
    })
  }, [schema, activeCustomViewId, viewTemplateIds, effectiveLayoutMode, viewAllRecords, t])

  const filteredRecords = useMemo(() => {
    if (!schema) return []
    const hasSearch = searchQuery.trim().length > 0
    const hasAnyFilter = Object.values(filtersByTableKey).some(
      (tblFilters) => Object.keys(tblFilters).length > 0
    )
    if (!hasSearch && !hasAnyFilter) return viewAllRecords
    const visiblePaths = new Set<string>()
    for (const section of tableSections) {
      const rawFilters = filtersByTableKey[section.tableKey] ?? {}
      const hasTblFilter = Object.keys(rawFilters).length > 0
      for (const item of section.rows) {
        if (hasSearch && item.searchEntry && !matchesSearchQuery(item.searchEntry, searchQuery)) {
          continue
        }
        if (hasTblFilter && !matchesColumnFilters(schema, item.record, rawFilters)) {
          continue
        }
        visiblePaths.add(item.record.path)
      }
    }
    return viewAllRecords.filter((item) => visiblePaths.has(item.record.path))
  }, [schema, tableSections, viewAllRecords, searchQuery, filtersByTableKey])

  const activeItem = useMemo(
    () =>
      filteredRecords.find((item) => item.record.path === selectedRecordPath) ??
      filteredRecords[0] ??
      null,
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

  const handleSelectView = (nextViewId: string) => {
    revealSeqRef.current += 1
    setRevealedValues({})
    setActiveViewId(nextViewId)
    setLayoutMode('split')
    setSearchQuery('')
    setFiltersByTableKey({})
    setSavedHiddenNotice(null)
    setFilterPrunedNotice(false)
  }

  const handleChangeLayoutMode = (nextMode: 'split' | 'merged') => {
    if (nextMode === layoutMode) return
    revealSeqRef.current += 1
    setRevealedValues({})
    setLayoutMode(nextMode)
    setSearchQuery('')
    setFiltersByTableKey({})
    setSavedHiddenNotice(null)
  }

  const handleSelectRecord = (recordPath: string) => {
    revealSeqRef.current += 1
    setRevealedValues({})
    setSelectedRecordPath(recordPath)
    if (isCompactLayout) {
      setNarrowDetailOpen(true)
      return
    }
    const detail = detailRef.current
    if (detail) {
      detail.scrollTop = 0
    }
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

  const handleRemoveTemplateFromActiveView = async (templateId: string) => {
    if (!activeCustomView || !views || !actions?.saveViews) return
    const nextViews = removeTemplateFromViewInConfig(views, activeCustomView.id, templateId)
    const res = await actions.saveViews(nextViews)
    if (!res.ok) {
      setPaneNotice({
        tone: 'danger',
        actionReason: res.reason,
        ...(res.detail ? { detail: res.detail } : {})
      })
      return
    }
    setFiltersByTableKey((prev) => {
      const next = { ...prev }
      delete next[`split:${templateId}`]
      return next
    })
  }

  const testOutcome =
    testOutcomeState !== null &&
    testOutcomeState.blurCounter === blurCounter &&
    (!testOutcomeState.wasViewVerified || viewVerified)
      ? testOutcomeState.outcome
      : null

  const handleTestAuth = async () => {
    if (testingAuth) return
    const focus = captureAuthFocus(store, panelRef.current)
    const capturedVerified = store.getState().viewVerified
    setTestingAuth(true)
    setTestOutcomeState(null)
    try {
      const outcome = await onTestSystemAuth(focus)
      if (mountedRef.current) {
        const current = store.getState()
        if (focus.isCurrent() && (!capturedVerified || current.viewVerified)) {
          setTestOutcomeState({
            outcome,
            blurCounter: current.blurCounter,
            wasViewVerified: capturedVerified
          })
        }
      }
    } catch {
      if (mountedRef.current) {
        const current = store.getState()
        if (focus.isCurrent() && (!capturedVerified || current.viewVerified)) {
          setTestOutcomeState({
            outcome: { ok: false, reason: 'failed' },
            blurCounter: current.blurCounter,
            wasViewVerified: capturedVerified
          })
        }
      }
    } finally {
      if (mountedRef.current) {
        setTestingAuth(false)
      }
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
          <span className="text-[12px] text-cb-warn">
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
              <span className="font-cb-mono text-[13px] break-all text-cb-ink">
                {formatDisplayFieldValue(kind, revealedEntry.value, displayLanguage)}
              </span>
            )
          ) : (
            <span className="font-cb-mono text-[13px] tracking-[0.06em] text-cb-label">
              {t('workbench.records.encryptedMask')}
            </span>
          )}
        </div>
        {actions ? (
          <div className="flex shrink-0 items-center gap-0.5">
            <Button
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

  const windowLabel = isPopoutWindow ? t('workbench.window.popout') : t('workbench.window.main')
  const recordCount = Object.keys(recordsByPath).length
  const capabilitySupported = authState.status === 'ready' && authState.capability.supported

  const directoryBadgeLabel =
    status === 'unconfigured'
      ? t('workbench.badges.unconfigured')
      : status === 'loading'
        ? t('workbench.badges.loading')
        : status === 'ready'
          ? (directoryPath ?? t('workbench.badges.mounted'))
          : t('workbench.badges.directoryError')

  const outcomeBadge = testOutcome
    ? testOutcome.ok
      ? { tone: 'good' as const, label: t('systemAuth.testOutcome.success') }
      : {
          tone: FAILURE_OUTCOME_BADGES[testOutcome.reason].tone,
          label: t(FAILURE_OUTCOME_BADGES[testOutcome.reason].key)
        }
    : null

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
          <p className="rounded-cb-control border border-solid border-cb-warn/30 bg-cb-warn-bg px-3 py-2 text-[12.5px] text-cb-warn">
            {t('workbench.records.readOnlyNotice')}
          </p>
        ) : null}

        {activeItem.record.issues.length > 0 ? (
          <div
            role="alert"
            className="flex flex-col gap-1 rounded-cb-control border border-solid border-cb-danger/30 bg-cb-danger-bg px-3 py-2.5 text-[12.5px] text-cb-danger"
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
                    <span className="text-[12px] font-cb-body text-cb-label">{field.label}</span>
                    {field.description ? (
                      <span className="text-[11px] text-cb-faint">{field.description}</span>
                    ) : null}
                  </dt>
                  <dd className="flex w-full flex-wrap items-center justify-between gap-2 text-left text-[13.5px] text-cb-ink">
                    {field.status === 'conflict' ? (
                      <Badge variant="destructive">{t('workbench.records.conflictBadge')}</Badge>
                    ) : field.status === 'pending-encryption' ? (
                      <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-cb-control border border-solid border-cb-warn/30 bg-cb-warn-bg/50 px-2.5 py-1.5">
                        <span className="font-cb-mono text-cb-label">
                          {t('workbench.records.encryptedMask')}
                        </span>
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          disabled={
                            !isRecordWritable(activeItem.record) || keyMismatchPaths.length > 0
                          }
                          className="border-cb-warn/40 bg-cb-warn-bg text-cb-warn hover:bg-cb-warn-bg/80"
                          title={t('workbench.records.pendingEncryptionTooltip')}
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
                        >
                          {t('workbench.records.pendingEncryptionBadge')}
                        </Button>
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
          <Collapsible.Root
            key={`empty:${activeItem.record.path}`}
            defaultOpen={populatedDetailFields.length === 0}
            className="rounded-cb-control border border-solid border-cb-line/80 bg-cb-bg/60"
          >
            <Collapsible.Trigger className="group flex w-full items-center justify-between gap-2 px-3 py-2 text-[12px] font-cb-body text-cb-label transition-colors hover:text-cb-ink">
              <span>
                {t('workbench.records.emptyFieldsToggle', { count: emptyDetailFields.length })}
              </span>
              <ChevronDown
                className="size-3.5 shrink-0 transition-transform duration-200 group-data-panel-open:rotate-180 motion-reduce:transition-none"
                aria-hidden="true"
              />
            </Collapsible.Trigger>
            <Collapsible.Panel className="overflow-hidden">
              <dl className="flex flex-col divide-y divide-cb-line/50 border-t border-solid border-cb-line/60 px-3 py-1.5">
                {emptyDetailFields.map((field) => (
                  <div
                    key={field.fieldId}
                    className="flex items-center justify-between gap-3 py-1.5 text-[12.5px]"
                  >
                    <dt className="text-cb-label">{field.label}</dt>
                    <dd className="text-cb-faint">{t('workbench.records.valueEmpty')}</dd>
                  </div>
                ))}
              </dl>
            </Collapsible.Panel>
          </Collapsible.Root>
        ) : null}

        {/* Extra fields: removed historical fields + local fields */}
        <section className="flex flex-col gap-2.5 border-t border-solid border-cb-line pt-3.5">
          <h3 className="text-[12.5px] font-cb-heading text-cb-ink">
            {t('workbench.records.extraFieldsTitle')}
          </h3>
          {(activeFormView?.removedFields.length ?? 0) === 0 &&
          (activeFormView?.localFields.length ?? 0) === 0 ? (
            <p className="text-[12.5px] text-cb-label">{t('workbench.records.noExtraFields')}</p>
          ) : (
            <dl key={`extra:${activeItem.record.path}`} className="flex flex-col gap-2.5">
              {(activeFormView?.removedFields ?? []).map((removed) => {
                const label = removed.name ?? removed.fieldId
                return (
                  <div
                    key={`rm-${removed.fieldId}`}
                    className="flex flex-col gap-1 border-b border-solid border-cb-line/60 pb-2 text-[13px] last:border-b-0 last:pb-0"
                  >
                    <dt className="flex items-center gap-1.5 text-[12px] text-cb-label">
                      <span>{label}</span>
                      <Badge variant="neutral" className="h-[18px] px-1.5 text-[10px]">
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
                  className="flex flex-col gap-1 border-b border-solid border-cb-line/60 pb-2 text-[13px] last:border-b-0 last:pb-0"
                >
                  <dt className="flex items-center gap-1.5 text-[12px] text-cb-label">
                    <span>{local.name}</span>
                    <Badge variant="neutral" className="h-[18px] px-1.5 text-[10px]">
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

  return (
    <ToastProvider toastManager={toastManager} timeout={2600}>
      <div ref={panelRef} className="h-full min-w-0 bg-cb-bg text-cb-text">
        <main
          hidden={managing && status === 'ready'}
          className="cb-records flex h-full w-full flex-col overflow-hidden"
        >
          {/* Tier 1: Compact brand, directory status disclosure, & workspace controls */}
          <Collapsible.Root
            key={status}
            defaultOpen={status !== 'ready'}
            className="shrink-0 border-b border-solid border-cb-line bg-cb-surface"
          >
            <header className="flex min-h-[48px] flex-wrap items-center justify-between gap-2 px-cb-pad py-2">
              <div className="flex min-w-0 items-center gap-2">
                <Archive className="size-[18px] shrink-0 text-cb-accent" aria-hidden="true" />
                <h1 className="text-[16px] leading-tight font-cb-heading tracking-[-0.02em] text-cb-ink">
                  {t('brand.name')}
                </h1>
                <Collapsible.Trigger
                  aria-label={t('workbench.statusLabel')}
                  className="group inline-flex h-7 min-w-0 items-center gap-1 rounded-cb-item px-2 text-[12px] text-cb-label transition-colors hover:bg-cb-subtle hover:text-cb-ink"
                >
                  {status === 'ready' && directoryBadgeLabel === t('brand.name') ? (
                    <span className="tabular-nums">
                      {t('records.count', { count: recordCount })}
                    </span>
                  ) : (
                    <span className="max-w-[28cqi] truncate">{directoryBadgeLabel}</span>
                  )}
                  <ChevronDown
                    className="size-3.5 shrink-0 transition-transform duration-200 group-data-panel-open:rotate-180 motion-reduce:transition-none"
                    aria-hidden="true"
                  />
                </Collapsible.Trigger>
                {status === 'ready' && directoryBadgeLabel !== t('brand.name') ? (
                  <span className="text-[12px] whitespace-nowrap text-cb-label tabular-nums cb-compact:hidden">
                    {t('records.count', { count: recordCount })}
                  </span>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {status === 'ready' && viewVerified ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    className="rounded-cb-pill border-cb-good/30 bg-cb-good-bg text-cb-good hover:bg-cb-good-bg/80 hover:text-cb-good"
                    aria-label={t('workbench.lockSessionAriaLabel')}
                    onClick={onLockSession}
                  >
                    <Lock className="size-3" aria-hidden="true" />
                    {t('workbench.badges.verifiedLock')}
                  </Button>
                ) : status === 'ready' ? (
                  <Badge variant={deviceAuthorized ? 'good' : 'warn'}>
                    {deviceAuthorized
                      ? t('workbench.badges.authorized')
                      : t('workbench.badges.unauthorized')}
                  </Badge>
                ) : null}

                {status === 'ready' && actions ? (
                  <Button
                    ref={manageRef}
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      revealSeqRef.current += 1
                      fieldRequests.current.clear()
                      setRevealedValues({})
                      setNarrowDetailOpen(false)
                      setManaging(true)
                    }}
                  >
                    <SlidersHorizontal data-icon="inline-start" aria-hidden="true" />
                    {t('actions.configManager')}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('actions.settings')}
                  title={t('actions.settings')}
                  onClick={onOpenSettings}
                >
                  <Settings aria-hidden="true" />
                </Button>
              </div>
            </header>
            <Collapsible.Panel keepMounted className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-solid border-cb-line px-cb-pad py-2.5">
                <p className="text-[13px] font-cb-body text-cb-ink">
                  {status === 'unconfigured'
                    ? t('workbench.statusBar.unconfigured')
                    : status === 'loading'
                      ? t('workbench.statusBar.loading', { path: directoryPath ?? '' })
                      : status === 'ready'
                        ? t('workbench.statusBar.ready', { path: directoryPath ?? '' })
                        : t('workbench.statusBar.error')}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="gap-1.5 border-transparent text-cb-label">
                    <Monitor className="size-3.5" aria-hidden="true" />
                    {windowLabel}
                  </Badge>
                  <Badge variant="outline" className="gap-1.5 border-transparent text-cb-label">
                    <Layers className="size-3.5" aria-hidden="true" />
                    {t('workbench.openPanes', { count: openPaneCount })}
                  </Badge>
                  {status === 'ready' ? (
                    <Badge variant={hasEncryptedData ? 'soft' : 'neutral'}>
                      {hasEncryptedData
                        ? t('workbench.badges.hasEncrypted')
                        : t('workbench.badges.noEncrypted')}
                    </Badge>
                  ) : null}
                  <Badge variant={capabilitySupported ? 'good' : 'warn'}>
                    {capabilitySupported
                      ? t('workbench.badges.authSupported')
                      : t('workbench.badges.authUnavailable')}
                  </Badge>
                </div>
              </div>

              {status === 'ready' ? (
                <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-solid border-cb-line bg-cb-subtle/50 px-cb-pad py-2 text-[12px]">
                  <span className="text-cb-label">
                    {capabilitySupported
                      ? t(BIOMETRY_KEYS[authState.capability.biometryType ?? 'unknown'])
                      : t('workbench.authCard.probeSummary', {
                          platform:
                            authState.status === 'ready' ? authState.capability.platform : '—',
                          reason:
                            authState.status === 'ready'
                              ? t(AUTH_REASON_KEYS[authState.capability.reason])
                              : t('common.loading')
                        })}
                  </span>
                  {capabilitySupported ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={testingAuth}
                        onClick={() => {
                          void handleTestAuth()
                        }}
                      >
                        {testingAuth
                          ? t('workbench.authCard.testingButton')
                          : t('workbench.authCard.testButton')}
                      </Button>
                      {outcomeBadge ? (
                        <Badge
                          variant={
                            outcomeBadge.tone === 'good'
                              ? 'good'
                              : outcomeBadge.tone === 'warn'
                                ? 'warn'
                                : 'destructive'
                          }
                        >
                          {outcomeBadge.label}
                        </Badge>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </Collapsible.Panel>
          </Collapsible.Root>

          <section
            className="flex min-h-0 min-w-0 flex-1 flex-col"
            aria-label={t('workbench.ariaLabel')}
          >
            {status === 'ready' && schema ? (
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                {/* Critical & actionable banners */}
                {keyMismatchPaths.length > 0 ? (
                  <div
                    role="alert"
                    className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-solid border-cb-danger/30 bg-cb-danger-bg px-cb-pad py-2 text-[12.5px] text-cb-danger"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="font-cb-heading">
                        {t('workbench.records.keyMismatchTitle')}
                      </span>
                      <span>{t('workbench.records.keyMismatchDescription')}</span>
                      <span className="font-cb-mono text-[11.5px] break-all">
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
                    className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-solid border-cb-warn/30 bg-cb-warn-bg px-cb-pad py-2 text-[12.5px] text-cb-warn"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="font-cb-heading">
                        {t('workbench.records.viewsCorruptTitle')}
                      </span>
                      <span>{t('workbench.records.viewsCorruptDescription')}</span>
                      <span className="font-cb-mono text-[11.5px] break-all">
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
                    className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-solid border-cb-warn/30 bg-cb-warn-bg px-cb-pad py-2 text-[12.5px] text-cb-warn"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="font-cb-heading">
                        {t('workbench.records.unreadableRecordsTitle')}
                      </span>
                      <span className="font-cb-mono text-[11.5px] break-all">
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
                    className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-solid border-cb-danger/30 bg-cb-danger-bg px-cb-pad py-2 text-[12.5px] text-cb-danger"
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
                      'flex shrink-0 items-center justify-between gap-3 border-b border-solid border-cb-line px-cb-pad py-2 text-[12.5px]',
                      paneNotice.tone === 'warn'
                        ? 'bg-cb-warn-bg text-cb-warn'
                        : 'bg-cb-danger-bg text-cb-danger'
                    )}
                  >
                    <span>
                      {'actionReason' in paneNotice
                        ? formatWorkbenchActionError(t, paneNotice.actionReason, paneNotice.detail)
                        : paneNotice.key === 'templateBuilder.appendFailed'
                          ? t(paneNotice.key, { name: paneNotice.viewName })
                          : t(paneNotice.key)}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {'key' in paneNotice && paneNotice.key === 'templateBuilder.appendFailed' ? (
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
                  <output className="flex shrink-0 items-center justify-between gap-3 border-b border-solid border-cb-line bg-cb-warn-bg px-cb-pad py-2 text-[12.5px] text-cb-warn">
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
                  <output className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-solid border-cb-line bg-cb-soft px-cb-pad py-2 text-[12.5px] text-cb-accent">
                    <span>
                      {t('workbench.views.savedHiddenNotice', { id: savedHiddenNotice.shortId })}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => {
                          const targetRecord = recordsByPath[savedHiddenNotice.recordPath]
                          setSearchQuery('')
                          setFiltersByTableKey({})
                          if (targetRecord && !viewTemplateIdSet.has(targetRecord.templateId)) {
                            setActiveViewId(ALL_RECORDS_VIEW_ID)
                            setLayoutMode('split')
                          }
                          setSelectedRecordPath(savedHiddenNotice.recordPath)
                          if (isCompactLayout) setNarrowDetailOpen(true)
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

                {/* Tier 2: View Tabs Strip (Animate UI sliding indicator + ScrollFade) & Layout Toggle */}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 border-b border-solid border-cb-line bg-cb-bg px-cb-pad">
                  <div className="flex min-w-0 flex-1 items-center gap-1">
                    <Tabs
                      className="min-w-0"
                      value={effectiveViewId}
                      onValueChange={(value) => {
                        if (typeof value === 'string') handleSelectView(value)
                      }}
                    >
                      <UnderlineTabsList aria-label={t('workbench.views.allRecords')}>
                        <UnderlineTabsTrigger value={ALL_RECORDS_VIEW_ID}>
                          {t('workbench.views.allRecords')}
                        </UnderlineTabsTrigger>
                        {customViews.map((view) => (
                          <UnderlineTabsTrigger key={view.id} value={view.id}>
                            {view.name}
                          </UnderlineTabsTrigger>
                        ))}
                      </UnderlineTabsList>
                    </Tabs>
                    {actions?.saveViews && views && viewsCorruptDetail === null ? (
                      <div className="flex shrink-0 items-center gap-0.5 pl-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={t('actions.newView')}
                          title={t('actions.newView')}
                          onClick={() => setViewDialog({ open: true, mode: 'create' })}
                        >
                          <Plus aria-hidden="true" />
                        </Button>
                        {activeCustomView ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            className="text-cb-label hover:text-cb-ink"
                            onClick={() =>
                              setViewDialog({
                                open: true,
                                mode: 'edit',
                                viewId: activeCustomView.id
                              })
                            }
                          >
                            <Pencil data-icon="inline-start" aria-hidden="true" />
                            {t('actions.editView')}
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  {activeCustomView && viewTemplateIds.length >= 2 ? (
                    <nav
                      aria-label={t('workbench.views.layoutNavLabel')}
                      className="flex shrink-0 flex-wrap items-center gap-2 py-1"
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
                      <span className="text-[12px] text-cb-label tabular-nums">
                        {t('workbench.views.summaryCount', {
                          shown: filteredRecords.length,
                          total: viewAllRecords.length
                        })}
                      </span>
                    </nav>
                  ) : null}
                </div>

                {/* Main Workspace: Master-Detail Split */}
                {templateEntries.length === 0 && indexedRecords.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center gap-3 px-cb-pad py-14 text-center">
                    <p className="text-[15px] font-cb-heading text-cb-ink">
                      {t('workbench.records.noTemplatesTitle')}
                    </p>
                    <p className="max-w-[420px] text-[13px] text-cb-label">
                      {t('workbench.records.noTemplatesDescription')}
                    </p>
                    {actions ? (
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <Button
                          type="button"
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
                            onClick={() => {
                              void actions.applyStarterPresets?.().then((res) => {
                                if (res.ok) {
                                  setPartialViewsRetryNeeded(false)
                                  pushGoodToast(t('configManager.templates.starterLoaded'))
                                } else if (res.partialSaved?.schema && !res.partialSaved.views) {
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
                  <div className="flex flex-1 flex-col items-center justify-center gap-3 px-cb-pad py-12 text-center">
                    <p className="text-[14px] font-cb-heading text-cb-ink">
                      {t('workbench.views.emptyViewTitle')}
                    </p>
                    <p className="text-[13px] text-cb-label">
                      {t('workbench.views.emptyViewDescription')}
                    </p>
                    {actions?.saveViews ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setViewDialog({ open: true, mode: 'edit', viewId: activeCustomView.id })
                        }
                      >
                        {t('actions.editView')}
                      </Button>
                    ) : null}
                  </div>
                ) : (
                  <div className="cb-browser min-h-0 flex-1">
                    {/* Left List Pane: scoped search + actions toolbar + tables */}
                    <div className="cb-list-pane flex min-h-0 min-w-0 flex-col bg-cb-bg">
                      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-solid border-cb-line px-cb-pad py-2">
                        <search className="relative flex max-w-[380px] min-w-0 flex-1 basis-[155px] items-center">
                          <label htmlFor={searchId} className="sr-only">
                            {t('workbench.records.searchLabel')}
                          </label>
                          <Search
                            className="pointer-events-none absolute left-2.5 size-3.5 text-cb-faint"
                            aria-hidden="true"
                          />
                          <Input
                            id={searchId}
                            type="search"
                            className="h-8 w-full bg-cb-surface pr-7 pl-8 text-[13px]"
                            value={searchQuery}
                            placeholder={t('workbench.records.searchLabel')}
                            title={t('workbench.records.searchPlaceholder')}
                            onChange={(evt) => setSearchQuery(evt.currentTarget.value)}
                          />
                          {searchQuery.length > 0 ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              className="absolute right-1"
                              aria-label={t('actions.clearSearch')}
                              onClick={() => setSearchQuery('')}
                            >
                              <X aria-hidden="true" />
                            </Button>
                          ) : null}
                        </search>

                        {actions ? (
                          <div className="flex shrink-0 items-center gap-1.5">
                            {templateEntries.length > 0 ? (
                              <Menu>
                                <MenuTrigger
                                  className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                                  aria-label={t('workbench.templateActions')}
                                >
                                  {t('configManager.tabs.templates')}
                                  <ChevronDown className="size-3.5" aria-hidden="true" />
                                </MenuTrigger>
                                <MenuContent container={portalContainer ?? null}>
                                  <MenuItem onClick={() => openTemplateBuilder({ mode: 'create' })}>
                                    <Plus aria-hidden="true" />
                                    {t('actions.newTemplate')}
                                  </MenuItem>
                                  {activeCustomView &&
                                  viewTemplateIds.length === 1 &&
                                  viewTemplateIds[0] ? (
                                    <MenuItem
                                      onClick={() =>
                                        setTemplateDialog({
                                          open: true,
                                          mode: 'edit',
                                          templateId: viewTemplateIds[0]!
                                        })
                                      }
                                    >
                                      <Pencil aria-hidden="true" />
                                      {t('actions.editTemplate')}
                                    </MenuItem>
                                  ) : null}
                                </MenuContent>
                              </Menu>
                            ) : null}
                            <Button
                              type="button"
                              data-slot="new-record"
                              size="sm"
                              disabled={enabledTemplateEntries.length === 0}
                              onClick={openCreateRecordDialog}
                            >
                              <Plus data-icon="inline-start" aria-hidden="true" />
                              {t('actions.newRecord')}
                            </Button>
                          </div>
                        ) : null}
                      </div>

                      <div className="cb-tables cb-scroll min-h-0 min-w-0 flex-1 overflow-y-auto">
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
                          const sectionFilters = filtersByTableKey[section.tableKey] ?? {}
                          return (
                            <RecordsDataTable
                              key={`${effectiveViewId}:${section.tableKey}`}
                              tableKey={section.tableKey}
                              title={section.title}
                              schema={schema}
                              templateIds={section.templateIds}
                              merged={section.merged}
                              showTemplateColumn={section.showTemplateColumn}
                              {...(sectionLayout ? { layout: sectionLayout } : {})}
                              filterSourceRecords={section.filterSourceRecords}
                              rows={section.rows}
                              searchQuery={searchQuery}
                              columnFilters={sectionFilters}
                              iconAssetsById={iconAssetsById}
                              selectedRecordPath={activeItem?.record.path ?? null}
                              portalContainer={portalContainer ?? null}
                              canRemoveTemplate={
                                activeCustomView !== null &&
                                splitTplId !== undefined &&
                                Boolean(actions?.saveViews)
                              }
                              {...(splitTplId !== undefined &&
                              activeCustomView !== null &&
                              actions?.saveViews
                                ? {
                                    onRemoveTemplate: () => {
                                      void handleRemoveTemplateFromActiveView(splitTplId)
                                    }
                                  }
                                : {})}
                              {...(tableSections.length > 1 &&
                              splitTplId !== undefined &&
                              splitTplEnabled &&
                              actions
                                ? {
                                    onQuickCreate: () => {
                                      setRecordDialog({
                                        open: true,
                                        mode: 'create',
                                        templateId: splitTplId
                                      })
                                    }
                                  }
                                : {})}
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
                              onColumnFiltersChange={(nextFilters) => {
                                setFiltersByTableKey((prev) => {
                                  const next = { ...prev }
                                  if (Object.keys(nextFilters).length === 0) {
                                    delete next[section.tableKey]
                                  } else {
                                    next[section.tableKey] = nextFilters
                                  }
                                  return next
                                })
                              }}
                              onCommitLayout={(nextLayout) => {
                                if (activeCustomView === null) {
                                  void handleCommitTableLayout({ kind: 'all' }, nextLayout)
                                } else if (section.merged) {
                                  void handleCommitTableLayout({ kind: 'merged' }, nextLayout)
                                } else if (splitTplId !== undefined) {
                                  void handleCommitTableLayout(
                                    { kind: 'split', templateId: splitTplId },
                                    nextLayout
                                  )
                                }
                              }}
                              {...(activeCustomView !== null && actions?.updateViewTableLayout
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

                    {/* Wide-pane persistent Inspector */}
                    {!isCompactLayout ? (
                      <aside
                        ref={detailRef}
                        aria-label={t('workbench.records.detailTitle')}
                        className="cb-detail cb-detail-inline cb-scroll cb-scroll-stable flex min-w-0 flex-col gap-4 px-cb-pad pb-cb-pad"
                      >
                        {!activeItem ? (
                          <div className="flex flex-1 items-center justify-center py-8 text-center text-[13px] text-cb-label">
                            {viewAllRecords.length === 0
                              ? t('workbench.records.noRecordsDescription')
                              : searchQuery.trim()
                                ? t('workbench.records.noMatchesDescription')
                                : t('workbench.records.selectPrompt')}
                          </div>
                        ) : (
                          <>
                            <div className="cb-detail-heading flex flex-col gap-3 border-b border-solid border-cb-line pb-3.5">
                              <div className="flex min-w-0 flex-col gap-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h2 className="line-clamp-2 text-[16px] leading-snug font-cb-heading text-cb-ink">
                                    {activeItem.summary.slice(0, 2).join(' · ') ||
                                      activeItem.shortId}
                                  </h2>
                                  <Badge variant="soft">
                                    {Object.hasOwn(schema.templates, activeItem.record.templateId)
                                      ? (schema.templates[activeItem.record.templateId]?.name ??
                                        activeItem.record.templateId)
                                      : activeItem.record.templateId}
                                  </Badge>
                                </div>
                                <p
                                  className="truncate font-cb-mono text-[11.5px] text-cb-label"
                                  title={activeItem.record.path}
                                >
                                  {`${t('workbench.records.recordPathLabel')}: ${activeItem.record.path}`}
                                </p>
                              </div>
                              {renderDetailActions(activeItem.record)}
                            </div>
                            {renderDetailFieldsBody()}
                          </>
                        )}
                      </aside>
                    ) : null}
                  </div>
                )}
              </div>
            ) : (
              <div className="cb-scroll min-h-0 flex-1 overflow-y-auto">
                <div className="grid grid-cols-2 gap-cb p-cb-pad cb-compact:grid-cols-1">
                  <Card className="border-cb-line bg-cb-surface shadow-none">
                    <CardHeader>
                      <CardTitle>{t('workbench.directoryCard.title')}</CardTitle>
                      <CardDescription>
                        {status === 'unconfigured'
                          ? t('workbench.directoryCard.descUnconfigured')
                          : status === 'ready'
                            ? t('workbench.directoryCard.descReady')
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
                      ) : status === 'ready' ? (
                        <dl className="flex flex-col gap-3 text-sm">
                          <div className="flex items-center justify-between gap-3 border-b border-solid border-cb-line pb-2.5">
                            <dt className="shrink-0 whitespace-nowrap text-cb-label">
                              {t('workbench.directoryCard.currentDirLabel')}
                            </dt>
                            <dd className="truncate text-right font-cb-mono text-[12.5px] text-cb-accent">
                              {directoryPath}
                            </dd>
                          </div>
                          <div className="flex items-center justify-between gap-3 border-b border-solid border-cb-line pb-2.5">
                            <dt className="shrink-0 whitespace-nowrap text-cb-label">
                              {t('workbench.directoryCard.recordCountLabel')}
                            </dt>
                            <dd className="text-right text-cb-ink">
                              {t('records.count', { count: recordCount })}
                            </dd>
                          </div>
                          <div className="flex items-center justify-between gap-3 border-b border-solid border-cb-line pb-2.5">
                            <dt className="shrink-0 whitespace-nowrap text-cb-label">
                              {t('workbench.directoryCard.encryptedFieldsLabel')}
                            </dt>
                            <dd className="text-right text-cb-ink">
                              {hasEncryptedData
                                ? t('workbench.directoryCard.encryptedFieldsPresent')
                                : t('workbench.directoryCard.encryptedFieldsNone')}
                            </dd>
                          </div>
                          <div className="flex items-center justify-between gap-3">
                            <dt className="shrink-0 whitespace-nowrap text-cb-label">
                              {t('workbench.directoryCard.deviceAuthLabel')}
                            </dt>
                            <dd className="text-right text-cb-ink">
                              {deviceAuthorized
                                ? settings?.requireSystemAuth
                                  ? viewVerified
                                    ? t('workbench.directoryCard.deviceAuthAuthorizedVerified')
                                    : t('workbench.directoryCard.deviceAuthAuthorizedNeedsVerify')
                                  : t('workbench.directoryCard.deviceAuthAuthorized')
                                : t('workbench.directoryCard.deviceAuthUnauthorized')}
                            </dd>
                          </div>
                        </dl>
                      ) : status === 'loading' ? (
                        <p className="rounded-cb-control border border-solid border-cb-line bg-cb-subtle px-3.5 py-2.5 text-[13px] text-cb-label">
                          {t('workbench.directoryCard.checkingDir', { path: directoryPath ?? '' })}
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
                            className="rounded-cb-control border border-solid border-cb-danger/30 bg-cb-danger-bg px-3.5 py-2.5 text-[13px] text-cb-danger"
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

                  <Card className="border-cb-line bg-cb-surface shadow-none">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2">
                        {capabilitySupported ? (
                          <ShieldCheck
                            className="size-4 shrink-0 text-cb-good"
                            aria-hidden="true"
                          />
                        ) : (
                          <ShieldAlert
                            className="size-4 shrink-0 text-cb-warn"
                            aria-hidden="true"
                          />
                        )}
                        {t('workbench.authCard.title')}
                      </CardTitle>
                      <CardDescription>
                        {capabilitySupported
                          ? t('workbench.authCard.descSupported')
                          : t('workbench.authCard.descUnsupported')}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-1 flex-col gap-3 text-sm">
                      {capabilitySupported ? (
                        <>
                          <dl className="flex flex-col gap-2.5 text-sm">
                            <div className="flex items-center justify-between gap-3 border-b border-solid border-cb-line pb-2">
                              <dt className="shrink-0 whitespace-nowrap text-cb-label">
                                {t('workbench.authCard.platformLabel')}
                              </dt>
                              <dd className="text-right font-cb-mono text-cb-ink">
                                {authState.capability.platform}
                              </dd>
                            </div>
                            <div className="flex items-center justify-between gap-3">
                              <dt className="shrink-0 whitespace-nowrap text-cb-label">
                                {t('workbench.authCard.biometryLabel')}
                              </dt>
                              <dd className="text-right text-cb-ink">
                                {t(BIOMETRY_KEYS[authState.capability.biometryType ?? 'unknown'])}
                              </dd>
                            </div>
                          </dl>
                          <div className="mt-auto flex flex-wrap items-center gap-2.5 pt-1">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={testingAuth}
                              onClick={() => {
                                void handleTestAuth()
                              }}
                            >
                              {testingAuth
                                ? t('workbench.authCard.testingButton')
                                : t('workbench.authCard.testButton')}
                            </Button>
                            {outcomeBadge ? (
                              <Badge
                                variant={
                                  outcomeBadge.tone === 'good'
                                    ? 'good'
                                    : outcomeBadge.tone === 'warn'
                                      ? 'warn'
                                      : 'destructive'
                                }
                              >
                                {outcomeBadge.label}
                              </Badge>
                            ) : null}
                          </div>
                        </>
                      ) : (
                        <>
                          <p className="rounded-cb-control border border-solid border-cb-line bg-cb-subtle px-3.5 py-2.5 text-[13px] text-cb-text">
                            {t('workbench.authCard.unsupportedNotice')}
                          </p>
                          <div className="mt-auto flex items-center justify-between gap-3 text-xs text-cb-label">
                            <span className="shrink-0 whitespace-nowrap">
                              {t('workbench.authCard.probeLabel')}
                            </span>
                            <span className="text-right font-cb-mono text-cb-text">
                              {authState.status === 'loading'
                                ? t('workbench.authCard.probeLoading')
                                : authState.status === 'error'
                                  ? t('workbench.authCard.probeFailed')
                                  : t('workbench.authCard.probeSummary', {
                                      platform: authState.capability.platform,
                                      reason: t(AUTH_REASON_KEYS[authState.capability.reason])
                                    })}
                            </span>
                          </div>
                        </>
                      )}
                    </CardContent>
                  </Card>
                </div>
              </div>
            )}
          </section>
        </main>

        {/* Narrow-pane Inspector Drawer (< 930px) */}
        {isCompactLayout && status === 'ready' && schema ? (
          <Drawer
            open={narrowDetailOpen && activeItem !== null}
            onOpenChange={(nextOpen) => {
              if (!nextOpen) {
                revealSeqRef.current += 1
                fieldRequests.current.clear()
                setRevealedValues({})
              }
              setNarrowDetailOpen(nextOpen)
            }}
          >
            <DrawerContent
              container={portalContainer ?? null}
              closeLabel={t('actions.close')}
              maxWidthClassName="max-w-[460px]"
            >
              {activeItem ? (
                <>
                  <DrawerHeader className="gap-2.5 bg-cb-surface">
                    <div className="flex flex-wrap items-center gap-2">
                      <DrawerTitle className="line-clamp-2">
                        {activeItem.summary.slice(0, 2).join(' · ') || activeItem.shortId}
                      </DrawerTitle>
                      <Badge variant="soft">
                        {Object.hasOwn(schema.templates, activeItem.record.templateId)
                          ? (schema.templates[activeItem.record.templateId]?.name ??
                            activeItem.record.templateId)
                          : activeItem.record.templateId}
                      </Badge>
                    </div>
                    <DrawerDescription className="truncate font-cb-mono text-[11.5px]">
                      {`${t('workbench.records.recordPathLabel')}: ${activeItem.record.path}`}
                    </DrawerDescription>
                    {renderDetailActions(activeItem.record)}
                  </DrawerHeader>
                  <DrawerBody className="cb-detail bg-cb-surface">
                    {renderDetailFieldsBody()}
                  </DrawerBody>
                </>
              ) : null}
            </DrawerContent>
          </Drawer>
        ) : null}

        {status === 'ready' && schema && actions ? (
          <>
            <ConfigManager
              open={managing}
              onOpenChange={(next) => {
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
                  const relevantTableKey =
                    activeCustomView === null
                      ? 'all'
                      : isMergedView
                        ? 'merged'
                        : `split:${created.templateId}`
                  const relevantFilters = filtersByTableKey[relevantTableKey] ?? {}
                  const visible =
                    inView &&
                    matchesSearchQuery(searchEntry, searchQuery) &&
                    matchesColumnFilters(schema, created, relevantFilters)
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
                <p className="px-5 text-[12.5px] text-cb-label">
                  {t('confirmDialogs.encryptPending.note')}
                </p>
                <AlertDialogFooter>
                  <Button
                    ref={encryptCancelRef}
                    type="button"
                    variant="outline"
                    disabled={encryptingPending}
                    onClick={() => setPendingEncryptConfirm(null)}
                  >
                    {t('actions.cancel')}
                  </Button>
                  <Button
                    type="button"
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
                <p className="px-5 text-[12.5px] text-cb-warn">
                  {t('confirmDialogs.deleteRecord.warning')}
                </p>
                <AlertDialogFooter>
                  <Button
                    ref={deleteCancelRef}
                    type="button"
                    variant="outline"
                    disabled={deletingRecord}
                    onClick={() => setDeleteConfirm(null)}
                  >
                    {t('actions.cancel')}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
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
