import './styles/main.css'

import { addIcon, getLanguage, ItemView, Plugin, Scope, setTooltip, TFile } from 'obsidian'
import type { Command, KeymapEventHandler, TAbstractFile, WorkspaceLeaf } from 'obsidian'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'

import { withAuthFocus } from './auth-focus'
import type { AuthFocus } from './auth-focus'
import { DATA_FORMAT } from './data-format'
import {
  appendDirectoryViewTemplate,
  applyRecordPatchInDirectory,
  assertQueueEpoch,
  createObsidianVaultIO,
  createRecordInDirectory,
  createWriteQueue,
  deleteRecordInDirectory,
  deleteSharedFieldInDirectory,
  deleteTemplateInDirectory,
  directoryPaths,
  DirectoryInitError,
  DirectoryReferenceInUseError,
  DirectorySchemaConflictError,
  DirectorySchemaLockError,
  DirectorySettingsConflictError,
  DirectoryViewsConflictError,
  finalizeLoadedRecords,
  findRecordKeyMismatches,
  formatConfigFailure,
  importIconAssetInDirectory,
  initializeDataDirectory,
  inspectDataDirectory,
  inspectDirectoryConfigs,
  InvalidIconAssetError,
  loadDirectoryIconAssets,
  loadDirectoryRecords,
  normalizeDirectoryPath,
  patchDirectoryViewLayout,
  saveDirectorySchema,
  saveDirectorySchemaWithMerge,
  saveDirectorySettings,
  saveDirectoryViews,
  WriteQueueCancelledError
} from './directory'
import type {
  DirectoryInspectionResult,
  DirectoryLanguage,
  DirectorySettings,
  ExpectedFieldPolicy,
  FinalizedRecordsSummary,
  SaveSchemaOptions,
  SchemaPolicyCheck
} from './directory'
import { createCabinetI18n, getCurrentDisplayLanguage, resolveDisplayLanguage } from './i18n'
import type { WorkbenchActionResult } from './i18n'
import {
  fieldValuesEqual,
  parseRecordMarkdown,
  recordVersionError,
  RecordConflictError,
  RecordCorruptError,
  StaleNoteError
} from './markdown'
import { buildStarterPresetConfigs } from './presets'
import { createProtectionSession, ProtectionError } from './protection'
import type { DeviceAuthStorage, EncryptFieldBinding, FieldCipherContext } from './protection'
import { captureFieldPolicy } from './record-form'
import type { CreateRecordSubmission, EditRecordSubmission } from './record-form'
import {
  computeFieldProtectionStatus,
  createSingleFieldEncryptPatch,
  isBlankDirectoryConfig,
  isRecordWritable,
  parseDirectorySettings,
  parseJsonConfig,
  parseSchemaConfig,
  parseViewsConfig,
  validateRecordIdentity
} from './records'
import type {
  FieldValue,
  LocalFieldEditOp,
  LocalFieldEntry,
  ParsedRecord,
  RecordPatch,
  RecordSnapshot,
  SchemaConfig,
  ViewsConfig
} from './records'
import { CABINET_ICON_ID, CabinetSettingTab } from './settings'
import type {
  CabinetSettingsController,
  DirectoryCandidateResult,
  InitializeDirectoryUiResult,
  UpdateDirectoryLanguageResult
} from './settings'
import { createCabinetStore } from './store'
import { createPlatformSystemAuthProvider } from './system-auth'
import type { SystemAuthProvider } from './system-auth'
import type { TableLayoutPatch, ViewLayoutTarget } from './views'
import { Workbench } from './Workbench'
import type { WorkbenchActions } from './Workbench'

export type { UpdateDirectoryLanguageResult } from './settings'

export type ApplyStarterPresetsResult = WorkbenchActionResult & {
  readonly partialSaved?: { readonly schema: boolean; readonly views: boolean }
}

const CABINET_VIEW_TYPE = 'cabinet-workbench'
const CABINET_OBSIDIAN_ICON_SVG = [
  '<g transform="translate(-10.559, -10.559) scale(0.118280)" fill="currentColor" fill-rule="nonzero">',
  '<path d="M 232.00 444.00 C 324.10 479.00 416.21 522.48 492.68 572.88 C 427.46 623.44 375.88 722.94 334.95 854.00 L 248.00 854.00 C 188.35 854.00 140.00 805.65 140.00 746.00 L 140.00 506.00 C 140.00 448.00 180.00 424.00 232.00 444.00 Z"/>',
  '<path d="M 512.00 586.00 C 572.00 628.00 625.00 724.00 666.00 854.00 L 358.00 854.00 C 399.00 724.00 452.00 628.00 512.00 586.00 Z"/>',
  '<path d="M 792.00 444.00 C 699.90 479.00 607.79 522.48 531.32 572.88 C 596.54 623.44 648.12 722.94 689.05 854.00 L 776.00 854.00 C 835.65 854.00 884.00 805.65 884.00 746.00 L 884.00 506.00 C 884.00 448.00 844.00 424.00 792.00 444.00 Z"/>',
  '<path d="M 371.00 170.00 L 653.00 170.00 A 31.00 31.00 0 0 1 653.00 232.00 L 371.00 232.00 A 31.00 31.00 0 0 1 371.00 170.00 Z"/>',
  '<path d="M 306.00 264.00 L 718.00 264.00 C 751.14 264.00 778.00 290.86 778.00 324.00 L 778.00 374.00 C 778.00 398.00 763.00 417.00 740.00 427.00 C 660.00 461.00 580.00 490.00 532.00 512.00 C 519.00 518.00 505.00 518.00 492.00 512.00 C 444.00 490.00 364.00 461.00 284.00 427.00 C 261.00 417.00 246.00 398.00 246.00 374.00 L 246.00 324.00 C 246.00 290.86 272.86 264.00 306.00 264.00 Z M 578.00 340.00 L 446.00 340.00 A 28.00 28.00 0 0 0 446.00 396.00 L 578.00 396.00 A 28.00 28.00 0 0 0 578.00 340.00 Z"/>',
  '</g>'
].join('')

function readObsidianHostLanguage(): string {
  if (typeof getLanguage !== 'function') {
    return 'en'
  }
  try {
    const value = getLanguage()
    return typeof value === 'string' && value.trim().length > 0 ? value : 'en'
  } catch {
    return 'en'
  }
}

interface PluginStartupData {
  readonly activeDirectory: string | null
  readonly knownVaultKeys: Readonly<Record<string, string>>
}

interface PendingLoadEvents {
  readonly epoch: number
  readonly dirPath: string
  vaultKeyDirty: boolean
  settingsDirty: boolean
  schemaDirty: boolean
  viewsDirty: boolean
  readonly dirtyRecordPaths: Set<string>
}

function isCallable(value: unknown): value is (...args: readonly unknown[]) => unknown {
  return typeof value === 'function'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseStartupData(raw: unknown): PluginStartupData {
  if (!isRecord(raw)) {
    return { activeDirectory: null, knownVaultKeys: {} }
  }
  const activeDirectory =
    typeof raw['activeDirectory'] === 'string' && raw['activeDirectory'].trim().length > 0
      ? normalizeDirectoryPath(raw['activeDirectory'])
      : null
  const knownVaultKeys: Record<string, string> = {}
  const rawKnown = raw['knownVaultKeys']
  if (isRecord(rawKnown)) {
    for (const [key, value] of Object.entries(rawKnown)) {
      if (typeof value === 'string' && value.length > 0) {
        knownVaultKeys[key] = value
      }
    }
  }
  return { activeDirectory, knownVaultKeys }
}

function isPathWithinDirectory(path: string, rootDir: string): boolean {
  return path === rootDir || path.startsWith(`${rootDir}/`)
}

function isDirectRecordMarkdown(path: string, rootDir: string): boolean {
  const prefix = `${rootDir}/records/`
  if (!path.startsWith(prefix) || !path.endsWith('.md')) return false
  const rest = path.slice(prefix.length)
  return rest.length > 0 && !rest.includes('/')
}

class CabinetWorkbenchView extends ItemView {
  private readonly plugin: CabinetPlugin
  private root: Root | null = null
  private hostEl: HTMLDivElement | null = null
  private portalEl: HTMLDivElement | null = null
  private stopMigration: (() => void) | null = null
  private windowCleanup: (() => void) | null = null

  constructor(leaf: WorkspaceLeaf, plugin: CabinetPlugin) {
    super(leaf)
    this.plugin = plugin
  }

  override getViewType(): string {
    return CABINET_VIEW_TYPE
  }

  override getDisplayText(): string {
    return 'Cabinet'
  }

  override getIcon(): string {
    return CABINET_ICON_ID
  }

  override async onOpen(): Promise<void> {
    this.cleanup()
    this.plugin.refreshHostLanguage()

    const doc = this.contentEl.ownerDocument
    this.contentEl.empty()
    this.contentEl.classList.add('cb-view-content')

    const hostEl = doc.createElement('div')
    hostEl.className = 'cb-root cb-workbench-host cb-scroll h-full w-full overflow-auto'
    this.contentEl.appendChild(hostEl)
    this.hostEl = hostEl

    const portalEl = doc.createElement('div')
    portalEl.className = 'cb-root cb-portal-root'
    doc.body.appendChild(portalEl)
    this.portalEl = portalEl

    this.bindWindowListeners(doc.defaultView)
    this.root = createRoot(hostEl)

    if (typeof this.contentEl.onWindowMigrated === 'function') {
      this.stopMigration = this.contentEl.onWindowMigrated((win) => {
        if (this.portalEl && win.document.body && this.portalEl.parentNode !== win.document.body) {
          win.document.body.appendChild(this.portalEl)
        }
        this.bindWindowListeners(win)
        this.plugin.handleWindowBlur()
        this.render()
      })
    }

    this.plugin.registerActiveView(this)
    this.render()
  }

  override async onClose(): Promise<void> {
    this.cleanup()
  }

  cleanup(): void {
    this.windowCleanup?.()
    this.windowCleanup = null
    this.stopMigration?.()
    this.stopMigration = null

    const root = this.root
    this.root = null
    root?.unmount()

    this.hostEl?.remove()
    this.hostEl = null

    this.portalEl?.remove()
    this.portalEl = null

    this.contentEl.classList.remove('cb-view-content')
    this.plugin.unregisterActiveView(this)
  }

  private bindWindowListeners(win: Window | null): void {
    this.windowCleanup?.()
    this.windowCleanup = null
    if (!win) return

    const doc = win.document
    const onBlur = (event: Event) => {
      this.plugin.handleWindowBlur(event)
    }
    const onVisibilityChange = () => {
      if (doc.hidden) {
        this.plugin.handleWindowBlur()
      }
    }

    win.addEventListener('blur', onBlur)
    doc.addEventListener('visibilitychange', onVisibilityChange)
    this.windowCleanup = () => {
      win.removeEventListener('blur', onBlur)
      doc.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }

  private render(): void {
    if (!this.root) return
    const registerEscapeHandler = (handler: () => boolean): (() => void) => {
      const keymap: unknown = Reflect.get(this.app, 'keymap')
      if (!isRecord(keymap)) {
        return () => {}
      }
      const pushScope = keymap['pushScope']
      const popScope = keymap['popScope']
      if (!isCallable(pushScope) || !isCallable(popScope)) {
        return () => {}
      }
      const scope = new Scope()
      const ref: KeymapEventHandler = scope.register([], 'Escape', (evt) => {
        const doc = this.hostEl?.ownerDocument ?? this.contentEl.ownerDocument
        const rawTarget: unknown = evt?.target
        if (typeof rawTarget === 'object' && rawTarget !== null && 'ownerDocument' in rawTarget) {
          if (rawTarget.ownerDocument !== doc) {
            return undefined
          }
          if (
            rawTarget !== doc.body &&
            rawTarget !== doc.documentElement &&
            'nodeType' in rawTarget &&
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion
            !this.hostEl?.contains(rawTarget as Node) &&
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion
            !this.portalEl?.contains(rawTarget as Node)
          ) {
            return undefined
          }
        }
        const active = doc.activeElement
        if (
          active &&
          active !== doc.body &&
          active !== doc.documentElement &&
          !this.hostEl?.contains(active) &&
          !this.portalEl?.contains(active)
        ) {
          return undefined
        }
        return handler() ? false : undefined
      })
      Reflect.apply(pushScope, keymap, [scope])
      return () => {
        scope.unregister(ref)
        Reflect.apply(popScope, keymap, [scope])
      }
    }

    this.root.render(
      createElement(
        I18nextProvider,
        { i18n: this.plugin.i18n },
        createElement(Workbench, {
          store: this.plugin.store,
          portalContainer: this.portalEl,
          actions: this.plugin.createWorkbenchActions(),
          registerEscapeHandler,
          onLockSession: () => {
            this.plugin.lockViewingSession()
          },
          onOpenSettings: () => {
            this.plugin.openSettings()
          }
        })
      )
    )
  }
}

export default class CabinetPlugin extends Plugin {
  private readonly handledBlurs = new WeakSet<Event>()
  private readonly activeViews = new Set<CabinetWorkbenchView>()
  private readonly paneListeners = new Set<() => void>()
  private readonly writeQueue = createWriteQueue((epoch) => this.verifyWriteFormat(epoch))
  private readonly vaultIO = createObsidianVaultIO(this.app.vault)
  private startupData: PluginStartupData = { activeDirectory: null, knownVaultKeys: {} }
  private unsubscribeProtection: (() => void) | null = null
  private unsubscribeStoreLanguage: (() => void) | null = null
  private i18nLanguageListener: (() => void) | null = null
  private ribbonEl: HTMLElement | null = null
  private openWorkbenchCommand: Command | null = null
  private inFlightSettingsWriteCount = 0
  private inFlightSchemaWriteCount = 0
  private inFlightViewsWriteCount = 0
  private readonly inFlightRecordPaths = new Map<string, number>()
  private readonly pendingReconcileRecordPaths = new Set<string>()
  private readonly recordRefreshSeqByPath = new Map<string, number>()
  private settingsRefreshSeq = 0
  private schemaRefreshSeq = 0
  private schemaPending = false
  private recordRevision = 0
  private lastRecordChange = ''
  private viewsRefreshSeq = 0
  private settingsDirtyDuringWrite = false
  private schemaDirtyDuringWrite = false
  private viewsDirtyDuringWrite = false
  private preflight: { dirPath: string; dirty: boolean } | null = null
  private settingsPending = false
  private settingsError: string | null = null
  private pendingLoadEvents: PendingLoadEvents | null = null
  private lastSyncedProtDirEpoch = -1
  private lastSyncedProtSessionEpoch = -1
  private isUnloaded = false

  readonly i18n = createCabinetI18n(resolveDisplayLanguage(null, readObsidianHostLanguage()))
  readonly store = createCabinetStore()
  readonly protection = createProtectionSession({
    canAccessSecrets: () =>
      !this.isUnloaded &&
      this.store.getState().status === 'ready' &&
      !this.settingsPending &&
      this.settingsError === null
  })
  readonly systemAuth: SystemAuthProvider = createPlatformSystemAuthProvider({
    getLanguage: () => getCurrentDisplayLanguage(this.i18n)
  })

  override onload(): void {
    this.isUnloaded = false
    this.syncDisplayLanguage()

    this.unsubscribeProtection?.()
    this.unsubscribeProtection = this.protection.subscribe((protState) => {
      this.syncProtectionFlagsFromSession(protState)
    })

    this.unsubscribeStoreLanguage?.()
    this.unsubscribeStoreLanguage = this.store.subscribe((next, prev) => {
      if (
        next.directoryPath !== prev.directoryPath ||
        next.status !== prev.status ||
        next.settings?.language !== prev.settings?.language
      ) {
        this.syncDisplayLanguage()
      }
    })

    if (typeof addIcon === 'function') {
      addIcon(CABINET_ICON_ID, CABINET_OBSIDIAN_ICON_SVG)
    }
    this.registerView(CABINET_VIEW_TYPE, (leaf) => new CabinetWorkbenchView(leaf, this))
    const openLabel = this.i18n.t('commands.openWorkbench')
    this.ribbonEl = this.addRibbonIcon(CABINET_ICON_ID, openLabel, () => {
      void this.openWorkbench()
    })
    this.registerOpenWorkbenchCommand(openLabel)

    if (this.i18nLanguageListener) {
      this.i18n.off('languageChanged', this.i18nLanguageListener)
    }
    this.i18nLanguageListener = () => {
      this.updateNativeUiStrings()
    }
    this.i18n.on('languageChanged', this.i18nLanguageListener)

    if (typeof this.addSettingTab === 'function') {
      this.addSettingTab(new CabinetSettingTab(this.app, this, this.createSettingsController()))
    }

    this.registerVaultWatchers()
    void this.restoreStartupDirectory()
  }

  override onunload(): void {
    this.isUnloaded = true
    this.writeQueue.advanceEpoch()
    this.resetSyncTracking()
    this.unsubscribeProtection?.()
    this.unsubscribeProtection = null
    this.unsubscribeStoreLanguage?.()
    this.unsubscribeStoreLanguage = null
    if (this.i18nLanguageListener) {
      this.i18n.off('languageChanged', this.i18nLanguageListener)
      this.i18nLanguageListener = null
    }
    this.ribbonEl = null
    this.openWorkbenchCommand = null
    this.protection.clearDirectory()

    const views = [...this.activeViews]
    for (const view of views) {
      view.cleanup()
    }
    this.activeViews.clear()
    this.paneListeners.clear()
  }

  refreshHostLanguage(): void {
    this.syncDisplayLanguage()
  }

  private syncDisplayLanguage(): void {
    const state = this.store.getState()
    const preference: DirectoryLanguage | null =
      state.status === 'ready' && state.settings !== null ? state.settings.language : null
    const desired = resolveDisplayLanguage(preference, readObsidianHostLanguage())
    if (getCurrentDisplayLanguage(this.i18n) !== desired) {
      void this.i18n.changeLanguage(desired)
    }
  }

  private registerOpenWorkbenchCommand(label: string): void {
    this.openWorkbenchCommand = this.addCommand({
      id: 'open-workbench',
      name: label,
      callback: () => {
        void this.openWorkbench()
      }
    })
  }

  private updateNativeUiStrings(): void {
    if (this.isUnloaded) return
    const label = this.i18n.t('commands.openWorkbench')
    if (this.ribbonEl) {
      this.ribbonEl.setAttribute('aria-label', label)
      if (typeof setTooltip === 'function') {
        setTooltip(this.ribbonEl, label)
      }
    }
    if (typeof this.removeCommand === 'function') {
      this.removeCommand('open-workbench')
      this.registerOpenWorkbenchCommand(label)
    } else if (this.openWorkbenchCommand) {
      this.openWorkbenchCommand.name = label
    }
  }

  async openWorkbench(): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(CABINET_VIEW_TYPE)[0]
    const leaf = existing ?? this.app.workspace.getLeaf('tab')
    if (!existing) {
      await leaf.setViewState({ type: CABINET_VIEW_TYPE, active: true })
    }
    await this.app.workspace.revealLeaf(leaf)
  }

  openSettings(): void {
    const appSetting: unknown = Reflect.get(this.app, 'setting')
    if (!isRecord(appSetting)) return
    const open = appSetting['open']
    const openTabById = appSetting['openTabById']
    if (isCallable(open)) {
      Reflect.apply(open, appSetting, [])
    }
    if (isCallable(openTabById) && typeof this.manifest.id === 'string') {
      Reflect.apply(openTabById, appSetting, [this.manifest.id])
    }
  }

  handleWindowBlur(event?: Event): void {
    // Workbenches and Settings can share one native window and blur event.
    if (event) {
      if (this.handledBlurs.has(event)) return
      this.handledBlurs.add(event)
    }
    this.store.getState().notifyWindowBlur()
  }

  lockViewingSession(): void {
    this.protection.invalidateViewVerification()
    this.syncProtectionFlagsFromSession()
    this.store.getState().notifyWindowBlur()
  }

  getOpenWorkbenchCount(): number {
    return this.activeViews.size
  }

  subscribeOpenWorkbenches(fn: () => void): () => void {
    this.paneListeners.add(fn)
    return () => {
      this.paneListeners.delete(fn)
    }
  }

  registerActiveView(view: CabinetWorkbenchView): void {
    if (this.activeViews.has(view)) return
    this.activeViews.add(view)
    this.store.getState().setOpenPaneCount(this.activeViews.size)
    this.notifyPaneListeners()
  }

  unregisterActiveView(view: CabinetWorkbenchView): void {
    if (!this.activeViews.delete(view)) return
    this.store.getState().setOpenPaneCount(this.activeViews.size)
    if (this.activeViews.size === 0) {
      this.protection.invalidateViewVerification()
      this.syncProtectionFlagsFromSession()
    }
    this.notifyPaneListeners()
  }

  private resolveDeviceAuthStorage(): DeviceAuthStorage {
    const rawStorage: unknown = Reflect.get(this.app, 'secretStorage')
    if (isRecord(rawStorage)) {
      const getSecret = rawStorage['getSecret']
      const setSecret = rawStorage['setSecret']
      if (isCallable(getSecret) && isCallable(setSecret)) {
        return {
          getSecret(id: string): string | null {
            const result: unknown = Reflect.apply(getSecret, rawStorage, [id])
            return typeof result === 'string' ? result : null
          },
          setSecret(id: string, value: string): void {
            Reflect.apply(setSecret, rawStorage, [id, value])
          }
        }
      }
    }
    return {
      getSecret: () => null,
      setSecret: () => {
        throw new Error('SecretStorage is unavailable on this Obsidian host.')
      }
    }
  }

  private createSettingsController(): CabinetSettingsController {
    return {
      store: this.store,
      systemAuth: this.systemAuth,
      i18n: this.i18n,
      confirmDirectory: (rawPath) => this.confirmDirectory(rawPath),
      initializeDirectory: (rawPath, options) => this.initializeDirectory(rawPath, options),
      updateDirectoryLanguage: (nextLanguage) => this.updateDirectoryLanguage(nextLanguage),
      refreshHostLanguage: () => {
        this.refreshHostLanguage()
      },
      recoverDirectory: (recoveryCredential) => this.recoverDirectory(recoveryCredential),
      reverifyCredentialForUnsupportedOsDisable: (recoveryCredential) =>
        this.reverifyCredentialForUnsupportedOsDisable(recoveryCredential),
      dismissRecoveryPrompt: () => {
        this.store.getState().dismissRecoveryPrompt()
      },
      toggleRequireSystemAuth: (nextEnabled) => this.toggleRequireSystemAuth(nextEnabled),
      disableRequireSystemAuthAfterRecovery: () => this.disableRequireSystemAuthAfterRecovery(),
      keepRequireSystemAuthAfterRecovery: () => {
        this.protection.keepRequireSystemAuthAfterRecovery()
        this.syncProtectionFlagsFromSession()
      },
      revealRecoveryCredential: (isRequestStillValid, focus) =>
        this.revealRecoveryCredential(isRequestStillValid, focus),
      notifyWindowBlur: (event) => {
        this.handleWindowBlur(event)
      }
    }
  }

  private async restoreStartupDirectory(): Promise<void> {
    if (typeof this.loadData !== 'function') {
      return
    }
    let raw: unknown = null
    try {
      raw = await this.loadData()
    } catch {
      raw = null
    }
    if (this.isUnloaded) return
    this.startupData = parseStartupData(raw)
    if (this.startupData.activeDirectory === null) {
      return
    }
    await this.openConfiguredDirectory(this.startupData.activeDirectory)
  }

  private async persistStartupData(nextData: PluginStartupData): Promise<void> {
    this.startupData = nextData
    if (typeof this.saveData !== 'function') {
      return
    }
    await this.saveData({
      activeDirectory: nextData.activeDirectory,
      knownVaultKeys: { ...nextData.knownVaultKeys }
    })
  }

  async updateDirectoryLanguage(
    nextLanguage: DirectoryLanguage
  ): Promise<UpdateDirectoryLanguageResult> {
    const state = this.store.getState()
    if (
      state.status !== 'ready' ||
      state.directoryPath === null ||
      state.settings === null ||
      state.settingsRaw === null
    ) {
      return { ok: false, reason: 'no-directory' }
    }
    if (state.settings.language === nextLanguage) {
      return { ok: true, language: nextLanguage }
    }
    try {
      await this.persistDirectorySettings({ ...state.settings, language: nextLanguage })
      return { ok: true, language: nextLanguage }
    } catch (err) {
      if (err instanceof DirectorySettingsConflictError) {
        return { ok: false, reason: 'conflict' }
      }
      if (err instanceof WriteQueueCancelledError) {
        return { ok: false, reason: 'stale' }
      }
      return {
        ok: false,
        reason: 'persist-failed',
        ...(err instanceof Error && err.message ? { detail: err.message } : {})
      }
    }
  }

  private async inspectDirectoryCandidate(rawPath: string): Promise<DirectoryCandidateResult> {
    const normalized = normalizeDirectoryPath(rawPath)
    if (normalized === null) {
      return { kind: 'invalid-path' }
    }
    const knownKeyId = this.startupData.knownVaultKeys[normalized] ?? null
    return inspectDataDirectory(this.vaultIO, normalized, { knownKeyId })
  }

  private async confirmDirectory(rawPath: string): Promise<DirectoryCandidateResult> {
    const preflight = { dirPath: normalizeDirectoryPath(rawPath) ?? '', dirty: false }
    this.preflight = preflight
    try {
      const inspection = await this.inspectDirectoryCandidate(rawPath)
      if (inspection.kind !== 'cabinet-valid') return inspection
      if (this.isUnloaded || this.preflight !== preflight) {
        return {
          kind: 'corrupt-or-partial',
          rootDir: inspection.rootDir,
          reason: 'unreadable-directory',
          detail: 'Directory switch superseded.'
        }
      }
      const opened = await this.openConfiguredDirectory(inspection.rootDir, {
        preflightInspection: preflight.dirty ? undefined : inspection
      })
      return opened.result
    } finally {
      if (this.preflight === preflight) this.preflight = null
    }
  }

  private async initializeDirectory(
    rawPath: string,
    options?: { readonly includeStarterPresets?: boolean }
  ): Promise<InitializeDirectoryUiResult> {
    const normalized = normalizeDirectoryPath(rawPath)
    if (normalized === null) {
      return { ok: false, reason: 'invalid-path' }
    }
    const knownKeyId = this.startupData.knownVaultKeys[normalized] ?? null
    try {
      const result = await initializeDataDirectory(
        this.vaultIO,
        normalized,
        this.resolveDeviceAuthStorage(),
        {
          knownKeyId,
          includeStarterPresets: options?.includeStarterPresets ?? false,
          displayLanguage: getCurrentDisplayLanguage(this.i18n)
        }
      )
      const keyId = result.inspection.vaultKey.keyId
      await this.persistStartupData({
        activeDirectory: normalized,
        knownVaultKeys: {
          ...this.startupData.knownVaultKeys,
          [normalized]: keyId
        }
      })
      await this.openConfiguredDirectory(normalized)
      return { ok: true, rootDir: normalized }
    } catch (err) {
      if (err instanceof DirectoryInitError && err.reason === 'device-auth-failed') {
        return { ok: false, reason: 'device-auth-failed' }
      }
      return {
        ok: false,
        reason: 'init-failed',
        ...(err instanceof Error && err.message ? { detail: err.message } : {})
      }
    }
  }

  private async openConfiguredDirectory(
    rawPath: string,
    options?: {
      readonly preflightInspection?: Extract<
        DirectoryInspectionResult,
        { readonly kind: 'cabinet-valid' }
      >
    }
  ): Promise<
    | {
        readonly ok: true
        readonly result: Extract<DirectoryInspectionResult, { kind: 'cabinet-valid' }>
      }
    | { readonly ok: false; readonly result: DirectoryCandidateResult }
  > {
    const normalized = normalizeDirectoryPath(rawPath)
    if (normalized === null) {
      this.store.getState().setDirectoryError({
        directoryPath: rawPath,
        error: { code: 'invalid-path' }
      })
      return { ok: false, result: { kind: 'invalid-path' } }
    }

    const epoch = this.writeQueue.advanceEpoch()
    this.resetSyncTracking()
    const pendingEvents: PendingLoadEvents = {
      epoch,
      dirPath: normalized,
      vaultKeyDirty: false,
      settingsDirty: false,
      schemaDirty: false,
      viewsDirty: false,
      dirtyRecordPaths: new Set()
    }
    this.pendingLoadEvents = pendingEvents
    this.protection.clearDirectory()
    this.store.getState().setLoading(normalized)

    const knownKeyId = this.startupData.knownVaultKeys[normalized] ?? null
    let inspection: Awaited<ReturnType<typeof inspectDataDirectory>>
    if (options?.preflightInspection && options.preflightInspection.rootDir === normalized) {
      inspection = options.preflightInspection
    } else {
      try {
        inspection = await inspectDataDirectory(this.vaultIO, normalized, {
          knownKeyId,
          allowCorruptViewsFallback: true
        })
      } catch (err) {
        const detail = err instanceof Error && err.message ? err.message : undefined
        this.clearPendingLoadIfEpoch(epoch)
        if (this.isUnloaded || this.writeQueue.getEpoch() !== epoch) {
          return {
            ok: false,
            result: {
              kind: 'corrupt-or-partial',
              rootDir: normalized,
              reason: 'unreadable-directory',
              ...(detail ? { detail } : {})
            }
          }
        }
        this.store.getState().setDirectoryError({
          directoryPath: normalized,
          error: {
            code: 'inspect-failed',
            ...(detail ? { detail } : {})
          }
        })
        return {
          ok: false,
          result: {
            kind: 'corrupt-or-partial',
            rootDir: normalized,
            reason: 'unreadable-directory',
            ...(detail ? { detail } : {})
          }
        }
      }
    }

    if (this.isUnloaded || this.writeQueue.getEpoch() !== epoch) {
      this.clearPendingLoadIfEpoch(epoch)
      return {
        ok: false,
        result: {
          kind: 'corrupt-or-partial',
          rootDir: normalized,
          reason: 'unreadable-directory',
          detail: 'Directory switch superseded.'
        }
      }
    }

    if (inspection.kind === 'corrupt-or-partial') {
      this.clearPendingLoadIfEpoch(epoch)
      this.store.getState().setDirectoryError({
        directoryPath: normalized,
        error: {
          code: inspection.reason,
          ...(inspection.detail ? { detail: inspection.detail } : {})
        }
      })
      return { ok: false, result: inspection }
    }

    if (inspection.kind === 'empty') {
      this.clearPendingLoadIfEpoch(epoch)
      this.store.getState().setDirectoryError({
        directoryPath: normalized,
        error: { code: 'empty-directory' }
      })
      return { ok: false, result: inspection }
    }

    const activeInspection = inspection
    const protectionResult = await this.protection.configureDirectory({
      directoryPath: normalized,
      vaultKey: activeInspection.vaultKey,
      requireSystemAuth: activeInspection.settings.requireSystemAuth,
      deviceAuth: this.resolveDeviceAuthStorage()
    })
    if (this.isUnloaded || this.writeQueue.getEpoch() !== epoch) {
      this.clearPendingLoadIfEpoch(epoch)
      return {
        ok: false,
        result: {
          kind: 'corrupt-or-partial',
          rootDir: normalized,
          reason: 'unreadable-directory',
          detail: 'Directory switch superseded.'
        }
      }
    }
    if (protectionResult.stale) {
      if (this.pendingLoadEvents?.epoch === epoch && pendingEvents.vaultKeyDirty) {
        return this.openConfiguredDirectory(normalized)
      }
      this.clearPendingLoadIfEpoch(epoch)
      return {
        ok: false,
        result: {
          kind: 'corrupt-or-partial',
          rootDir: normalized,
          reason: 'unreadable-directory',
          detail: 'Directory switch superseded.'
        }
      }
    }

    let records: Awaited<ReturnType<typeof loadDirectoryRecords>>
    let iconAssetsById: Readonly<Record<string, string>>
    try {
      ;[records, iconAssetsById] = await Promise.all([
        loadDirectoryRecords(
          this.vaultIO,
          normalized,
          activeInspection.schema,
          activeInspection.vaultKey.keyId
        ),
        loadDirectoryIconAssets(this.vaultIO, normalized)
      ])
    } catch (err) {
      const detail = err instanceof Error && err.message ? err.message : undefined
      this.clearPendingLoadIfEpoch(epoch)
      if (this.isUnloaded || this.writeQueue.getEpoch() !== epoch) {
        return {
          ok: false,
          result: {
            kind: 'corrupt-or-partial',
            rootDir: normalized,
            reason: 'unreadable-directory',
            ...(detail ? { detail } : {})
          }
        }
      }
      this.store.getState().setDirectoryError({
        directoryPath: normalized,
        error: {
          code: 'load-records-failed',
          ...(detail ? { detail } : {})
        }
      })
      return {
        ok: false,
        result: {
          kind: 'corrupt-or-partial',
          rootDir: normalized,
          reason: 'unreadable-directory',
          ...(detail ? { detail } : {})
        }
      }
    }
    if (this.isUnloaded || this.writeQueue.getEpoch() !== epoch) {
      this.clearPendingLoadIfEpoch(epoch)
      return {
        ok: false,
        result: {
          kind: 'corrupt-or-partial',
          rootDir: normalized,
          reason: 'unreadable-directory',
          detail: 'Directory switch superseded.'
        }
      }
    }

    const dirPaths = directoryPaths(normalized)
    const initialRecords: FinalizedRecordsSummary = records
    const reconcile = {
      schema: activeInspection.schema,
      schemaRaw: activeInspection.schemaRaw,
      views: activeInspection.views,
      viewsRaw: activeInspection.viewsRaw,
      viewsCorruptDetail: activeInspection.viewsCorruptDetail ?? null,
      settings: activeInspection.settings,
      settingsRaw: activeInspection.settingsRaw,
      workingRecordsByPath: records.recordsByPath,
      workingSnapshotsByPath: records.snapshotsByPath,
      mutableRecordsByPath: null as Record<string, ParsedRecord> | null,
      mutableSnapshotsByPath: null as Record<string, RecordSnapshot> | null,
      unreadableByPath: null as Map<string, string> | null,
      viewsSyncError: null as string | null,
      recordSyncError: null as string | null,
      currentFinalized: initialRecords
    }

    const ensureMutableRecords = (): {
      recordsMap: Record<string, ParsedRecord>
      snapshotsMap: Record<string, RecordSnapshot>
      unreadableMap: Map<string, string>
    } => {
      if (reconcile.mutableRecordsByPath === null) {
        reconcile.mutableRecordsByPath = { ...reconcile.workingRecordsByPath }
        reconcile.workingRecordsByPath = reconcile.mutableRecordsByPath
      }
      if (reconcile.mutableSnapshotsByPath === null) {
        reconcile.mutableSnapshotsByPath = { ...reconcile.workingSnapshotsByPath }
        reconcile.workingSnapshotsByPath = reconcile.mutableSnapshotsByPath
      }
      if (reconcile.unreadableByPath === null) {
        reconcile.unreadableByPath = new Map(records.unreadablePaths.map((u) => [u.path, u.error]))
      }
      return {
        recordsMap: reconcile.mutableRecordsByPath,
        snapshotsMap: reconcile.mutableSnapshotsByPath,
        unreadableMap: reconcile.unreadableByPath
      }
    }

    const supersededResult = {
      ok: false as const,
      result: {
        kind: 'corrupt-or-partial' as const,
        rootDir: normalized,
        reason: 'unreadable-directory' as const,
        detail: 'Directory switch superseded.'
      }
    }

    const failConfigError = (
      reason: 'unreadable-config' | 'invalid-settings' | 'invalid-schema' | 'unsupported-version',
      detail: string
    ) => {
      this.clearPendingLoadIfEpoch(epoch)
      this.protection.clearDirectory()
      this.store.getState().setDirectoryError({
        directoryPath: normalized,
        error: { code: reason, detail }
      })
      return {
        ok: false as const,
        result: {
          kind: 'corrupt-or-partial' as const,
          rootDir: normalized,
          reason,
          detail
        }
      }
    }

    const hasPendingLoadEvents = (): boolean =>
      pendingEvents.vaultKeyDirty ||
      pendingEvents.settingsDirty ||
      pendingEvents.schemaDirty ||
      pendingEvents.viewsDirty ||
      pendingEvents.dirtyRecordPaths.size > 0

    type DrainOutcome =
      | { readonly kind: 'ok' }
      | { readonly kind: 'restart' }
      | {
          readonly kind: 'abort'
          readonly outcome: {
            readonly ok: false
            readonly result: DirectoryCandidateResult
          }
        }

    const drainPendingEvents = async (needFinalizeSoFar = false): Promise<DrainOutcome> => {
      if (!hasPendingLoadEvents()) {
        if (needFinalizeSoFar) {
          reconcile.currentFinalized = finalizeLoadedRecords(
            reconcile.workingRecordsByPath,
            activeInspection.vaultKey.keyId
          )
          reconcile.workingRecordsByPath = reconcile.currentFinalized.recordsByPath
        }
        return { kind: 'ok' }
      }
      if (this.isUnloaded || this.writeQueue.getEpoch() !== epoch) {
        this.clearPendingLoadIfEpoch(epoch)
        return { kind: 'abort', outcome: supersededResult }
      }
      if (pendingEvents.vaultKeyDirty) {
        return { kind: 'restart' }
      }

      const shouldReadSettings = pendingEvents.settingsDirty
      const shouldReadSchema = pendingEvents.schemaDirty
      const shouldReadViews = pendingEvents.viewsDirty
      const dirtyPaths =
        pendingEvents.dirtyRecordPaths.size > 0 ? [...pendingEvents.dirtyRecordPaths] : []
      pendingEvents.settingsDirty = false
      pendingEvents.schemaDirty = false
      pendingEvents.viewsDirty = false
      pendingEvents.dirtyRecordPaths.clear()

      const [settingsRead, schemaRead, viewsRead, dirtyReads] = await Promise.all([
        shouldReadSettings ? this.readWithRetry(dirPaths.settingsPath) : Promise.resolve(null),
        shouldReadSchema ? this.readWithRetry(dirPaths.schemaPath) : Promise.resolve(null),
        shouldReadViews ? this.readWithRetry(dirPaths.viewsPath) : Promise.resolve(null),
        dirtyPaths.length > 0
          ? Promise.all(
              dirtyPaths.map(async (dirtyPath) => {
                const [readResult, stat] = await Promise.all([
                  this.readWithRetry(dirtyPath),
                  this.vaultIO.stat(dirtyPath).catch(() => null)
                ])
                return { dirtyPath, readResult, stat }
              })
            )
          : Promise.resolve([])
      ])

      if (this.isUnloaded || this.writeQueue.getEpoch() !== epoch) {
        this.clearPendingLoadIfEpoch(epoch)
        return { kind: 'abort', outcome: supersededResult }
      }
      if (pendingEvents.vaultKeyDirty) {
        return { kind: 'restart' }
      }

      let needFinalize = needFinalizeSoFar

      if (settingsRead !== null) {
        if (!settingsRead.ok) {
          return {
            kind: 'abort',
            outcome: failConfigError('unreadable-config', settingsRead.error)
          }
        }
        const parsedSettings = parseJsonConfig(
          settingsRead.content,
          parseDirectorySettings,
          '_config/settings.json'
        )
        if (!parsedSettings.ok) {
          const reason =
            parsedSettings.stage === 'version' ? 'unsupported-version' : 'invalid-settings'
          return {
            kind: 'abort',
            outcome: failConfigError(reason, formatConfigFailure(parsedSettings))
          }
        }
        if (settingsRead.content !== reconcile.settingsRaw) {
          if (reconcile.settings.requireSystemAuth !== parsedSettings.data.requireSystemAuth) {
            this.protection.syncRequireSystemAuth(parsedSettings.data.requireSystemAuth)
          }
          reconcile.settings = parsedSettings.data
          reconcile.settingsRaw = settingsRead.content
        }
      }

      if (schemaRead !== null) {
        if (!schemaRead.ok) {
          return {
            kind: 'abort',
            outcome: failConfigError('unreadable-config', schemaRead.error)
          }
        }
        const parsedSchema = parseJsonConfig(
          schemaRead.content,
          parseSchemaConfig,
          '_config/schema.json'
        )
        if (!parsedSchema.ok) {
          const reason = parsedSchema.stage === 'version' ? 'unsupported-version' : 'invalid-schema'
          return {
            kind: 'abort',
            outcome: failConfigError(reason, formatConfigFailure(parsedSchema))
          }
        }
        if (schemaRead.content !== reconcile.schemaRaw) {
          reconcile.schema = parsedSchema.data
          reconcile.schemaRaw = schemaRead.content
          const { recordsMap, snapshotsMap } = ensureMutableRecords()
          for (const [path, snap] of Object.entries(snapshotsMap)) {
            const reparsed = parseRecordMarkdown(snap.rawContent, reconcile.schema, {
              path,
              ...(snap.mtime !== undefined ? { mtime: snap.mtime } : {})
            })
            recordsMap[path] = reparsed.record
            snapshotsMap[path] = reparsed.snapshot
          }
          needFinalize = true
        }
      }

      if (viewsRead !== null) {
        if (!viewsRead.ok) {
          reconcile.viewsSyncError = viewsRead.error
        } else {
          reconcile.viewsSyncError = null
          const parsedViews = parseJsonConfig(
            viewsRead.content,
            parseViewsConfig,
            '_config/views.json'
          )
          if (!parsedViews.ok) {
            if (parsedViews.stage === 'version') {
              return {
                kind: 'abort',
                outcome: failConfigError('unsupported-version', formatConfigFailure(parsedViews))
              }
            }
            const detail = formatConfigFailure(parsedViews)
            reconcile.views = { version: DATA_FORMAT.views.version, defaultView: 'all', views: [] }
            reconcile.viewsRaw = null
            reconcile.viewsCorruptDetail = detail
          } else {
            reconcile.views = parsedViews.data
            reconcile.viewsRaw = viewsRead.content
            reconcile.viewsCorruptDetail = null
          }
        }
      }

      if (dirtyReads.length > 0) {
        const { recordsMap, snapshotsMap, unreadableMap } = ensureMutableRecords()
        for (const { dirtyPath, readResult, stat } of dirtyReads) {
          if (!readResult.ok) {
            delete recordsMap[dirtyPath]
            delete snapshotsMap[dirtyPath]
            if (readResult.missing) {
              unreadableMap.delete(dirtyPath)
            } else {
              unreadableMap.set(dirtyPath, readResult.error)
              reconcile.recordSyncError = readResult.error
            }
            needFinalize = true
            continue
          }
          const parsed = parseRecordMarkdown(readResult.content, reconcile.schema, {
            path: dirtyPath,
            ...(stat !== null ? { mtime: stat.mtime } : {})
          })
          recordsMap[dirtyPath] = parsed.record
          snapshotsMap[dirtyPath] = parsed.snapshot
          unreadableMap.delete(dirtyPath)
          needFinalize = true
        }
      }

      return drainPendingEvents(needFinalize)
    }

    // Recheck after every await. No event may slip between the last drain and publishing ready.
    while (!this.isUnloaded && this.writeQueue.getEpoch() === epoch) {
      if (hasPendingLoadEvents()) {
        // oxlint-disable-next-line no-await-in-loop -- events received during a read must be drained in order
        const outcome = await drainPendingEvents()
        if (outcome.kind === 'abort') return outcome.outcome
        if (outcome.kind === 'restart' && this.writeQueue.getEpoch() === epoch) {
          return this.openConfiguredDirectory(normalized)
        }
        continue
      }
      if (reconcile.currentFinalized.versionError) {
        return failConfigError('unsupported-version', reconcile.currentFinalized.versionError)
      }
      if (
        reconcile.currentFinalized.mismatchedKeyPaths.length > 0 ||
        (this.startupData.activeDirectory === normalized &&
          this.startupData.knownVaultKeys[normalized] === activeInspection.vaultKey.keyId)
      )
        break
      // oxlint-disable-next-line no-await-in-loop -- saving the startup directory may itself receive vault events
      await this.persistStartupData({
        activeDirectory: normalized,
        knownVaultKeys: {
          ...this.startupData.knownVaultKeys,
          [normalized]: activeInspection.vaultKey.keyId
        }
      })
    }
    this.clearPendingLoadIfEpoch(epoch)
    if (this.isUnloaded || this.writeQueue.getEpoch() !== epoch) return supersededResult
    const hasKeyMismatch = reconcile.currentFinalized.mismatchedKeyPaths.length > 0
    if (hasKeyMismatch) this.protection.handleExternalVaultKeyChange()
    const protState = this.protection.getState()
    this.lastSyncedProtDirEpoch = protState.directoryEpoch
    this.lastSyncedProtSessionEpoch = protState.sessionEpoch
    const unreadableRecordPaths =
      reconcile.unreadableByPath !== null
        ? [...reconcile.unreadableByPath.keys()].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))
        : records.unreadablePaths.map((u) => u.path)
    const syncError = reconcile.viewsSyncError ?? reconcile.recordSyncError
    this.store.getState().setDirectoryLoaded({
      directoryPath: normalized,
      schema: reconcile.schema,
      schemaRaw: reconcile.schemaRaw,
      views: reconcile.views,
      viewsRaw: reconcile.viewsRaw,
      viewsCorruptDetail: reconcile.viewsCorruptDetail,
      settings: reconcile.settings,
      settingsRaw: reconcile.settingsRaw,
      vaultKeyMeta: {
        keyId: activeInspection.vaultKey.keyId,
        mtime: activeInspection.vaultKeyMtime
      },
      recordsByPath: reconcile.currentFinalized.recordsByPath,
      snapshotsByPath: reconcile.workingSnapshotsByPath,
      iconAssetsById,
      hasEncryptedData: reconcile.currentFinalized.hasEncryptedData,
      keyMismatchPaths: reconcile.currentFinalized.mismatchedKeyPaths,
      unreadableRecordPaths,
      syncError,
      deviceAuthorized: hasKeyMismatch ? false : protState.deviceAuthorized,
      viewVerified: hasKeyMismatch ? false : protState.viewVerified,
      needsRecoveryPrompt: hasKeyMismatch ? false : protState.needsRecoveryPrompt,
      unsupportedOsRecoveryEligible: hasKeyMismatch
        ? false
        : protState.unsupportedOsRecoveryEligible,
      protectionEpoch: this.store.getState().protectionEpoch + 1
    })
    return {
      ok: true,
      result: {
        kind: 'cabinet-valid',
        rootDir: normalized,
        vaultKey: activeInspection.vaultKey,
        vaultKeyMtime: activeInspection.vaultKeyMtime,
        settings: reconcile.settings,
        settingsRaw: reconcile.settingsRaw,
        schema: reconcile.schema,
        schemaRaw: reconcile.schemaRaw,
        views: reconcile.views,
        viewsRaw: reconcile.viewsRaw,
        ...(reconcile.viewsCorruptDetail !== null
          ? { viewsCorruptDetail: reconcile.viewsCorruptDetail }
          : {})
      }
    }
  }

  private async recoverDirectory(recoveryCredential: string) {
    const result = await this.protection.recoverWithCredential(
      recoveryCredential,
      this.resolveDeviceAuthStorage(),
      this.systemAuth
    )
    this.syncProtectionFlagsFromSession()
    return result
  }

  private async reverifyCredentialForUnsupportedOsDisable(recoveryCredential: string) {
    const result = await this.protection.reverifyCredentialForUnsupportedOsDisable(
      recoveryCredential,
      this.resolveDeviceAuthStorage(),
      this.systemAuth
    )
    this.syncProtectionFlagsFromSession()
    return result
  }

  private async persistDirectorySettings(nextSettings: DirectorySettings): Promise<void> {
    const state = this.store.getState()
    if (
      state.status !== 'ready' ||
      !state.directoryPath ||
      !state.settings ||
      state.settingsRaw === null
    ) {
      throw new Error('No Cabinet directory is mounted.')
    }
    if (this.settingsError || this.settingsPending) throw new DirectorySettingsConflictError()
    const dirPath = state.directoryPath
    const expectedRaw = state.settingsRaw
    const weakening = state.settings.requireSystemAuth && !nextSettings.requireSystemAuth
    const epoch = this.writeQueue.getEpoch()
    const policySession = this.protection.getState()
    this.inFlightSettingsWriteCount += 1
    try {
      const nextRaw = await this.writeQueue.enqueue(epoch, () =>
        saveDirectorySettings(this.vaultIO, dirPath, nextSettings, expectedRaw, () => {
          assertQueueEpoch(this.writeQueue, epoch)
          const current = this.protection.getState()
          if (
            current.directoryEpoch !== policySession.directoryEpoch ||
            (weakening && current.sessionEpoch !== policySession.sessionEpoch)
          ) {
            throw new DirectorySettingsConflictError()
          }
        })
      )
      assertQueueEpoch(this.writeQueue, epoch)
      // Closing a pane invalidates the initiating request, never the committed policy.
      this.protection.syncRequireSystemAuth(nextSettings.requireSystemAuth)
      this.store.getState().setSettings(nextSettings, nextRaw)
    } finally {
      this.inFlightSettingsWriteCount -= 1
      if (this.inFlightSettingsWriteCount === 0 && this.settingsDirtyDuringWrite) {
        this.settingsDirtyDuringWrite = false
        const currentDir = this.store.getState().directoryPath
        if (currentDir) await this.refreshSettingsFromDisk(currentDir)
      }
    }
    assertQueueEpoch(this.writeQueue, epoch)
    if (
      this.settingsError ||
      this.store.getState().settings?.requireSystemAuth !== nextSettings.requireSystemAuth
    ) {
      throw new DirectorySettingsConflictError()
    }
  }

  private persistRequireSystemAuth(enabled: boolean): Promise<void> {
    const { settings } = this.store.getState()
    if (!settings) throw new DirectorySettingsConflictError()
    return this.persistDirectorySettings({ ...settings, requireSystemAuth: enabled })
  }

  private async toggleRequireSystemAuth(nextEnabled: boolean) {
    const result = await this.protection.toggleRequireSystemAuth(
      nextEnabled,
      this.systemAuth,
      (enabled) => this.persistRequireSystemAuth(enabled)
    )
    this.syncProtectionFlagsFromSession()
    return result
  }

  private async disableRequireSystemAuthAfterRecovery() {
    const result = await this.protection.disableRequireSystemAuthAfterRecovery(
      (enabled) => this.persistRequireSystemAuth(enabled),
      this.systemAuth
    )
    this.syncProtectionFlagsFromSession()
    return result
  }

  private revealRecoveryCredential(isRequestStillValid?: () => boolean, focus?: AuthFocus) {
    return this.protection.getRecoveryCredentialForAuthorizedDisplay(
      this.resolveDeviceAuthStorage(),
      withAuthFocus(this.systemAuth, focus),
      () => !this.isUnloaded && (!isRequestStillValid || isRequestStillValid())
    )
  }

  private syncProtectionFlagsFromSession(protState = this.protection.getState()): void {
    const storeState = this.store.getState()
    if (storeState.status === 'ready' && storeState.directoryPath === protState.directoryPath) {
      const epochChanged =
        protState.directoryEpoch !== this.lastSyncedProtDirEpoch ||
        protState.sessionEpoch !== this.lastSyncedProtSessionEpoch
      this.lastSyncedProtDirEpoch = protState.directoryEpoch
      this.lastSyncedProtSessionEpoch = protState.sessionEpoch
      storeState.setProtectionFlags({
        deviceAuthorized: protState.deviceAuthorized,
        viewVerified: protState.viewVerified,
        needsRecoveryPrompt: protState.needsRecoveryPrompt,
        unsupportedOsRecoveryEligible: protState.unsupportedOsRecoveryEligible,
        ...(epochChanged ? { protectionEpoch: storeState.protectionEpoch + 1 } : {})
      })
    }
  }

  private captureRecordScanGuard(): () => void {
    const revision = this.recordRevision
    return () => {
      if (this.recordRevision !== revision) {
        throw new DirectorySchemaConflictError(
          `Record changed during reference scan: ${this.lastRecordChange}. Check references again.`
        )
      }
    }
  }

  private recordWriteGuard(schema: SchemaConfig, sensitive: boolean, path?: string): () => void {
    const { directoryEpoch, sessionEpoch, keyId } = this.protection.getState()
    const schemaSeq = this.schemaRefreshSeq
    return () => {
      const state = this.store.getState()
      if (
        state.status !== 'ready' ||
        state.schema !== schema ||
        this.schemaPending ||
        this.schemaRefreshSeq !== schemaSeq
      ) {
        throw new RecordConflictError(
          'Directory schema changed during write. Review the current field policies.'
        )
      }
      if (path && this.pendingReconcileRecordPaths.has(path))
        throw new StaleNoteError('content-changed')
      if (!sensitive) return
      const current = this.protection.getState()
      if (
        !current.deviceAuthorized ||
        !state.deviceAuthorized ||
        state.keyMismatchPaths.length ||
        current.directoryEpoch !== directoryEpoch ||
        current.sessionEpoch !== sessionEpoch ||
        current.keyId !== keyId ||
        state.vaultKeyMeta?.keyId !== keyId ||
        this.settingsError ||
        this.settingsPending
      ) {
        throw new ProtectionError('Authorization changed before saving.', 'stale')
      }
    }
  }

  private buildSchemaPolicyCheck(
    rootDir: string,
    schema: SchemaConfig,
    templateId: string,
    fieldIds: readonly string[],
    existingRecord?: ParsedRecord
  ): SchemaPolicyCheck {
    const fieldPolicies: Record<string, ExpectedFieldPolicy> = {}
    for (const fieldId of fieldIds) {
      if (!Object.hasOwn(schema.fields, fieldId)) continue
      const captured = captureFieldPolicy(schema, templateId, fieldId, existingRecord)
      const property = schema.fields[fieldId]?.property
      fieldPolicies[fieldId] = {
        kind: captured.kind,
        protection: captured.protection,
        inTemplate: captured.inTemplate,
        ...(captured.protection === 'public' && property !== undefined ? { property } : {})
      }
    }
    return {
      rootDir,
      expectedTemplateId: templateId,
      fieldPolicies
    }
  }

  createWorkbenchActions(): Omit<WorkbenchActions, 'saveSchema' | 'saveViews'> & {
    readonly saveSchema: (
      nextSchema: SchemaConfig,
      options?: SaveSchemaOptions
    ) => Promise<WorkbenchActionResult>
    readonly saveViews: (
      nextViews: ViewsConfig,
      options?: { readonly expectedViewsRaw?: string }
    ) => Promise<WorkbenchActionResult<string>>
    readonly updateViewTableLayout: (
      viewId: string,
      target: ViewLayoutTarget,
      patch: TableLayoutPatch
    ) => Promise<WorkbenchActionResult>
  } {
    return {
      saveSchema: (nextSchema, options) => this.saveSchema(nextSchema, options),
      saveViews: (nextViews, options) => this.saveViews(nextViews, options),
      updateViewTableLayout: (viewId, target, patch) => this.patchView(viewId, { target, patch }),
      appendViewTemplate: (viewId, templateId) => this.patchView(viewId, { templateId }),
      createRecord: (submission) => this.createRecord(submission),
      updateRecord: (recordPath, snapshot, submission) =>
        this.updateRecord(recordPath, snapshot, submission),
      deleteRecord: (recordPath, snapshot, expectedDirectoryPath) =>
        this.deleteRecord(recordPath, snapshot, expectedDirectoryPath),
      encryptPendingField: (baseline, isRequestStillValid, focus) =>
        this.encryptPendingField(baseline, isRequestStillValid, focus),
      decryptField: (recordPath, ctx, isRequestStillValid, focus) =>
        this.decryptField(recordPath, ctx, isRequestStillValid, focus),
      openRecordNote: (recordPath) => this.openRecordNote(recordPath),
      recheckDirectory: () => this.recheckDirectory(),
      openConfigFile: (relPath) => this.openConfigFile(relPath),
      applyStarterPresets: () => this.applyStarterPresets(),
      applyStarterViewsOnly: () => this.applyStarterViewsOnly(),
      importIconAsset: (bytes) => this.importIconAsset(bytes),
      deleteSharedField: (fieldId) => this.deleteSharedField(fieldId),
      deleteTemplate: (templateId) => this.deleteTemplate(templateId)
    }
  }

  private mapWriteError(err: unknown): WorkbenchActionResult<never> {
    if (err instanceof StaleNoteError || err instanceof WriteQueueCancelledError) {
      return { ok: false, reason: 'stale' }
    }
    if (err instanceof ProtectionError) {
      if (err.code === 'stale') {
        return { ok: false, reason: 'stale' }
      }
      if (err.code === 'unauthorized') {
        return { ok: false, reason: 'unauthorized' }
      }
      return { ok: false, reason: 'persist-failed', detail: err.message }
    }
    if (err instanceof DirectorySchemaConflictError) {
      return { ok: false, reason: 'conflict', detail: err.message }
    }
    if (err instanceof DirectoryViewsConflictError) {
      return { ok: false, reason: 'conflict', detail: err.message }
    }
    if (err instanceof DirectorySchemaLockError) {
      return { ok: false, reason: 'field-locked', detail: err.message }
    }
    if (err instanceof DirectoryReferenceInUseError) {
      return { ok: false, reason: 'in-use', detail: err.message }
    }
    if (err instanceof InvalidIconAssetError) {
      return { ok: false, reason: 'invalid-icon', detail: err.message }
    }
    if (err instanceof RecordConflictError) {
      return { ok: false, reason: 'conflict', detail: err.message }
    }
    if (err instanceof RecordCorruptError) {
      return { ok: false, reason: 'corrupt', detail: err.message }
    }
    return {
      ok: false,
      reason: 'persist-failed',
      ...(err instanceof Error && err.message ? { detail: err.message } : {})
    }
  }

  private async applyStarterPresets(): Promise<ApplyStarterPresetsResult> {
    const state = this.store.getState()
    if (
      state.status !== 'ready' ||
      state.directoryPath === null ||
      state.schema === null ||
      state.schemaRaw === null ||
      state.views === null ||
      state.viewsRaw === null
    ) {
      return { ok: false, reason: 'no-directory' }
    }
    if (state.viewsCorruptDetail !== null) {
      return { ok: false, reason: 'corrupt', detail: state.viewsCorruptDetail }
    }
    if (!isBlankDirectoryConfig(state.schema, state.views)) {
      return { ok: false, reason: 'conflict' }
    }
    const dirPath = state.directoryPath
    const expectedSchemaRaw = state.schemaRaw
    const expectedViewsRaw = state.viewsRaw
    const presets = buildStarterPresetConfigs(getCurrentDisplayLanguage(this.i18n))
    const epoch = this.writeQueue.getEpoch()
    this.inFlightSchemaWriteCount += 1
    this.inFlightViewsWriteCount += 1
    let savedSchemaRaw: string | null = null
    try {
      const outcome = await this.writeQueue.enqueue(epoch, async () => {
        const nextSchemaRaw = await saveDirectorySchema(
          this.vaultIO,
          dirPath,
          presets.schema,
          expectedSchemaRaw,
          () => assertQueueEpoch(this.writeQueue, epoch)
        )
        savedSchemaRaw = nextSchemaRaw
        assertQueueEpoch(this.writeQueue, epoch)
        const nextViewsRaw = await saveDirectoryViews(
          this.vaultIO,
          dirPath,
          presets.views,
          expectedViewsRaw,
          () => assertQueueEpoch(this.writeQueue, epoch)
        )
        return { nextSchemaRaw, nextViewsRaw }
      })
      if (
        this.isUnloaded ||
        this.writeQueue.getEpoch() !== epoch ||
        this.store.getState().directoryPath !== dirPath
      ) {
        return { ok: false, reason: 'stale' }
      }
      this.reparseAndSetSchema(presets.schema, outcome.nextSchemaRaw)
      this.store.getState().setViews(presets.views, outcome.nextViewsRaw)
      return { ok: true }
    } catch (err) {
      if (
        savedSchemaRaw !== null &&
        !this.isUnloaded &&
        this.writeQueue.getEpoch() === epoch &&
        this.store.getState().directoryPath === dirPath
      ) {
        this.reparseAndSetSchema(presets.schema, savedSchemaRaw)
        return {
          ...this.mapWriteError(err),
          partialSaved: { schema: true, views: false }
        }
      }
      return this.mapWriteError(err)
    } finally {
      this.inFlightSchemaWriteCount -= 1
      if (this.inFlightSchemaWriteCount === 0 && this.schemaDirtyDuringWrite) {
        this.schemaDirtyDuringWrite = false
        const currentDir = this.store.getState().directoryPath
        if (currentDir) void this.refreshSchemaFromDisk(currentDir)
      }
      this.inFlightViewsWriteCount -= 1
      if (this.inFlightViewsWriteCount === 0 && this.viewsDirtyDuringWrite) {
        this.viewsDirtyDuringWrite = false
        const currentDir = this.store.getState().directoryPath
        if (currentDir) void this.refreshViewsFromDisk(currentDir)
      }
    }
  }

  private async applyStarterViewsOnly(): Promise<WorkbenchActionResult> {
    const state = this.store.getState()
    if (state.status !== 'ready' || state.directoryPath === null || state.views === null) {
      return { ok: false, reason: 'no-directory' }
    }
    if (state.viewsCorruptDetail !== null || state.viewsRaw === null) {
      return {
        ok: false,
        reason: 'corrupt',
        detail: state.viewsCorruptDetail ?? 'views.json is invalid.'
      }
    }
    if (
      state.views.views.length > 0 ||
      (state.views.defaultView !== undefined && state.views.defaultView !== 'all')
    ) {
      return { ok: false, reason: 'conflict' }
    }
    const dirPath = state.directoryPath
    const expectedViewsRaw = state.viewsRaw
    const presets = buildStarterPresetConfigs(getCurrentDisplayLanguage(this.i18n))
    const epoch = this.writeQueue.getEpoch()
    this.inFlightViewsWriteCount += 1
    try {
      const savedViewsRaw = await this.writeQueue.enqueue(epoch, () =>
        saveDirectoryViews(this.vaultIO, dirPath, presets.views, expectedViewsRaw, () =>
          assertQueueEpoch(this.writeQueue, epoch)
        )
      )
      if (
        this.isUnloaded ||
        this.writeQueue.getEpoch() !== epoch ||
        this.store.getState().directoryPath !== dirPath
      ) {
        return { ok: false, reason: 'stale' }
      }
      this.store.getState().setViews(presets.views, savedViewsRaw)
      return { ok: true }
    } catch (err) {
      return this.mapWriteError(err)
    } finally {
      this.inFlightViewsWriteCount -= 1
      if (this.inFlightViewsWriteCount === 0 && this.viewsDirtyDuringWrite) {
        this.viewsDirtyDuringWrite = false
        const currentDir = this.store.getState().directoryPath
        if (currentDir) void this.refreshViewsFromDisk(currentDir)
      }
    }
  }

  private async saveViews(
    nextViews: ViewsConfig,
    options?: { readonly expectedViewsRaw?: string }
  ): Promise<WorkbenchActionResult<string>> {
    const state = this.store.getState()
    if (state.status !== 'ready' || state.directoryPath === null) {
      return { ok: false, reason: 'no-directory' }
    }
    if (state.viewsCorruptDetail !== null || state.viewsRaw === null) {
      return {
        ok: false,
        reason: 'corrupt',
        detail: state.viewsCorruptDetail ?? 'views.json is invalid.'
      }
    }
    const checked = parseViewsConfig(nextViews, '_config/views.json')
    if (!checked.ok) {
      return {
        ok: false,
        reason: 'validation',
        detail: checked.issues.map((issue) => `${issue.path}: ${issue.message}`).join('; ')
      }
    }
    const dirPath = state.directoryPath
    const expectedRaw = options?.expectedViewsRaw ?? state.viewsRaw
    const epoch = this.writeQueue.getEpoch()
    this.inFlightViewsWriteCount += 1
    let savedRaw: string
    try {
      savedRaw = await this.writeQueue.enqueue(epoch, () =>
        saveDirectoryViews(this.vaultIO, dirPath, checked.data, expectedRaw, () =>
          assertQueueEpoch(this.writeQueue, epoch)
        )
      )
    } catch (err) {
      return this.mapWriteError(err)
    } finally {
      this.inFlightViewsWriteCount -= 1
      if (this.inFlightViewsWriteCount === 0 && this.viewsDirtyDuringWrite) {
        this.viewsDirtyDuringWrite = false
        const currentDir = this.store.getState().directoryPath
        if (currentDir) void this.refreshViewsFromDisk(currentDir)
      }
    }
    if (
      this.isUnloaded ||
      this.writeQueue.getEpoch() !== epoch ||
      this.store.getState().directoryPath !== dirPath
    ) {
      return { ok: false, reason: 'stale' }
    }
    this.store.getState().setViews(checked.data, savedRaw)
    return { ok: true, data: savedRaw }
  }

  private async patchView(
    viewId: string,
    change: { target: ViewLayoutTarget; patch: TableLayoutPatch } | { templateId: string }
  ): Promise<WorkbenchActionResult> {
    const state = this.store.getState()
    if (state.status !== 'ready' || state.directoryPath === null) {
      return { ok: false, reason: 'no-directory' }
    }
    if (state.viewsCorruptDetail !== null || state.viewsRaw === null) {
      return {
        ok: false,
        reason: 'corrupt',
        detail: state.viewsCorruptDetail ?? 'views.json is invalid.'
      }
    }
    const dirPath = state.directoryPath
    const epoch = this.writeQueue.getEpoch()
    this.inFlightViewsWriteCount += 1
    let saved: { readonly views: ViewsConfig; readonly viewsRaw: string }
    try {
      const assertCurrent = () => {
        assertQueueEpoch(this.writeQueue, epoch)
        if (
          'templateId' in change &&
          !Object.hasOwn(this.store.getState().schema?.templates ?? {}, change.templateId)
        ) {
          throw new DirectorySchemaConflictError()
        }
      }
      saved = await this.writeQueue.enqueue(epoch, () =>
        'templateId' in change
          ? appendDirectoryViewTemplate(
              this.vaultIO,
              dirPath,
              viewId,
              change.templateId,
              assertCurrent
            )
          : patchDirectoryViewLayout(
              this.vaultIO,
              dirPath,
              viewId,
              change.target,
              change.patch,
              assertCurrent
            )
      )
    } catch (err) {
      return this.mapWriteError(err)
    } finally {
      this.inFlightViewsWriteCount -= 1
      if (this.inFlightViewsWriteCount === 0 && this.viewsDirtyDuringWrite) {
        this.viewsDirtyDuringWrite = false
        const currentDir = this.store.getState().directoryPath
        if (currentDir) void this.refreshViewsFromDisk(currentDir)
      }
    }
    if (
      this.isUnloaded ||
      this.writeQueue.getEpoch() !== epoch ||
      this.store.getState().directoryPath !== dirPath
    ) {
      return { ok: false, reason: 'stale' }
    }
    this.store.getState().setViews(saved.views, saved.viewsRaw)
    return { ok: true }
  }

  private async importIconAsset(
    bytes: Uint8Array
  ): Promise<
    | { readonly ok: true; readonly assetId: string; readonly dataUrl: string }
    | WorkbenchActionResult<never>
  > {
    const state = this.store.getState()
    if (state.status !== 'ready' || state.directoryPath === null) {
      return { ok: false, reason: 'no-directory' }
    }
    const dirPath = state.directoryPath
    const epoch = this.writeQueue.getEpoch()
    try {
      const imported = await importIconAssetInDirectory(
        this.vaultIO,
        this.writeQueue,
        epoch,
        dirPath,
        bytes
      )
      if (
        this.isUnloaded ||
        this.writeQueue.getEpoch() !== epoch ||
        this.store.getState().directoryPath !== dirPath
      ) {
        return { ok: false, reason: 'stale' }
      }
      this.store.getState().setIconAsset(imported.assetId, imported.dataUrl)
      return { ok: true, assetId: imported.assetId, dataUrl: imported.dataUrl }
    } catch (err) {
      return this.mapWriteError(err)
    }
  }

  private async deleteSharedField(fieldId: string): Promise<WorkbenchActionResult> {
    const state = this.store.getState()
    if (
      state.status !== 'ready' ||
      state.directoryPath === null ||
      state.schemaRaw === null ||
      state.vaultKeyMeta === null
    ) {
      return { ok: false, reason: 'no-directory' }
    }
    const dirPath = state.directoryPath
    const expectedRaw = state.schemaRaw
    const keyId = state.vaultKeyMeta.keyId
    const epoch = this.writeQueue.getEpoch()
    this.inFlightSchemaWriteCount += 1
    let result: { readonly schema: SchemaConfig; readonly schemaRaw: string }
    try {
      result = await deleteSharedFieldInDirectory(
        this.vaultIO,
        this.writeQueue,
        epoch,
        dirPath,
        fieldId,
        expectedRaw,
        keyId,
        () => this.captureRecordScanGuard()
      )
    } catch (err) {
      return this.mapWriteError(err)
    } finally {
      this.inFlightSchemaWriteCount -= 1
      if (this.inFlightSchemaWriteCount === 0 && this.schemaDirtyDuringWrite) {
        this.schemaDirtyDuringWrite = false
        const currentDir = this.store.getState().directoryPath
        if (currentDir) void this.refreshSchemaFromDisk(currentDir)
      }
    }
    if (
      this.isUnloaded ||
      this.writeQueue.getEpoch() !== epoch ||
      this.store.getState().directoryPath !== dirPath
    ) {
      return { ok: false, reason: 'stale' }
    }
    this.reparseAndSetSchema(result.schema, result.schemaRaw)
    return { ok: true }
  }

  private async deleteTemplate(templateId: string): Promise<WorkbenchActionResult> {
    const state = this.store.getState()
    if (
      state.status !== 'ready' ||
      state.directoryPath === null ||
      state.schemaRaw === null ||
      state.vaultKeyMeta === null
    ) {
      return { ok: false, reason: 'no-directory' }
    }
    const dirPath = state.directoryPath
    const expectedRaw = state.schemaRaw
    const keyId = state.vaultKeyMeta.keyId
    const epoch = this.writeQueue.getEpoch()
    this.inFlightSchemaWriteCount += 1
    let result: { readonly schema: SchemaConfig; readonly schemaRaw: string }
    try {
      result = await deleteTemplateInDirectory(
        this.vaultIO,
        this.writeQueue,
        epoch,
        dirPath,
        templateId,
        expectedRaw,
        keyId,
        () => this.captureRecordScanGuard()
      )
    } catch (err) {
      return this.mapWriteError(err)
    } finally {
      this.inFlightSchemaWriteCount -= 1
      if (this.inFlightSchemaWriteCount === 0 && this.schemaDirtyDuringWrite) {
        this.schemaDirtyDuringWrite = false
        const currentDir = this.store.getState().directoryPath
        if (currentDir) void this.refreshSchemaFromDisk(currentDir)
      }
    }
    if (
      this.isUnloaded ||
      this.writeQueue.getEpoch() !== epoch ||
      this.store.getState().directoryPath !== dirPath
    ) {
      return { ok: false, reason: 'stale' }
    }
    this.reparseAndSetSchema(result.schema, result.schemaRaw)
    return { ok: true }
  }

  private reparseAndSetSchema(nextSchema: SchemaConfig, savedRaw: string): void {
    const current = this.store.getState()
    const reparsedRecords: Record<string, ParsedRecord> = {}
    const reparsedSnapshots: Record<string, RecordSnapshot> = {}
    let hasEncryptedData = false
    for (const [path, snap] of Object.entries(current.snapshotsByPath)) {
      const parsed = parseRecordMarkdown(snap.rawContent, nextSchema, {
        path,
        ...(snap.mtime !== undefined ? { mtime: snap.mtime } : {})
      })
      reparsedRecords[path] = parsed.record
      reparsedSnapshots[path] = parsed.snapshot
      if (
        !hasEncryptedData &&
        (Object.values(parsed.record.fields).some((f) => f.encrypted !== undefined) ||
          parsed.record.localFields.some((l) => l.encrypted !== undefined))
      ) {
        hasEncryptedData = true
      }
    }

    current.setSchemaAndRecords({
      schema: nextSchema,
      schemaRaw: savedRaw,
      recordsByPath: reparsedRecords,
      snapshotsByPath: reparsedSnapshots,
      hasEncryptedData
    })
  }

  private async saveSchema(
    nextSchema: SchemaConfig,
    options?: SaveSchemaOptions
  ): Promise<WorkbenchActionResult> {
    const state = this.store.getState()
    if (state.status !== 'ready' || state.directoryPath === null || state.schemaRaw === null) {
      return { ok: false, reason: 'no-directory' }
    }
    const checked = parseSchemaConfig(nextSchema, '_config/schema.json')
    if (!checked.ok) {
      return {
        ok: false,
        reason: 'validation',
        detail: checked.issues.map((issue) => `${issue.path}: ${issue.message}`).join('; ')
      }
    }

    const dirPath = state.directoryPath
    const mergeOptions: SaveSchemaOptions = {
      ...options,
      baseSchemaRaw: options?.baseSchemaRaw ?? state.schemaRaw
    }
    const epoch = this.writeQueue.getEpoch()
    this.inFlightSchemaWriteCount += 1
    let saved: { readonly schema: SchemaConfig; readonly schemaRaw: string }
    try {
      saved = await this.writeQueue.enqueue(epoch, () =>
        saveDirectorySchemaWithMerge(this.vaultIO, dirPath, checked.data, mergeOptions, () =>
          assertQueueEpoch(this.writeQueue, epoch)
        )
      )
    } catch (err) {
      return this.mapWriteError(err)
    } finally {
      this.inFlightSchemaWriteCount -= 1
      if (this.inFlightSchemaWriteCount === 0 && this.schemaDirtyDuringWrite) {
        this.schemaDirtyDuringWrite = false
        const currentDir = this.store.getState().directoryPath
        if (currentDir) void this.refreshSchemaFromDisk(currentDir)
      }
    }

    if (
      this.isUnloaded ||
      this.writeQueue.getEpoch() !== epoch ||
      this.store.getState().directoryPath !== dirPath
    ) {
      return { ok: false, reason: 'stale' }
    }

    this.reparseAndSetSchema(saved.schema, saved.schemaRaw)
    return { ok: true }
  }

  private async createRecord(
    submission: CreateRecordSubmission
  ): Promise<WorkbenchActionResult<ParsedRecord>> {
    const state = this.store.getState()
    if (state.status !== 'ready' || state.directoryPath === null || state.schema === null) {
      return { ok: false, reason: 'no-directory' }
    }
    const needsEncryption =
      submission.pendingEncryptFields.length > 0 || submission.pendingEncryptLocalFields.length > 0
    if (needsEncryption && state.keyMismatchPaths.length > 0) {
      return { ok: false, reason: 'conflict', detail: 'Key mismatch detected.' }
    }
    if (needsEncryption && !state.deviceAuthorized) {
      return { ok: false, reason: 'unauthorized' }
    }

    const dirPath = state.directoryPath
    const schema = state.schema
    const epoch = this.writeQueue.getEpoch()
    const protState = this.protection.getState()
    const encryptBinding: EncryptFieldBinding | undefined =
      needsEncryption &&
      protState.directoryPath === dirPath &&
      protState.keyId !== null &&
      state.vaultKeyMeta !== null &&
      protState.keyId === state.vaultKeyMeta.keyId
        ? {
            directoryPath: dirPath,
            keyId: protState.keyId,
            directoryEpoch: protState.directoryEpoch
          }
        : undefined
    if (needsEncryption && !encryptBinding) {
      return { ok: false, reason: 'stale' }
    }
    const schemaPolicyCheck = this.buildSchemaPolicyCheck(dirPath, schema, submission.templateId, [
      ...Object.keys(submission.publicValues),
      ...submission.pendingEncryptFields.map((item) => item.fieldId)
    ])
    try {
      const created = await createRecordInDirectory(this.vaultIO, this.writeQueue, epoch, dirPath, {
        schema,
        templateId: submission.templateId,
        values: submission.publicValues,
        localFields: submission.publicLocalFields,
        schemaPolicyCheck,
        assertStillValid: this.recordWriteGuard(schema, needsEncryption),
        ...(encryptBinding
          ? {
              expectedKeyId: encryptBinding.keyId,
              prepareEncrypted: async (recordId: string) => {
                assertQueueEpoch(this.writeQueue, epoch)
                const encryptedEntries = await Promise.all(
                  submission.pendingEncryptFields.map(async (item) => {
                    const ciphertext = await this.protection.encryptField(
                      item.value,
                      { recordId, scope: 'field', targetId: item.fieldId },
                      item.kind,
                      encryptBinding
                    )
                    return [item.fieldId, ciphertext] as const
                  })
                )
                assertQueueEpoch(this.writeQueue, epoch)
                const encryptedValues: Record<string, string> = Object.fromEntries(encryptedEntries)
                const encryptedLocals = await Promise.all(
                  submission.pendingEncryptLocalFields.map(async (local) => {
                    const ciphertext = await this.protection.encryptField(
                      local.value,
                      { recordId, scope: 'local', targetId: local.id },
                      local.kind,
                      encryptBinding
                    )
                    return {
                      id: local.id,
                      name: local.name,
                      kind: local.kind,
                      encrypted: ciphertext
                    } satisfies LocalFieldEntry
                  })
                )
                assertQueueEpoch(this.writeQueue, epoch)
                return {
                  encryptedValues,
                  localFields: [...submission.publicLocalFields, ...encryptedLocals]
                }
              }
            }
          : {})
      })

      if (
        this.isUnloaded ||
        this.writeQueue.getEpoch() !== epoch ||
        this.store.getState().directoryPath !== dirPath
      ) {
        return { ok: false, reason: 'stale' }
      }
      this.store.getState().updateRecord(created.record, created.snapshot)
      return { ok: true, data: created.record }
    } catch (err) {
      return this.mapWriteError(err)
    }
  }

  private async updateRecord(
    recordPath: string,
    snapshot: RecordSnapshot,
    submission: EditRecordSubmission
  ): Promise<WorkbenchActionResult<ParsedRecord>> {
    const state = this.store.getState()
    if (state.status !== 'ready' || state.directoryPath === null || state.schema === null) {
      return { ok: false, reason: 'no-directory' }
    }
    const existingRecord = Object.hasOwn(state.recordsByPath, recordPath)
      ? state.recordsByPath[recordPath]
      : undefined
    if (snapshot.path !== recordPath) return { ok: false, reason: 'stale' }
    if (!existingRecord) {
      return { ok: false, reason: 'not-found' }
    }
    if (!isRecordWritable(existingRecord)) {
      return {
        ok: false,
        reason: 'corrupt',
        detail: 'Record is read-only due to invalid frontmatter, identity, or missing template.'
      }
    }
    if (!submission.hasChanges) {
      return { ok: true, data: existingRecord }
    }

    const needsEncryption =
      submission.pendingEncryptFieldOps.length > 0 || submission.pendingEncryptLocalOps.length > 0
    if (needsEncryption && state.keyMismatchPaths.length > 0) {
      return { ok: false, reason: 'conflict', detail: 'Key mismatch detected.' }
    }
    if (needsEncryption && !state.deviceAuthorized) {
      return { ok: false, reason: 'unauthorized' }
    }

    const dirPath = state.directoryPath
    const schema = state.schema
    const epoch = this.writeQueue.getEpoch()
    const protState = this.protection.getState()
    const encryptBinding: EncryptFieldBinding | undefined =
      needsEncryption &&
      protState.directoryPath === dirPath &&
      protState.keyId !== null &&
      state.vaultKeyMeta !== null &&
      protState.keyId === state.vaultKeyMeta.keyId
        ? {
            directoryPath: dirPath,
            keyId: protState.keyId,
            directoryEpoch: protState.directoryEpoch
          }
        : undefined
    if (needsEncryption && !encryptBinding) {
      return { ok: false, reason: 'stale' }
    }
    const assertStillValid = this.recordWriteGuard(schema, needsEncryption, recordPath)
    this.beginRecordWrite(recordPath)
    try {
      const fields: Record<string, NonNullable<RecordPatch['fields']>[string]> = {
        ...submission.publicFieldOps
      }
      const [encryptedFieldPairs, encryptedLocalOps] = await Promise.all([
        Promise.all(
          submission.pendingEncryptFieldOps.map(async (item) => {
            const ciphertext = await this.protection.encryptField(
              item.value,
              { recordId: snapshot.recordId, scope: 'field', targetId: item.fieldId },
              item.kind,
              encryptBinding
            )
            return [item.fieldId, ciphertext] as const
          })
        ),
        Promise.all(
          submission.pendingEncryptLocalOps.map(async (local) => {
            const ciphertext = await this.protection.encryptField(
              local.value,
              { recordId: snapshot.recordId, scope: 'local', targetId: local.id },
              local.kind,
              encryptBinding
            )
            return {
              op: 'upsert' as const,
              entry: {
                id: local.id,
                name: local.name,
                kind: local.kind,
                encrypted: ciphertext
              }
            } satisfies LocalFieldEditOp
          })
        )
      ])
      if (
        this.isUnloaded ||
        this.writeQueue.getEpoch() !== epoch ||
        this.store.getState().directoryPath !== dirPath
      ) {
        return { ok: false, reason: 'stale' }
      }
      for (const [fieldId, ciphertext] of encryptedFieldPairs) {
        fields[fieldId] = { op: 'set-encrypted', ciphertext }
      }
      const localOps: LocalFieldEditOp[] = [...submission.publicLocalOps, ...encryptedLocalOps]

      const patch: RecordPatch = {
        ...(Object.keys(fields).length > 0 ? { fields } : {}),
        ...(localOps.length > 0 ? { local: localOps } : {})
      }
      const schemaPolicyCheck = this.buildSchemaPolicyCheck(
        dirPath,
        schema,
        snapshot.templateId,
        [
          ...Object.keys(submission.publicFieldOps),
          ...submission.pendingEncryptFieldOps.map((item) => item.fieldId)
        ],
        existingRecord
      )

      const updated = await applyRecordPatchInDirectory(
        this.vaultIO,
        this.writeQueue,
        epoch,
        snapshot,
        schema,
        patch,
        schemaPolicyCheck,
        assertStillValid
      )
      if (
        this.isUnloaded ||
        this.writeQueue.getEpoch() !== epoch ||
        this.store.getState().directoryPath !== dirPath
      ) {
        return { ok: false, reason: 'stale' }
      }
      this.store.getState().updateRecord(updated.record, updated.snapshot)
      return { ok: true, data: updated.record }
    } catch (err) {
      return this.mapWriteError(err)
    } finally {
      this.endRecordWrite(dirPath, recordPath, epoch)
    }
  }

  private async deleteRecord(
    recordPath: string,
    snapshot: RecordSnapshot,
    expectedDirectoryPath: string
  ): Promise<WorkbenchActionResult> {
    const state = this.store.getState()
    if (state.status !== 'ready' || state.directoryPath === null || state.schema === null) {
      return { ok: false, reason: 'no-directory' }
    }
    if (state.directoryPath !== expectedDirectoryPath || snapshot.path !== recordPath) {
      return { ok: false, reason: 'stale' }
    }
    const existingRecord = Object.hasOwn(state.recordsByPath, recordPath)
      ? state.recordsByPath[recordPath]
      : undefined
    if (!existingRecord || !isRecordWritable(existingRecord)) {
      return {
        ok: false,
        reason: 'corrupt',
        detail: 'Record is read-only due to invalid frontmatter, identity, or missing template.'
      }
    }
    const dirPath = state.directoryPath
    const schema = state.schema
    const epoch = this.writeQueue.getEpoch()
    this.beginRecordWrite(recordPath)
    try {
      await deleteRecordInDirectory(
        this.vaultIO,
        this.writeQueue,
        epoch,
        snapshot,
        schema,
        dirPath,
        this.recordWriteGuard(schema, false, recordPath)
      )
      if (
        this.isUnloaded ||
        this.writeQueue.getEpoch() !== epoch ||
        this.store.getState().directoryPath !== dirPath
      ) {
        return { ok: false, reason: 'stale' }
      }
      this.store.getState().removeRecord(recordPath)
      return { ok: true }
    } catch (err) {
      return this.mapWriteError(err)
    } finally {
      this.endRecordWrite(dirPath, recordPath, epoch)
    }
  }

  private async encryptPendingField(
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
  ): Promise<WorkbenchActionResult<ParsedRecord>> {
    const state = this.store.getState()
    if (
      state.status !== 'ready' ||
      state.directoryPath === null ||
      state.schema === null ||
      state.settings === null
    ) {
      return { ok: false, reason: 'no-directory' }
    }
    if (
      state.directoryPath !== baseline.expectedDirectoryPath ||
      state.schemaRaw !== baseline.expectedSchemaRaw ||
      baseline.snapshot.path !== baseline.recordPath
    ) {
      return { ok: false, reason: 'stale' }
    }
    if (state.keyMismatchPaths.length > 0) {
      return { ok: false, reason: 'conflict', detail: 'Key mismatch detected.' }
    }
    if (!state.deviceAuthorized) {
      return { ok: false, reason: 'unauthorized' }
    }

    const dirPath = state.directoryPath
    const schema = state.schema
    const epoch = this.writeQueue.getEpoch()

    const baselineParsed = parseRecordMarkdown(baseline.snapshot.rawContent, schema, {
      path: baseline.recordPath,
      ...(baseline.snapshot.mtime !== undefined ? { mtime: baseline.snapshot.mtime } : {})
    })
    if (
      !validateRecordIdentity(baselineParsed.record).ok ||
      !isRecordWritable(baselineParsed.record)
    ) {
      return { ok: false, reason: 'corrupt' }
    }
    if (baselineParsed.record.templateId !== baseline.expectedTemplateId) {
      return { ok: false, reason: 'stale' }
    }
    const baselineStored = Object.hasOwn(baselineParsed.record.fields, baseline.fieldId)
      ? baselineParsed.record.fields[baseline.fieldId]
      : undefined
    if (
      computeFieldProtectionStatus(
        schema,
        baselineParsed.record.templateId,
        baseline.fieldId,
        baselineStored
      ) !== 'pending-encryption' ||
      baselineStored?.value === undefined ||
      !fieldValuesEqual(baselineStored.value, baseline.expectedValue)
    ) {
      return { ok: false, reason: 'conflict' }
    }

    if (state.settings.requireSystemAuth && !state.viewVerified) {
      const access = await this.protection.ensureViewAccess(
        withAuthFocus(this.systemAuth, focus),
        'view-secret',
        () => !this.isUnloaded && isRequestStillValid(),
        { persistWorkbenchSession: true }
      )
      this.syncProtectionFlagsFromSession()
      if (!access.ok) {
        return { ok: false, reason: access.reason }
      }
    }

    const afterAuth = this.store.getState()
    if (
      this.isUnloaded ||
      !isRequestStillValid() ||
      this.writeQueue.getEpoch() !== epoch ||
      afterAuth.status !== 'ready' ||
      afterAuth.directoryPath !== baseline.expectedDirectoryPath ||
      afterAuth.schemaRaw !== baseline.expectedSchemaRaw ||
      afterAuth.keyMismatchPaths.length > 0 ||
      !afterAuth.deviceAuthorized
    ) {
      return { ok: false, reason: 'stale' }
    }

    const latestSnap = afterAuth.snapshotsByPath[baseline.recordPath]
    if (!latestSnap || latestSnap.rawContent !== baseline.snapshot.rawContent) {
      return { ok: false, reason: 'stale' }
    }

    const fieldDef = Object.hasOwn(schema.fields, baseline.fieldId)
      ? schema.fields[baseline.fieldId]
      : undefined
    if (!fieldDef) return { ok: false, reason: 'stale' }
    const protState = this.protection.getState()
    if (
      protState.directoryPath !== dirPath ||
      protState.keyId === null ||
      afterAuth.vaultKeyMeta === null ||
      protState.keyId !== afterAuth.vaultKeyMeta.keyId
    ) {
      return { ok: false, reason: 'stale' }
    }
    const encryptBinding: EncryptFieldBinding = {
      directoryPath: dirPath,
      keyId: protState.keyId,
      directoryEpoch: protState.directoryEpoch
    }
    const assertStillValid = this.recordWriteGuard(schema, true, baseline.recordPath)
    this.beginRecordWrite(baseline.recordPath)
    try {
      const ciphertext = await this.protection.encryptField(
        baseline.expectedValue,
        {
          recordId: baseline.snapshot.recordId,
          scope: 'field',
          targetId: baseline.fieldId
        },
        fieldDef.kind,
        encryptBinding
      )
      if (
        this.isUnloaded ||
        this.writeQueue.getEpoch() !== epoch ||
        this.store.getState().directoryPath !== dirPath
      ) {
        return { ok: false, reason: 'stale' }
      }
      const patch = createSingleFieldEncryptPatch(baseline.fieldId, ciphertext)
      const schemaPolicyCheck = this.buildSchemaPolicyCheck(
        dirPath,
        schema,
        baseline.expectedTemplateId,
        [baseline.fieldId],
        baselineParsed.record
      )
      const updated = await applyRecordPatchInDirectory(
        this.vaultIO,
        this.writeQueue,
        epoch,
        baseline.snapshot,
        schema,
        patch,
        schemaPolicyCheck,
        assertStillValid
      )
      if (
        this.isUnloaded ||
        this.writeQueue.getEpoch() !== epoch ||
        this.store.getState().directoryPath !== dirPath
      ) {
        return { ok: false, reason: 'stale' }
      }
      this.store.getState().updateRecord(updated.record, updated.snapshot)
      return { ok: true, data: updated.record }
    } catch (err) {
      return this.mapWriteError(err)
    } finally {
      this.endRecordWrite(dirPath, baseline.recordPath, epoch)
    }
  }

  private async decryptField(
    recordPath: string,
    ctx: FieldCipherContext,
    isRequestStillValid: () => boolean,
    focus?: AuthFocus
  ): Promise<WorkbenchActionResult<FieldValue>> {
    const state = this.store.getState()
    if (state.status !== 'ready') {
      return { ok: false, reason: 'no-directory' }
    }
    if (state.keyMismatchPaths.length > 0) {
      return { ok: false, reason: 'conflict', detail: 'Key mismatch detected.' }
    }
    if (
      ctx.scope === 'field' &&
      (!state.schema || !Object.hasOwn(state.schema.fields, ctx.targetId))
    ) {
      return { ok: false, reason: 'conflict', detail: 'Field definition missing from schema.' }
    }
    const record = Object.hasOwn(state.recordsByPath, recordPath)
      ? state.recordsByPath[recordPath]
      : undefined
    if (!record) {
      return { ok: false, reason: 'not-found' }
    }
    const field = ctx.scope === 'field' ? record.fields[ctx.targetId] : undefined
    const local =
      ctx.scope === 'local'
        ? record.localFields.find((item) => item.id === ctx.targetId)
        : undefined
    const envelope = field?.state === 'encrypted' ? field.encrypted : local?.encrypted
    const expectedKind =
      ctx.scope === 'field' ? state.schema?.fields[ctx.targetId]?.kind : local?.kind
    if (!envelope || !expectedKind || record.recordId !== ctx.recordId) {
      return { ok: false, reason: 'not-found' }
    }

    const result = await this.protection.decryptField(
      envelope,
      { ...ctx, expectedKind },
      withAuthFocus(this.systemAuth, focus),
      () => {
        return !this.isUnloaded && isRequestStillValid()
      }
    )
    this.syncProtectionFlagsFromSession()
    if (!result.ok) {
      return {
        ok: false,
        reason: result.reason,
        ...(result.message ? { detail: result.message } : {})
      }
    }
    return { ok: true, data: result.value }
  }

  private async openRecordNote(recordPath: string): Promise<void> {
    const abstract = this.app.vault.getAbstractFileByPath(recordPath)
    if (abstract instanceof TFile) {
      const leaf = this.app.workspace.getLeaf('tab')
      await leaf.openFile(abstract)
      return
    }
    if (typeof this.app.workspace.openLinkText === 'function') {
      await this.app.workspace.openLinkText(recordPath, '', 'tab')
    }
  }

  private registerVaultWatchers(): void {
    if (typeof this.registerEvent !== 'function' || typeof this.app.vault.on !== 'function') {
      return
    }
    const handleEvent = (
      eventKind: 'create' | 'modify' | 'delete' | 'rename',
      file: TAbstractFile,
      oldPath?: string
    ) => {
      if (this.isUnloaded) return
      const path = file.path
      // The current directory must keep receiving events while a different target is inspected.
      const preflight = this.preflight
      if (preflight) {
        const config = preflight.dirPath + '/_config/'
        if (path.startsWith(config) || oldPath?.startsWith(config)) preflight.dirty = true
      }
      const pending = this.pendingLoadEvents
      if (pending !== null) {
        const pendingDir = pending.dirPath
        const touchesPending =
          isPathWithinDirectory(path, pendingDir) ||
          (typeof oldPath === 'string' && isPathWithinDirectory(oldPath, pendingDir))
        if (!touchesPending) return

        const vaultKeyPath = `${pendingDir}/_config/vault-key.md`
        if (path === vaultKeyPath || oldPath === vaultKeyPath) {
          pending.vaultKeyDirty = true
          this.protection.handleExternalVaultKeyChange()
          this.syncProtectionFlagsFromSession()
          return
        }

        const settingsPath = `${pendingDir}/_config/settings.json`
        if (path === settingsPath || oldPath === settingsPath) {
          pending.settingsDirty = true
          return
        }

        const schemaPath = `${pendingDir}/_config/schema.json`
        if (path === schemaPath || oldPath === schemaPath) {
          pending.schemaDirty = true
          return
        }

        const viewsPath = `${pendingDir}/_config/views.json`
        if (path === viewsPath || oldPath === viewsPath) {
          pending.viewsDirty = true
          return
        }

        if (isDirectRecordMarkdown(path, pendingDir)) {
          pending.dirtyRecordPaths.add(path)
        }
        if (typeof oldPath === 'string' && isDirectRecordMarkdown(oldPath, pendingDir)) {
          pending.dirtyRecordPaths.add(oldPath)
        }
        return
      }

      const activeDir = this.store.getState().directoryPath
      if (activeDir === null) return

      const touchesActive =
        isPathWithinDirectory(path, activeDir) ||
        (typeof oldPath === 'string' && isPathWithinDirectory(oldPath, activeDir))
      if (!touchesActive) return

      if (
        isDirectRecordMarkdown(path, activeDir) ||
        (oldPath && isDirectRecordMarkdown(oldPath, activeDir))
      ) {
        this.recordRevision += 1
        this.lastRecordChange = path
      }
      const vaultKeyPath = `${activeDir}/_config/vault-key.md`
      if (path === vaultKeyPath || oldPath === vaultKeyPath) {
        this.protection.handleExternalVaultKeyChange()
        this.syncProtectionFlagsFromSession()
        void this.openConfiguredDirectory(activeDir)
        return
      }

      const settingsPath = `${activeDir}/_config/settings.json`
      if (path === settingsPath || oldPath === settingsPath) {
        void this.refreshSettingsFromDisk(activeDir)
        return
      }

      const schemaPath = `${activeDir}/_config/schema.json`
      if (path === schemaPath || oldPath === schemaPath) {
        void this.refreshSchemaFromDisk(activeDir)
        return
      }

      const viewsPath = `${activeDir}/_config/views.json`
      if (path === viewsPath || oldPath === viewsPath) {
        void this.refreshViewsFromDisk(activeDir)
        return
      }

      if (
        isDirectRecordMarkdown(path, activeDir) ||
        (typeof oldPath === 'string' && isDirectRecordMarkdown(oldPath, activeDir))
      ) {
        void this.refreshSingleRecord(activeDir, eventKind, path, oldPath)
      }
    }

    this.registerEvent(
      this.app.vault.on('modify', (file) => {
        handleEvent('modify', file)
      })
    )
    this.registerEvent(
      this.app.vault.on('create', (file) => {
        handleEvent('create', file)
      })
    )
    this.registerEvent(
      this.app.vault.on('delete', (file) => {
        handleEvent('delete', file)
      })
    )
    this.registerEvent(
      this.app.vault.on('rename', (file, oldPath) => {
        handleEvent('rename', file, oldPath)
      })
    )
  }

  private stopForUnsupportedVersion(activeDir: string, detail: string): void {
    this.writeQueue.advanceEpoch()
    this.resetSyncTracking()
    this.protection.clearDirectory()
    this.store.getState().setDirectoryError({
      directoryPath: activeDir,
      error: { code: 'unsupported-version', detail }
    })
  }

  private async verifyWriteFormat(epoch: number): Promise<void> {
    const { status, directoryPath } = this.store.getState()
    if (status !== 'ready' || !directoryPath) throw new DirectorySchemaConflictError()
    const inspected = await inspectDirectoryConfigs(this.vaultIO, directoryPaths(directoryPath), {
      allowCorruptViewsFallback: true
    })
    assertQueueEpoch(this.writeQueue, epoch)
    if (inspected.kind === 'corrupt-or-partial') {
      if (inspected.reason === 'unsupported-version') {
        this.stopForUnsupportedVersion(directoryPath, inspected.detail ?? '')
      }
      throw new DirectorySchemaConflictError(inspected.detail)
    }
  }

  private async recheckDirectory(): Promise<void> {
    const activeDir = this.store.getState().directoryPath ?? this.startupData.activeDirectory
    if (!activeDir) return
    if (this.settingsError && this.store.getState().status === 'ready') {
      await this.refreshSettingsFromDisk(activeDir)
      return
    }
    await this.openConfiguredDirectory(activeDir)
  }

  private async openConfigFile(relPath: string): Promise<void> {
    const activeDir = this.store.getState().directoryPath ?? this.startupData.activeDirectory
    if (!activeDir) return
    const allowed = new Set([
      '_config/views.json',
      '_config/schema.json',
      '_config/settings.json',
      '_config/vault-key.md'
    ])
    if (!allowed.has(relPath)) return
    await this.openRecordNote(`${activeDir}/${relPath}`)
  }

  private clearPendingLoadIfEpoch(epoch: number): void {
    if (this.pendingLoadEvents?.epoch === epoch) {
      this.pendingLoadEvents = null
    }
  }

  private resetSyncTracking(): void {
    this.preflight = null
    this.settingsPending = false
    this.settingsError = null
    this.pendingLoadEvents = null
    this.inFlightRecordPaths.clear()
    this.pendingReconcileRecordPaths.clear()
    this.recordRefreshSeqByPath.clear()
    this.settingsRefreshSeq += 1
    this.schemaRefreshSeq += 1
    this.schemaPending = false
    this.viewsRefreshSeq += 1
    this.settingsDirtyDuringWrite = false
    this.schemaDirtyDuringWrite = false
    this.viewsDirtyDuringWrite = false
  }

  private beginRecordWrite(recordPath: string): void {
    this.inFlightRecordPaths.set(recordPath, (this.inFlightRecordPaths.get(recordPath) ?? 0) + 1)
  }

  private endRecordWrite(activeDir: string, recordPath: string, epoch: number): void {
    if (this.writeQueue.getEpoch() !== epoch) return
    const next = (this.inFlightRecordPaths.get(recordPath) ?? 1) - 1
    if (next <= 0) {
      this.inFlightRecordPaths.delete(recordPath)
      if (
        this.pendingReconcileRecordPaths.delete(recordPath) &&
        !this.isUnloaded &&
        this.writeQueue.getEpoch() === epoch
      ) {
        void this.refreshSingleRecord(activeDir, 'modify', recordPath)
      }
      return
    }
    this.inFlightRecordPaths.set(recordPath, next)
  }

  private async readWithRetry(
    filePath: string
  ): Promise<
    | { readonly ok: true; readonly content: string }
    | { readonly ok: false; readonly missing: boolean; readonly error: string }
  > {
    try {
      const content = await this.vaultIO.read(filePath)
      return { ok: true, content }
    } catch (firstErr) {
      try {
        if (!(await this.vaultIO.exists(filePath))) {
          return {
            ok: false,
            missing: true,
            error: firstErr instanceof Error ? firstErr.message : String(firstErr)
          }
        }
      } catch {
        // Proceed to single retry.
      }
      try {
        const content = await this.vaultIO.read(filePath)
        return { ok: true, content }
      } catch (secondErr) {
        let missing = false
        try {
          missing = !(await this.vaultIO.exists(filePath))
        } catch {
          missing = false
        }
        return {
          ok: false,
          missing,
          error: secondErr instanceof Error ? secondErr.message : String(secondErr)
        }
      }
    }
  }

  private async refreshSettingsFromDisk(activeDir: string): Promise<void> {
    if (this.store.getState().directoryPath !== activeDir) return
    this.settingsPending = true
    if (this.inFlightSettingsWriteCount > 0) {
      this.settingsDirtyDuringWrite = true
      return
    }
    const epoch = this.writeQueue.getEpoch()
    const seq = ++this.settingsRefreshSeq
    const path = directoryPaths(activeDir).settingsPath
    const read = await this.readWithRetry(path)
    const state = this.store.getState()
    if (
      this.isUnloaded ||
      this.writeQueue.getEpoch() !== epoch ||
      seq !== this.settingsRefreshSeq ||
      state.status !== 'ready' ||
      state.directoryPath !== activeDir
    )
      return
    if (this.inFlightSettingsWriteCount > 0) {
      this.settingsDirtyDuringWrite = true
      return
    }
    const parsed = read.ok
      ? parseJsonConfig(read.content, parseDirectorySettings, '_config/settings.json')
      : null
    if (parsed && !parsed.ok && parsed.stage === 'version') {
      this.stopForUnsupportedVersion(activeDir, formatConfigFailure(parsed))
      return
    }
    if (!read.ok || !parsed?.ok) {
      this.settingsError = path + ': ' + (read.ok ? 'Invalid settings' : read.error)
      this.protection.invalidateViewVerification()
      state.setSyncError(this.settingsError)
      return
    }
    this.protection.syncRequireSystemAuth(parsed.data.requireSystemAuth)
    if (state.settingsRaw !== read.content) state.setSettings(parsed.data, read.content)
    const previousError = this.settingsError
    this.settingsError = null
    this.settingsPending = false
    if (previousError && state.syncError === previousError) state.setSyncError(null)
  }

  private async refreshSchemaFromDisk(activeDir: string): Promise<void> {
    if (this.store.getState().directoryPath !== activeDir) return
    this.schemaPending = true
    if (this.inFlightSchemaWriteCount > 0) {
      this.schemaDirtyDuringWrite = true
      return
    }
    const epoch = this.writeQueue.getEpoch()
    const seq = (this.schemaRefreshSeq += 1)
    const readResult = await this.readWithRetry(directoryPaths(activeDir).schemaPath)
    if (this.isUnloaded || this.writeQueue.getEpoch() !== epoch || this.schemaRefreshSeq !== seq) {
      return
    }
    if (this.inFlightSchemaWriteCount > 0) {
      this.schemaDirtyDuringWrite = true
      return
    }
    if (!readResult.ok) {
      this.store.getState().setSyncError(this.settingsError ?? readResult.error)
      return
    }
    const schemaRaw = readResult.content
    const parsed = parseJsonConfig(schemaRaw, parseSchemaConfig, '_config/schema.json')
    if (!parsed.ok) {
      if (parsed.stage === 'version') {
        this.stopForUnsupportedVersion(activeDir, formatConfigFailure(parsed))
        return
      }
      await this.openConfiguredDirectory(activeDir)
      return
    }
    const prevState = this.store.getState()
    if (prevState.status !== 'ready' || prevState.directoryPath !== activeDir) return
    if (prevState.syncError !== null) {
      prevState.setSyncError(this.settingsError)
    }
    this.schemaPending = false
    if (prevState.schemaRaw === schemaRaw) return
    this.reparseAndSetSchema(parsed.data, schemaRaw)
  }

  private async refreshViewsFromDisk(activeDir: string): Promise<void> {
    if (this.store.getState().directoryPath !== activeDir) return
    if (this.inFlightViewsWriteCount > 0) {
      this.viewsDirtyDuringWrite = true
      return
    }
    const epoch = this.writeQueue.getEpoch()
    const seq = (this.viewsRefreshSeq += 1)
    const readResult = await this.readWithRetry(directoryPaths(activeDir).viewsPath)
    if (
      this.isUnloaded ||
      this.inFlightViewsWriteCount > 0 ||
      this.writeQueue.getEpoch() !== epoch ||
      this.viewsRefreshSeq !== seq
    ) {
      return
    }
    if (!readResult.ok) {
      this.store.getState().setSyncError(this.settingsError ?? readResult.error)
      return
    }
    const viewsRaw = readResult.content
    const parsed = parseJsonConfig(viewsRaw, parseViewsConfig, '_config/views.json')
    const prevState = this.store.getState()
    if (prevState.status !== 'ready' || prevState.directoryPath !== activeDir) return
    if (!parsed.ok) {
      if (parsed.stage === 'version') {
        this.stopForUnsupportedVersion(activeDir, formatConfigFailure(parsed))
        return
      }
      const detail = formatConfigFailure(parsed)
      prevState.setViewsCorrupt(detail)
      return
    }
    if (prevState.syncError !== null) {
      prevState.setSyncError(this.settingsError)
    }
    if (prevState.viewsRaw === viewsRaw && prevState.viewsCorruptDetail === null) return
    prevState.setViews(parsed.data, viewsRaw)
  }

  private async refreshSingleRecord(
    activeDir: string,
    eventKind: 'create' | 'modify' | 'delete' | 'rename',
    recordPath: string,
    oldPath?: string
  ): Promise<void> {
    const epoch = this.writeQueue.getEpoch()
    const state = this.store.getState()
    if (state.status !== 'ready' || state.directoryPath !== activeDir || state.schema === null) {
      return
    }

    if (
      typeof oldPath === 'string' &&
      oldPath !== recordPath &&
      isDirectRecordMarkdown(oldPath, activeDir)
    ) {
      if ((this.inFlightRecordPaths.get(oldPath) ?? 0) > 0) {
        this.pendingReconcileRecordPaths.add(oldPath)
      } else {
        this.recordRefreshSeqByPath.set(
          oldPath,
          (this.recordRefreshSeqByPath.get(oldPath) ?? 0) + 1
        )
        state.removeRecord(oldPath)
      }
    }
    if (!isDirectRecordMarkdown(recordPath, activeDir)) {
      return
    }
    if ((this.inFlightRecordPaths.get(recordPath) ?? 0) > 0) {
      this.pendingReconcileRecordPaths.add(recordPath)
      return
    }
    const seq = (this.recordRefreshSeqByPath.get(recordPath) ?? 0) + 1
    this.recordRefreshSeqByPath.set(recordPath, seq)

    if (eventKind === 'delete') {
      state.removeRecord(recordPath)
      return
    }

    const [readResult, stat] = await Promise.all([
      this.readWithRetry(recordPath),
      this.vaultIO.stat(recordPath).catch(() => null)
    ])
    if (
      this.isUnloaded ||
      (this.inFlightRecordPaths.get(recordPath) ?? 0) > 0 ||
      this.writeQueue.getEpoch() !== epoch ||
      this.recordRefreshSeqByPath.get(recordPath) !== seq
    ) {
      return
    }
    const current = this.store.getState()
    if (
      current.status !== 'ready' ||
      current.directoryPath !== activeDir ||
      current.schema === null
    ) {
      return
    }
    if (!readResult.ok) {
      if (readResult.missing) {
        current.removeRecord(recordPath)
      } else {
        current.setSyncError(this.settingsError ?? readResult.error)
      }
      return
    }
    const content = readResult.content
    const existingSnap = Object.hasOwn(current.snapshotsByPath, recordPath)
      ? current.snapshotsByPath[recordPath]
      : undefined
    if (
      existingSnap &&
      existingSnap.rawContent === content &&
      (stat === null || existingSnap.mtime === stat.mtime)
    ) {
      if (current.syncError !== null) {
        current.setSyncError(this.settingsError)
      }
      return
    }
    const parsed = parseRecordMarkdown(content, current.schema, {
      path: recordPath,
      ...(stat !== null ? { mtime: stat.mtime } : {})
    })
    const versionError = recordVersionError(parsed.record)
    if (versionError) {
      this.stopForUnsupportedVersion(activeDir, versionError)
      return
    }
    if (
      current.vaultKeyMeta !== null &&
      findRecordKeyMismatches(parsed.record, current.vaultKeyMeta.keyId).length > 0
    ) {
      this.protection.handleExternalVaultKeyChange()
      this.syncProtectionFlagsFromSession()
    }
    current.updateRecord(parsed.record, parsed.snapshot)
    if (current.syncError !== null) {
      current.setSyncError(this.settingsError)
    }
  }

  private notifyPaneListeners(): void {
    for (const listener of this.paneListeners) {
      listener()
    }
  }
}
