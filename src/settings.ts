import { Collapsible } from '@animate-ui/react/primitives/base-ui/collapsible'
import type { i18n as I18nInstance, TFunction } from 'i18next'
import { ChevronDown } from 'lucide-react'
import { PluginSettingTab } from 'obsidian'
import type { App, Plugin } from 'obsidian'
import { createElement as h, useEffect, useId, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { I18nextProvider, useTranslation } from 'react-i18next'
import { useStore } from 'zustand'

import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/components/ui/cn'
import { SecureCopyButton } from '@/components/ui/copy-action'
import { Input } from '@/components/ui/input'
import { CabinetMotionProvider } from '@/components/ui/motion-provider'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'

import { captureAuthFocus } from './auth-focus'
import type { AuthFocus } from './auth-focus'
import { RECOVERY_PREFIX } from './data-format'
import type {
  DirectoryInspectionFailureReason,
  DirectoryInspectionResult,
  DirectoryLanguage
} from './directory'
import { formatDirectoryError, getCurrentDisplayLanguage } from './i18n'
import { isExplicitlyUnsupportedSystemAuth } from './protection'
import type {
  DisableAuthAfterRecoveryResult,
  ProtectionFailureReason,
  RecoverCredentialResult,
  RecoveryCredentialDisplayResult,
  ToggleAuthResult
} from './protection'
import type { CabinetStore } from './store'
import type { SystemAuthCapability, SystemAuthProvider } from './system-auth'

export const CABINET_ICON_ID = 'cabinet'
export const MASKED_RECOVERY_PLACEHOLDER = `${RECOVERY_PREFIX}-••••-••••-…-••••`

export type DirectoryCandidateResult = DirectoryInspectionResult | { readonly kind: 'invalid-path' }

export type InitializeDirectoryUiResult =
  | { readonly ok: true; readonly rootDir: string }
  | {
      readonly ok: false
      readonly reason: 'invalid-path' | 'init-failed' | 'device-auth-failed'
      readonly detail?: string
    }

export type UpdateDirectoryLanguageResult =
  | { readonly ok: true; readonly language: DirectoryLanguage }
  | {
      readonly ok: false
      readonly reason: 'no-directory' | 'conflict' | 'stale' | 'persist-failed'
      readonly detail?: string
    }

export interface CabinetSettingsController {
  readonly store: CabinetStore
  readonly systemAuth: SystemAuthProvider
  readonly i18n: I18nInstance
  readonly confirmDirectory: (rawPath: string) => Promise<DirectoryCandidateResult>
  readonly initializeDirectory: (
    rawPath: string,
    options?: { readonly includeStarterPresets?: boolean }
  ) => Promise<InitializeDirectoryUiResult>
  readonly updateDirectoryLanguage: (
    language: DirectoryLanguage
  ) => Promise<UpdateDirectoryLanguageResult>
  readonly refreshHostLanguage: () => void
  readonly recoverDirectory: (recoveryCredential: string) => Promise<RecoverCredentialResult>
  readonly dismissRecoveryPrompt: () => void
  readonly toggleRequireSystemAuth: (nextEnabled: boolean) => Promise<ToggleAuthResult>
  readonly disableRequireSystemAuthAfterRecovery: () => Promise<DisableAuthAfterRecoveryResult>
  readonly keepRequireSystemAuthAfterRecovery: () => void
  readonly reverifyCredentialForUnsupportedOsDisable: (
    recoveryCredential: string
  ) => Promise<RecoverCredentialResult>
  readonly notifyWindowBlur: (event?: Event) => void
  readonly revealRecoveryCredential: (
    isRequestStillValid?: () => boolean,
    focus?: AuthFocus
  ) => Promise<RecoveryCredentialDisplayResult>
}

type BannerTone = 'good' | 'warn' | 'danger' | 'info'

type LanguageErrorReason = Exclude<UpdateDirectoryLanguageResult, { readonly ok: true }>['reason']
type RecoverErrorReason = Exclude<RecoverCredentialResult, { readonly ok: true }>['reason']

type BannerState =
  | { readonly tone: BannerTone; readonly kind: 'invalid-path' }
  | { readonly tone: BannerTone; readonly kind: 'empty-dir'; readonly path: string }
  | { readonly tone: BannerTone; readonly kind: 'switched-dir'; readonly path: string }
  | { readonly tone: BannerTone; readonly kind: 'init-success'; readonly path: string }
  | { readonly tone: BannerTone; readonly kind: 'init-failed'; readonly detail?: string }
  | { readonly tone: BannerTone; readonly kind: 'device-auth-failed'; readonly detail?: string }
  | { readonly tone: BannerTone; readonly kind: 'inspect-failed'; readonly detail?: string }
  | {
      readonly tone: BannerTone
      readonly kind: 'inspection'
      readonly reason: DirectoryInspectionFailureReason
      readonly detail?: string
    }
  | { readonly tone: BannerTone; readonly kind: 'language-saving' }
  | { readonly tone: BannerTone; readonly kind: 'language-saved' }
  | {
      readonly tone: BannerTone
      readonly kind: 'language-error'
      readonly reason: LanguageErrorReason
      readonly detail?: string
    }
  | { readonly tone: BannerTone; readonly kind: 'auth-enabled' }
  | { readonly tone: BannerTone; readonly kind: 'auth-disabled' }
  | { readonly tone: BannerTone; readonly kind: 'auth-disabled-after-recovery' }
  | { readonly tone: BannerTone; readonly kind: 'auth-kept-after-recovery' }
  | { readonly tone: BannerTone; readonly kind: 'auth-no-directory' }
  | { readonly tone: BannerTone; readonly kind: 'auth-not-eligible' }
  | { readonly tone: BannerTone; readonly kind: 'auth-update-failed' }
  | { readonly tone: BannerTone; readonly kind: 'persist-failed'; readonly detail?: string }
  | {
      readonly tone: BannerTone
      readonly kind: 'protection'
      readonly reason: ProtectionFailureReason
    }
  | { readonly tone: BannerTone; readonly kind: 'recover'; readonly reason: RecoverErrorReason }
  | { readonly tone: BannerTone; readonly kind: 'recovery-read-failed' }
  | { readonly tone: BannerTone; readonly kind: 'recovery-clipboard-unsupported' }
  | { readonly tone: BannerTone; readonly kind: 'recovery-copied' }
  | { readonly tone: BannerTone; readonly kind: 'recovery-copy-failed' }
  | { readonly tone: BannerTone; readonly kind: 'recovery-input-required' }
  | { readonly tone: BannerTone; readonly kind: 'recovery-succeeded' }
  | { readonly tone: BannerTone; readonly kind: 'recovery-succeeded-unsupported-os' }
  | { readonly tone: BannerTone; readonly kind: 'recovery-failed' }

const BANNER_TONE_CLASSES: Readonly<Record<BannerTone, string>> = {
  good: 'border-cb-good/30 bg-cb-good-bg text-cb-good',
  warn: 'border-cb-warn/30 bg-cb-warn-bg text-cb-warn',
  danger: 'border-cb-danger/30 bg-cb-danger-bg text-cb-danger',
  info: 'border-cb-info/30 bg-cb-info-bg text-cb-info'
}

const PROTECTION_ERROR_KEYS = {
  unauthorized: 'errors.protection.unauthorized',
  stale: 'errors.protection.stale',
  unimplemented: 'errors.protection.unimplemented',
  unsupported: 'errors.protection.unsupported',
  unavailable: 'errors.protection.unavailable',
  cancelled: 'errors.protection.cancelled',
  failed: 'errors.protection.failed'
} as const satisfies Record<ProtectionFailureReason, string>

const RECOVER_ERROR_KEYS = {
  'no-directory': 'errors.recover.no-directory',
  'invalid-credential': 'errors.recover.invalid-credential',
  'storage-failed': 'errors.recover.storage-failed',
  stale: 'errors.recover.stale'
} as const satisfies Record<RecoverErrorReason, string>

const LANGUAGE_ERROR_KEYS = {
  'no-directory': 'settings.language.errors.noDirectory',
  conflict: 'settings.language.errors.conflict',
  stale: 'settings.language.errors.stale',
  'persist-failed': 'settings.language.errors.persistFailed'
} as const satisfies Record<LanguageErrorReason, string>

function isDirectoryLanguage(value: string): value is DirectoryLanguage {
  return value === 'auto' || value === 'zh-CN' || value === 'en'
}

function appendDetail(message: string, detail: string | undefined): string {
  return detail ? `${message} (${detail})` : message
}

function formatBannerText(t: TFunction, banner: BannerState): string {
  switch (banner.kind) {
    case 'invalid-path':
      return t('errors.invalidPath')
    case 'empty-dir':
      return t('settings.directory.emptyBanner', { path: banner.path })
    case 'switched-dir':
      return t('settings.directory.switchedBanner', { path: banner.path })
    case 'init-success':
      return t('settings.directory.initSuccess', { path: banner.path })
    case 'init-failed':
      return appendDetail(t('settings.directory.initFailed'), banner.detail)
    case 'device-auth-failed':
      return appendDetail(t('settings.directory.deviceAuthFailed'), banner.detail)
    case 'inspect-failed':
      return appendDetail(t('settings.directory.inspectFailed'), banner.detail)
    case 'inspection':
      return formatDirectoryError(t, {
        code: banner.reason,
        ...(banner.detail ? { detail: banner.detail } : {})
      })
    case 'language-saving':
      return t('settings.language.saving')
    case 'language-saved':
      return t('settings.language.savedNotice')
    case 'language-error': {
      const message = t(LANGUAGE_ERROR_KEYS[banner.reason])
      return banner.reason === 'persist-failed' ? appendDetail(message, banner.detail) : message
    }
    case 'auth-enabled':
      return t('settings.systemAuth.enabledBanner')
    case 'auth-disabled':
      return t('settings.systemAuth.disabledBanner')
    case 'auth-disabled-after-recovery':
      return t('settings.systemAuth.disabledAfterRecoveryBanner')
    case 'auth-kept-after-recovery':
      return t('settings.systemAuth.keptAfterRecoveryBanner')
    case 'auth-no-directory':
      return t('settings.systemAuth.noDirectoryBanner')
    case 'auth-not-eligible':
      return t('settings.systemAuth.notEligibleBanner')
    case 'auth-update-failed':
      return t('settings.systemAuth.updateFailedBanner')
    case 'persist-failed':
      return banner.detail
        ? t('settings.systemAuth.persistFailedDetailBanner', { detail: banner.detail })
        : t('settings.systemAuth.persistFailedBanner')
    case 'protection':
      return t(PROTECTION_ERROR_KEYS[banner.reason])
    case 'recover':
      return t(RECOVER_ERROR_KEYS[banner.reason])
    case 'recovery-read-failed':
      return t('settings.recovery.readFailed')
    case 'recovery-clipboard-unsupported':
      return t('settings.recovery.clipboardUnsupported')
    case 'recovery-copied':
      return t('settings.recovery.copiedBanner')
    case 'recovery-copy-failed':
      return t('settings.recovery.copyFailedBanner')
    case 'recovery-input-required':
      return t('settings.recovery.inputRequired')
    case 'recovery-succeeded':
      return t('settings.recovery.recovered')
    case 'recovery-succeeded-unsupported-os':
      return t('settings.recovery.recoveredWithUnsupportedOs')
    case 'recovery-failed':
      return t('settings.recovery.recoverFailed')
    default: {
      const exhaustive: never = banner
      return exhaustive
    }
  }
}

function renderBanner(t: TFunction, banner: BannerState | null) {
  if (!banner) return null
  return h(
    'p',
    {
      role: banner.tone === 'danger' ? 'alert' : 'status',
      className: `rounded-cb-control border border-solid px-3.5 py-2.5 text-cb-body ${BANNER_TONE_CLASSES[banner.tone]}`
    },
    formatBannerText(t, banner)
  )
}

export interface CabinetSettingsPanelProps {
  readonly controller: CabinetSettingsController
  readonly isSessionActive?: () => boolean
}

type CapabilityState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly capability: SystemAuthCapability }
  | { readonly status: 'error' }

interface RevealedCredentialState {
  readonly credential: string
  readonly directoryPath: string | null
  readonly directoryGeneration: number
  readonly protectionEpoch: number
  readonly blurCounter: number
}

interface PanelRevealTracker {
  readonly mount: () => void
  readonly unmount: () => void
  readonly isMounted: () => boolean
  readonly captureSeq: () => number
  readonly matchesSeq: (seq: number) => boolean
  readonly invalidate: () => void
}

function createPanelRevealTracker(): PanelRevealTracker {
  let mounted = true
  let seq = 0
  return {
    mount: () => {
      mounted = true
    },
    unmount: () => {
      mounted = false
      seq += 1
    },
    isMounted: () => mounted,
    captureSeq: () => seq,
    matchesSeq: (captured) => seq === captured,
    invalidate: () => {
      seq += 1
    }
  }
}

export function CabinetSettingsPanel({ controller, isSessionActive }: CabinetSettingsPanelProps) {
  const { t, i18n } = useTranslation()
  const store = controller.store
  const directoryPath = useStore(store, (s) => s.directoryPath)
  const directoryGeneration = useStore(store, (s) => s.directoryGeneration)
  const protectionEpoch = useStore(store, (s) => s.protectionEpoch)
  const status = useStore(store, (s) => s.status)
  const settings = useStore(store, (s) => s.settings)
  const deviceAuthorized = useStore(store, (s) => s.deviceAuthorized)
  const needsRecoveryPrompt = useStore(store, (s) => s.needsRecoveryPrompt)
  const unsupportedOsRecoveryEligible = useStore(store, (s) => s.unsupportedOsRecoveryEligible)
  const blurCounter = useStore(store, (s) => s.blurCounter)

  const dirInputId = useId()
  const languageSelectId = useId()
  const recoveryInputId = useId()
  const authSwitchId = useId()

  const [panelEl, setPanelEl] = useState<HTMLDivElement | null>(null)
  const [revealTracker] = useState<PanelRevealTracker>(createPanelRevealTracker)

  const [capState, setCapState] = useState<CapabilityState>({ status: 'loading' })
  const [directoryInput, setDirectoryInput] = useState(() => store.getState().directoryPath ?? '')
  const [pendingCandidate, setPendingCandidate] = useState<DirectoryCandidateResult | null>(null)
  const [initWithPresets, setInitWithPresets] = useState(false)
  const [directoryMessage, setDirectoryMessage] = useState<BannerState | null>(null)
  const [dirBusy, setDirBusy] = useState(false)

  const [languageMessage, setLanguageMessage] = useState<BannerState | null>(null)
  const [langBusy, setLangBusy] = useState(false)

  const [authMessage, setAuthMessage] = useState<BannerState | null>(null)
  const [authBusy, setAuthBusy] = useState(false)

  const [revealedState, setRevealedState] = useState<RevealedCredentialState | null>(null)
  const [recoveryInput, setRecoveryInput] = useState('')
  const [reverifyInput, setReverifyInput] = useState('')
  const [recoveryMessage, setRecoveryMessage] = useState<BannerState | null>(null)
  const [recoveryBusy, setRecoveryBusy] = useState(false)
  const [showBackupChecklist, setShowBackupChecklist] = useState(false)

  const stillActive = () =>
    revealTracker.isMounted() && (isSessionActive ? isSessionActive() : true)

  const revealedCredential =
    revealedState !== null &&
    deviceAuthorized &&
    revealedState.directoryPath === directoryPath &&
    revealedState.directoryGeneration === directoryGeneration &&
    revealedState.protectionEpoch === protectionEpoch &&
    revealedState.blurCounter === blurCounter
      ? revealedState.credential
      : null

  useEffect(() => {
    revealTracker.mount()
    return () => {
      revealTracker.unmount()
    }
  }, [revealTracker])

  useEffect(() => {
    if (!panelEl) return undefined
    const doc = panelEl.ownerDocument
    const win = doc.defaultView
    const invalidate = (event?: Event) => {
      setRevealedState(null)
      controller.notifyWindowBlur(event)
    }
    const handleVisibility = () => {
      if (doc.visibilityState === 'hidden' || doc.hidden) {
        invalidate()
      }
    }
    win?.addEventListener('blur', invalidate)
    doc.addEventListener('visibilitychange', handleVisibility)
    return () => {
      win?.removeEventListener('blur', invalidate)
      doc.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [controller, panelEl])

  useEffect(() => {
    let cancelled = false
    const probe = async () => {
      try {
        const capability = await controller.systemAuth.getCapability()
        if (!cancelled) {
          setCapState({ status: 'ready', capability })
        }
      } catch {
        if (!cancelled) {
          setCapState({ status: 'error' })
        }
      }
    }
    void probe()
    return () => {
      cancelled = true
    }
  }, [controller.systemAuth])

  useEffect(() => {
    return store.subscribe((next, prev) => {
      if (
        next.directoryPath !== prev.directoryPath ||
        next.directoryGeneration !== prev.directoryGeneration
      ) {
        revealTracker.invalidate()
        setRevealedState(null)
        if (next.directoryPath !== prev.directoryPath) {
          setRecoveryInput('')
          setReverifyInput('')
          setRecoveryMessage(null)
          setAuthMessage(null)
          setLanguageMessage(null)
          setPendingCandidate(null)
          if (next.directoryPath !== null) {
            setDirectoryInput(next.directoryPath)
          }
        }
        return
      }
      if (
        (!next.deviceAuthorized && prev.deviceAuthorized) ||
        next.protectionEpoch !== prev.protectionEpoch
      ) {
        revealTracker.invalidate()
        setRevealedState(null)
      } else if (next.blurCounter !== prev.blurCounter) {
        setRevealedState(null)
      }
    })
  }, [store, revealTracker])

  const handleConfirmDirectory = async () => {
    if (dirBusy) return
    setDirBusy(true)
    setDirectoryMessage(null)
    setPendingCandidate(null)
    try {
      const result = await controller.confirmDirectory(directoryInput)
      if (!stillActive()) return
      switch (result.kind) {
        case 'invalid-path':
          setDirectoryMessage({ tone: 'danger', kind: 'invalid-path' })
          break
        case 'empty':
          setPendingCandidate(result)
          setDirectoryMessage({ tone: 'info', kind: 'empty-dir', path: result.rootDir })
          break
        case 'corrupt-or-partial':
          setPendingCandidate(result)
          setDirectoryMessage({
            tone: 'danger',
            kind: 'inspection',
            reason: result.reason,
            ...(result.detail ? { detail: result.detail } : {})
          })
          break
        case 'cabinet-valid':
          setDirectoryInput(result.rootDir)
          setDirectoryMessage({ tone: 'good', kind: 'switched-dir', path: result.rootDir })
          break
      }
    } catch (err) {
      if (!stillActive()) return
      setDirectoryMessage({
        tone: 'danger',
        kind: 'inspect-failed',
        ...(err instanceof Error && err.message ? { detail: err.message } : {})
      })
    } finally {
      if (stillActive()) {
        setDirBusy(false)
      }
    }
  }

  const handleInitializeDirectory = async (rootDir: string) => {
    if (dirBusy) return
    setDirBusy(true)
    setDirectoryMessage(null)
    try {
      const result = await controller.initializeDirectory(rootDir, {
        includeStarterPresets: initWithPresets
      })
      if (!stillActive()) return
      if (result.ok) {
        setPendingCandidate(null)
        setInitWithPresets(false)
        setDirectoryInput(result.rootDir)
        setDirectoryMessage({ tone: 'good', kind: 'init-success', path: result.rootDir })
      } else if (result.reason === 'invalid-path') {
        setDirectoryMessage({ tone: 'danger', kind: 'invalid-path' })
      } else if (result.reason === 'device-auth-failed') {
        setDirectoryMessage({
          tone: 'danger',
          kind: 'device-auth-failed',
          ...(result.detail ? { detail: result.detail } : {})
        })
      } else {
        setDirectoryMessage({
          tone: 'danger',
          kind: 'init-failed',
          ...(result.detail ? { detail: result.detail } : {})
        })
      }
    } catch (err) {
      if (!stillActive()) return
      setDirectoryMessage({
        tone: 'danger',
        kind: 'init-failed',
        ...(err instanceof Error && err.message ? { detail: err.message } : {})
      })
    } finally {
      if (stillActive()) {
        setDirBusy(false)
      }
    }
  }

  const handleLanguageChange = async (rawValue: string) => {
    if (langBusy || status !== 'ready' || !isDirectoryLanguage(rawValue)) return
    const currentLanguage = settings?.language ?? 'auto'
    if (rawValue === currentLanguage) return
    const expectedDir = store.getState().directoryPath
    setLangBusy(true)
    setLanguageMessage({ tone: 'info', kind: 'language-saving' })
    try {
      const result = await controller.updateDirectoryLanguage(rawValue)
      if (!stillActive() || store.getState().directoryPath !== expectedDir) return
      if (result.ok) {
        setLanguageMessage({ tone: 'good', kind: 'language-saved' })
      } else {
        setLanguageMessage({
          tone: 'danger',
          kind: 'language-error',
          reason: result.reason,
          ...(result.detail ? { detail: result.detail } : {})
        })
      }
    } catch (err) {
      if (!stillActive() || store.getState().directoryPath !== expectedDir) return
      setLanguageMessage({
        tone: 'danger',
        kind: 'language-error',
        reason: 'persist-failed',
        ...(err instanceof Error && err.message ? { detail: err.message } : {})
      })
    } finally {
      if (stillActive()) {
        setLangBusy(false)
      }
    }
  }

  const handleToggleRequireSystemAuth = async (nextChecked: boolean) => {
    if (authBusy || status !== 'ready') return
    setAuthBusy(true)
    setAuthMessage(null)
    try {
      const result = await controller.toggleRequireSystemAuth(nextChecked)
      if (!stillActive()) return
      if (result.ok) {
        setAuthMessage({
          tone: 'good',
          kind: nextChecked ? 'auth-enabled' : 'auth-disabled'
        })
      } else if (result.reason === 'no-directory') {
        setAuthMessage({ tone: 'warn', kind: 'auth-no-directory' })
      } else if (result.reason === 'persist-failed') {
        setAuthMessage({
          tone: 'danger',
          kind: 'persist-failed',
          ...(result.message ? { detail: result.message } : {})
        })
      } else {
        setAuthMessage({
          tone: result.reason === 'cancelled' ? 'warn' : 'danger',
          kind: 'protection',
          reason: result.reason
        })
      }
    } catch {
      if (!stillActive()) return
      setAuthMessage({ tone: 'danger', kind: 'auth-update-failed' })
    } finally {
      if (stillActive()) {
        setAuthBusy(false)
      }
    }
  }

  const handleDisableAfterRecovery = async () => {
    if (authBusy) return
    setAuthBusy(true)
    setAuthMessage(null)
    try {
      const result = await controller.disableRequireSystemAuthAfterRecovery()
      if (!stillActive()) return
      if (result.ok) {
        setAuthMessage({ tone: 'warn', kind: 'auth-disabled-after-recovery' })
      } else if (result.reason === 'persist-failed') {
        setAuthMessage({
          tone: 'danger',
          kind: 'persist-failed',
          ...(result.message ? { detail: result.message } : {})
        })
      } else {
        setAuthMessage({ tone: 'warn', kind: 'auth-not-eligible' })
      }
    } finally {
      if (stillActive()) {
        setAuthBusy(false)
      }
    }
  }

  const handleKeepAuthAfterRecovery = () => {
    controller.keepRequireSystemAuthAfterRecovery()
    setAuthMessage({ tone: 'info', kind: 'auth-kept-after-recovery' })
  }

  const handleReverifyUnsupportedOs = async () => {
    if (authBusy || recoveryBusy || !deviceAuthorized) return
    const candidate = reverifyInput
    setReverifyInput('')
    setAuthMessage(null)
    if (candidate.trim().length === 0) {
      setAuthMessage({ tone: 'warn', kind: 'recovery-input-required' })
      return
    }
    setAuthBusy(true)
    try {
      const result = await controller.reverifyCredentialForUnsupportedOsDisable(candidate)
      if (!stillActive()) return
      if (!result.ok) {
        setAuthMessage({
          tone: 'danger',
          kind: 'recover',
          reason: result.reason
        })
      }
    } finally {
      if (stillActive()) {
        setAuthBusy(false)
      }
    }
  }

  const handleRevealCredential = async () => {
    if (recoveryBusy || !deviceAuthorized) return
    const capturedState = store.getState()
    const focus = captureAuthFocus(store, panelEl)
    const capturedSeq = revealTracker.captureSeq()
    const isStillValid = () => {
      if (!stillActive() || !revealTracker.matchesSeq(capturedSeq)) return false
      const current = store.getState()
      return (
        current.deviceAuthorized &&
        current.directoryPath === capturedState.directoryPath &&
        current.directoryGeneration === capturedState.directoryGeneration &&
        current.protectionEpoch === capturedState.protectionEpoch &&
        focus.isCurrent()
      )
    }
    setRecoveryBusy(true)
    setRecoveryMessage(null)
    try {
      const result = await controller.revealRecoveryCredential(isStillValid, focus)
      if (!isStillValid()) return
      if (result.ok) {
        const current = store.getState()
        setRevealedState({
          credential: result.credential,
          directoryPath: current.directoryPath,
          directoryGeneration: current.directoryGeneration,
          protectionEpoch: current.protectionEpoch,
          blurCounter: current.blurCounter
        })
      } else {
        setRecoveryMessage({
          tone: result.reason === 'cancelled' ? 'warn' : 'danger',
          kind: 'protection',
          reason: result.reason
        })
      }
    } catch {
      if (!isStillValid()) return
      setRecoveryMessage({ tone: 'danger', kind: 'recovery-read-failed' })
    } finally {
      if (stillActive()) {
        setRecoveryBusy(false)
      }
    }
  }

  const handleCopyCredential = async (): Promise<boolean> => {
    if (recoveryBusy || !deviceAuthorized) return false
    const capturedState = store.getState()
    const focus = captureAuthFocus(store, panelEl)
    const capturedSeq = revealTracker.captureSeq()
    const isStillValid = () => {
      if (!stillActive() || !revealTracker.matchesSeq(capturedSeq)) return false
      const current = store.getState()
      return (
        current.deviceAuthorized &&
        current.directoryPath === capturedState.directoryPath &&
        current.directoryGeneration === capturedState.directoryGeneration &&
        current.protectionEpoch === capturedState.protectionEpoch &&
        focus.isCurrent()
      )
    }
    setRecoveryBusy(true)
    setRecoveryMessage(null)
    try {
      let credential = revealedCredential
      if (credential === null) {
        const result = await controller.revealRecoveryCredential(isStillValid, focus)
        if (!isStillValid()) return false
        if (!result.ok) {
          setRecoveryMessage({
            tone: result.reason === 'cancelled' ? 'warn' : 'danger',
            kind: 'protection',
            reason: result.reason
          })
          return false
        }
        credential = result.credential
      }
      if (!isStillValid()) return false
      const clipboard = globalThis.navigator?.clipboard
      if (!clipboard || typeof clipboard.writeText !== 'function') {
        setRecoveryMessage({ tone: 'warn', kind: 'recovery-clipboard-unsupported' })
        return false
      }
      await clipboard.writeText(credential)
      if (!isStillValid()) return false
      setRecoveryMessage({ tone: 'good', kind: 'recovery-copied' })
      return true
    } catch {
      if (!isStillValid()) return false
      setRecoveryMessage({ tone: 'danger', kind: 'recovery-copy-failed' })
      return false
    } finally {
      if (stillActive()) {
        setRecoveryBusy(false)
      }
    }
  }

  const handleRecoverSubmit = async () => {
    if (recoveryBusy) return
    const candidate = recoveryInput
    setRecoveryInput('')
    setRecoveryMessage(null)
    if (candidate.trim().length === 0) {
      setRecoveryMessage({ tone: 'warn', kind: 'recovery-input-required' })
      return
    }
    setRecoveryBusy(true)
    try {
      const result = await controller.recoverDirectory(candidate)
      if (!stillActive()) return
      if (result.ok) {
        setRecoveryMessage({
          tone: 'good',
          kind: result.unsupportedOsRecoveryEligible
            ? 'recovery-succeeded-unsupported-os'
            : 'recovery-succeeded'
        })
      } else {
        setRecoveryMessage({
          tone: 'danger',
          kind: 'recover',
          reason: result.reason
        })
      }
    } catch {
      if (!stillActive()) return
      setRecoveryMessage({ tone: 'danger', kind: 'recovery-failed' })
    } finally {
      if (stillActive()) {
        setRecoveryBusy(false)
      }
    }
  }

  const focusRecoveryInput = (doc: Document) => {
    const el = doc.getElementById(recoveryInputId)
    if (el instanceof HTMLInputElement) {
      el.focus()
    }
  }

  const capabilitySupported = capState.status === 'ready' && capState.capability.supported
  const requireSystemAuth = settings?.requireSystemAuth ?? false
  const activeDisplayLanguage = getCurrentDisplayLanguage(i18n)
  const activeLanguageLabel =
    activeDisplayLanguage === 'zh-CN'
      ? t('settings.language.options.zhCN')
      : t('settings.language.options.en')

  return h(
    CabinetMotionProvider,
    null,
    h(
      'div',
      { ref: setPanelEl, className: 'flex flex-col gap-cb bg-cb-canvas p-cb-pad text-cb-text' },
      h(
        'header',
        { className: 'flex flex-wrap items-center justify-between gap-3' },
        h(
          'div',
          { className: 'flex flex-col gap-1' },
          h(
            'h2',
            { className: 'text-[18px] font-bold tracking-[-0.02em] text-cb-ink' },
            t('settings.header.title')
          ),
          h('p', { className: 'text-cb-body text-cb-label' }, t('settings.header.description'))
        ),
        status === 'ready' && directoryPath
          ? h(
              Badge,
              { variant: deviceAuthorized ? 'good' : 'warn' },
              deviceAuthorized ? t('settings.header.authorized') : t('settings.header.unauthorized')
            )
          : h(Badge, { variant: 'neutral' }, t('settings.header.unmounted'))
      ),

      // Section 1: Storage directory
      h(
        Card,
        { className: 'border-cb-line bg-cb-surface shadow-none' },
        h(
          CardHeader,
          null,
          h(CardTitle, null, t('settings.directory.title')),
          h(CardDescription, null, t('settings.directory.description'))
        ),
        h(
          CardContent,
          { className: 'flex flex-col gap-3' },
          h(
            'label',
            { htmlFor: dirInputId, className: 'text-cb-body-sm font-cb-body text-cb-label' },
            t('settings.directory.pathLabel')
          ),
          h(
            'div',
            { className: 'flex flex-wrap items-center gap-2.5' },
            h(Input, {
              id: dirInputId,
              className: 'flex-1',
              value: directoryInput,
              placeholder: t('settings.directory.pathPlaceholder'),
              disabled: dirBusy,
              onChange: (evt) => {
                setDirectoryInput(evt.currentTarget.value)
                setPendingCandidate(null)
                setDirectoryMessage(null)
              }
            }),
            h(
              Button,
              {
                type: 'button',
                disabled: dirBusy,
                onClick: () => {
                  void handleConfirmDirectory()
                }
              },
              dirBusy
                ? t('settings.directory.checkingButton')
                : t('settings.directory.confirmButton')
            )
          ),
          renderBanner(t, directoryMessage),
          pendingCandidate?.kind === 'empty'
            ? h(
                'div',
                {
                  className:
                    'flex flex-col gap-3 rounded-cb-control border border-solid border-cb-control-edge bg-cb-bg p-3.5'
                },
                h(
                  'p',
                  { className: 'text-cb-body text-cb-ink' },
                  t('settings.directory.initPrompt', { path: pendingCandidate.rootDir })
                ),
                h(
                  'label',
                  {
                    className:
                      'inline-flex cursor-pointer items-center gap-2 text-cb-body-sm text-cb-text'
                  },
                  h(Checkbox, { checked: initWithPresets, onCheckedChange: setInitWithPresets }),
                  t('settings.directory.initWithPresetsLabel')
                ),
                h(
                  'div',
                  { className: 'flex flex-wrap items-center gap-2' },
                  h(
                    Button,
                    {
                      type: 'button',
                      disabled: dirBusy,
                      onClick: () => {
                        void handleInitializeDirectory(pendingCandidate.rootDir)
                      }
                    },
                    t('settings.directory.initButton')
                  ),
                  h(
                    Button,
                    {
                      type: 'button',
                      variant: 'outline',
                      disabled: dirBusy,
                      onClick: () => {
                        setPendingCandidate(null)
                        setInitWithPresets(false)
                        setDirectoryMessage(null)
                      }
                    },
                    t('actions.cancel')
                  )
                )
              )
            : null,
          status === 'ready' && needsRecoveryPrompt && !deviceAuthorized
            ? h(
                'div',
                {
                  className:
                    'flex flex-col gap-3 rounded-cb-control border border-solid border-cb-warn/30 bg-cb-warn-bg p-3.5 text-cb-warn'
                },
                h('p', { className: 'text-cb-body' }, t('settings.directory.recoveryPrompt')),
                h(
                  'div',
                  { className: 'flex flex-wrap items-center gap-2' },
                  h(
                    Button,
                    {
                      type: 'button',
                      size: 'sm',
                      onClick: (evt) => {
                        focusRecoveryInput(evt.currentTarget.ownerDocument)
                      }
                    },
                    t('settings.directory.recoverAction')
                  ),
                  h(
                    Button,
                    {
                      type: 'button',
                      variant: 'outline',
                      size: 'sm',
                      onClick: () => {
                        controller.dismissRecoveryPrompt()
                      }
                    },
                    t('actions.later')
                  )
                )
              )
            : null
        )
      ),

      // Section 2: Language
      h(
        Card,
        { className: 'border-cb-line bg-cb-surface shadow-none' },
        h(
          CardHeader,
          null,
          h(CardTitle, null, t('settings.language.title')),
          h(CardDescription, null, t('settings.language.description'))
        ),
        h(
          CardContent,
          { className: 'flex flex-col gap-3' },
          h(
            'div',
            {
              className:
                'flex flex-wrap items-center justify-between gap-4 rounded-cb-control border border-solid border-cb-line bg-cb-bg px-3.5 py-3'
            },
            h(
              'div',
              { className: 'flex min-w-0 flex-col gap-0.5' },
              h(
                'label',
                {
                  htmlFor: languageSelectId,
                  className: 'text-cb-body-lg font-cb-body text-cb-ink'
                },
                t('settings.language.label')
              ),
              h(
                'span',
                { className: 'text-cb-caption-lg text-cb-label' },
                status === 'ready'
                  ? t('settings.language.activeDisplay', { language: activeLanguageLabel })
                  : t('settings.language.unmountedHint')
              )
            ),
            h(Select, {
              id: languageSelectId,
              value: status === 'ready' ? (settings?.language ?? 'auto') : 'auto',
              disabled: status !== 'ready' || langBusy,
              className: 'min-w-[160px]',
              onValueChange: (value: string) => {
                void handleLanguageChange(value)
              },
              items: [
                { value: 'auto', label: t('settings.language.options.auto') },
                { value: 'zh-CN', label: t('settings.language.options.zhCN') },
                { value: 'en', label: t('settings.language.options.en') }
              ]
            })
          ),
          renderBanner(t, languageMessage)
        )
      ),

      // Section 3: Require system authentication
      h(
        Card,
        { className: 'border-cb-line bg-cb-surface shadow-none' },
        h(
          CardHeader,
          null,
          h(CardTitle, null, t('settings.systemAuth.title')),
          h(CardDescription, null, t('settings.systemAuth.description'))
        ),
        h(
          CardContent,
          { className: 'flex flex-col gap-3' },
          capabilitySupported
            ? h(
                'div',
                {
                  className:
                    'flex items-center justify-between gap-4 rounded-cb-control border border-solid border-cb-line bg-cb-bg px-3.5 py-3'
                },
                h(
                  'div',
                  { className: 'flex min-w-0 flex-col gap-0.5' },
                  h(
                    'label',
                    {
                      htmlFor: authSwitchId,
                      className: 'text-cb-body-lg font-cb-body text-cb-ink'
                    },
                    t('settings.systemAuth.switchLabel')
                  ),
                  h(
                    'span',
                    { className: 'text-cb-caption-lg text-cb-label' },
                    status === 'ready'
                      ? t('settings.systemAuth.hintReady')
                      : t('settings.systemAuth.hintUnmounted')
                  )
                ),
                h(Switch, {
                  id: authSwitchId,
                  checked: requireSystemAuth,
                  disabled: authBusy || status !== 'ready',
                  onCheckedChange: (checked) => {
                    void handleToggleRequireSystemAuth(checked)
                  }
                })
              )
            : h(
                'p',
                {
                  className:
                    'rounded-cb-control border border-solid border-cb-line bg-cb-subtle px-3.5 py-2.5 text-cb-body text-cb-label'
                },
                capState.status === 'loading'
                  ? t('settings.systemAuth.probing')
                  : t('settings.systemAuth.unsupportedNotice')
              ),
          status === 'ready' &&
            deviceAuthorized &&
            requireSystemAuth &&
            capState.status === 'ready' &&
            isExplicitlyUnsupportedSystemAuth(capState.capability) &&
            unsupportedOsRecoveryEligible
            ? h(
                'div',
                {
                  className:
                    'flex flex-col gap-3 rounded-cb-control border border-solid border-cb-warn/30 bg-cb-warn-bg p-3.5 text-cb-warn'
                },
                h(
                  'p',
                  { className: 'text-cb-body font-cb-body' },
                  t('settings.systemAuth.unsupportedOsTitle')
                ),
                h(
                  'p',
                  { className: 'text-cb-body' },
                  t('settings.systemAuth.unsupportedOsDisableWarning')
                ),
                h(
                  'div',
                  { className: 'flex flex-wrap items-center gap-2' },
                  h(
                    Button,
                    {
                      type: 'button',
                      variant: 'outline',
                      size: 'sm',
                      disabled: authBusy,
                      onClick: handleKeepAuthAfterRecovery
                    },
                    t('settings.systemAuth.keepButton')
                  ),
                  h(
                    Button,
                    {
                      type: 'button',
                      variant: 'destructive',
                      size: 'sm',
                      disabled: authBusy,
                      onClick: () => {
                        void handleDisableAfterRecovery()
                      }
                    },
                    t('settings.systemAuth.disableButton')
                  )
                )
              )
            : status === 'ready' &&
                deviceAuthorized &&
                requireSystemAuth &&
                capState.status === 'ready' &&
                isExplicitlyUnsupportedSystemAuth(capState.capability) &&
                !unsupportedOsRecoveryEligible
              ? h(
                  'div',
                  {
                    className:
                      'flex flex-col gap-2.5 rounded-cb-control border border-solid border-cb-line bg-cb-bg p-3.5'
                  },
                  h(
                    'p',
                    { className: 'text-cb-body-sm text-cb-label' },
                    t('settings.systemAuth.unsupportedOsReverifyHint')
                  ),
                  h(
                    'div',
                    { className: 'flex flex-wrap items-center gap-2' },
                    h(Input, {
                      type: 'password',
                      value: reverifyInput,
                      placeholder: t('settings.recovery.inputPlaceholder', {
                        prefix: RECOVERY_PREFIX
                      }),
                      'aria-label': t('settings.recovery.inputLabel'),
                      className: 'min-w-[200px] flex-1',
                      onChange: (evt) => {
                        if (evt.currentTarget instanceof HTMLInputElement) {
                          setReverifyInput(evt.currentTarget.value)
                        }
                      }
                    }),
                    h(
                      Button,
                      {
                        type: 'button',
                        variant: 'outline',
                        size: 'sm',
                        disabled: authBusy || recoveryBusy,
                        onClick: () => {
                          void handleReverifyUnsupportedOs()
                        }
                      },
                      t('settings.systemAuth.unsupportedOsReverifyButton')
                    )
                  )
                )
              : null,
          renderBanner(t, authMessage)
        )
      ),

      // Section 4: Backup, migration & recovery credential
      h(
        Card,
        { className: 'border-cb-line bg-cb-surface shadow-none' },
        h(
          CardHeader,
          null,
          h(CardTitle, null, t('settings.recovery.title')),
          h(CardDescription, null, t('settings.recovery.description'))
        ),
        h(
          CardContent,
          { className: 'flex flex-col gap-3' },
          status === 'ready' && deviceAuthorized
            ? h(
                'div',
                { className: 'flex flex-col gap-3' },
                h(
                  'dl',
                  { className: 'flex flex-col gap-2.5 text-cb-body' },
                  h(
                    'div',
                    {
                      className:
                        'flex items-center justify-between gap-3 border-b border-solid border-cb-line pb-2'
                    },
                    h(
                      'dt',
                      { className: 'shrink-0 whitespace-nowrap text-cb-label' },
                      t('settings.recovery.currentDirLabel')
                    ),
                    h(
                      'dd',
                      { className: 'text-right font-cb-mono text-cb-ink' },
                      directoryPath ?? ''
                    )
                  ),
                  h(
                    'div',
                    { className: 'flex items-center justify-between gap-3' },
                    h(
                      'dt',
                      { className: 'shrink-0 whitespace-nowrap text-cb-label' },
                      t('settings.recovery.credentialLabel')
                    ),
                    h(
                      'dd',
                      {
                        className: 'text-right font-cb-mono break-all text-cb-ink',
                        'data-testid': 'recovery-credential-value'
                      },
                      revealedCredential ?? MASKED_RECOVERY_PLACEHOLDER
                    )
                  )
                ),
                h(
                  'div',
                  { className: 'flex flex-wrap items-center gap-2' },
                  revealedCredential === null
                    ? h(
                        Button,
                        {
                          type: 'button',
                          variant: 'outline',
                          size: 'sm',
                          disabled: recoveryBusy,
                          onClick: () => {
                            void handleRevealCredential()
                          }
                        },
                        t('settings.recovery.revealButton')
                      )
                    : h(
                        Button,
                        {
                          type: 'button',
                          variant: 'outline',
                          size: 'sm',
                          onClick: () => {
                            setRevealedState(null)
                          }
                        },
                        t('settings.recovery.hideButton')
                      ),
                  h(SecureCopyButton, {
                    variant: 'outline',
                    size: 'sm',
                    disabled: recoveryBusy,
                    label: t('settings.recovery.copyButton'),
                    copiedLabel: t('actions.copied'),
                    onCopy: handleCopyCredential
                  })
                )
              )
            : status === 'ready'
              ? h(
                  'div',
                  { className: 'flex flex-col gap-3' },
                  h(
                    'div',
                    { className: 'flex items-center justify-between gap-3 text-cb-body' },
                    h(
                      'span',
                      { className: 'text-cb-label' },
                      t('settings.recovery.unauthorizedLabel')
                    ),
                    h(Badge, { variant: 'warn' }, t('settings.header.unauthorized'))
                  ),
                  h(
                    'label',
                    {
                      htmlFor: recoveryInputId,
                      className: 'text-cb-body-sm font-cb-body text-cb-label'
                    },
                    t('settings.recovery.inputLabel')
                  ),
                  h(
                    'div',
                    { className: 'flex flex-wrap items-center gap-2.5' },
                    h(Input, {
                      id: recoveryInputId,
                      type: 'password',
                      className: 'flex-1 font-cb-mono',
                      value: recoveryInput,
                      placeholder: t('settings.recovery.inputPlaceholder', {
                        prefix: RECOVERY_PREFIX
                      }),
                      disabled: recoveryBusy,
                      onChange: (evt) => {
                        setRecoveryInput(evt.currentTarget.value)
                      }
                    }),
                    h(
                      Button,
                      {
                        type: 'button',
                        disabled: recoveryBusy,
                        onClick: () => {
                          void handleRecoverSubmit()
                        }
                      },
                      recoveryBusy
                        ? t('settings.recovery.verifyingButton')
                        : t('settings.recovery.recoverButton')
                    )
                  )
                )
              : h(
                  'p',
                  {
                    className:
                      'rounded-cb-control border border-solid border-cb-line bg-cb-subtle px-3.5 py-2.5 text-cb-body text-cb-label'
                  },
                  t('settings.recovery.unmountedHint')
                ),
          renderBanner(t, recoveryMessage),
          h(
            Collapsible.Root,
            {
              open: showBackupChecklist,
              onOpenChange: setShowBackupChecklist,
              className: 'border-t border-solid border-cb-line pt-3'
            },
            h(
              Collapsible.Trigger,
              {
                className: cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'group gap-1.5')
              },
              t('settings.recovery.checklistButton'),
              h(ChevronDown, {
                className:
                  'size-3.5 text-cb-label transition-transform duration-200 group-data-panel-open:rotate-180 motion-reduce:transition-none',
                'aria-hidden': 'true'
              })
            ),
            h(
              Collapsible.Panel,
              { className: 'overflow-hidden' },
              h(
                'ol',
                {
                  className:
                    'mt-3 flex list-decimal flex-col gap-2 rounded-cb-control border border-solid border-cb-line bg-cb-bg py-3 pr-4 pl-8 text-cb-body text-cb-ink'
                },
                h('li', null, t('settings.recovery.checklistStep1')),
                h('li', null, t('settings.recovery.checklistStep2'))
              )
            )
          )
        )
      )
    )
  )
}

export class CabinetSettingTab extends PluginSettingTab {
  override icon = CABINET_ICON_ID
  private readonly controller: CabinetSettingsController
  private root: Root | null = null
  private hostEl: HTMLDivElement | null = null
  private cleanupWindowListeners: (() => void) | null = null

  constructor(app: App, plugin: Plugin, controller: CabinetSettingsController) {
    super(app, plugin)
    this.controller = controller
  }

  override display(): void {
    this.hide()
    this.controller.refreshHostLanguage()

    const doc = this.containerEl.ownerDocument
    const win = doc.defaultView
    const onBlur = (event: Event) => {
      this.controller.notifyWindowBlur(event)
    }
    const onVisibility = () => {
      if (doc.visibilityState === 'hidden' || doc.hidden) {
        this.controller.notifyWindowBlur()
      }
    }
    win?.addEventListener('blur', onBlur)
    doc.addEventListener('visibilitychange', onVisibility)
    this.cleanupWindowListeners = () => {
      win?.removeEventListener('blur', onBlur)
      doc.removeEventListener('visibilitychange', onVisibility)
    }

    this.containerEl.replaceChildren()

    const hostEl = doc.createElement('div')
    hostEl.className = 'cb-root cb-settings-host'
    this.containerEl.appendChild(hostEl)
    this.hostEl = hostEl

    const root = createRoot(hostEl)
    this.root = root
    root.render(
      h(
        I18nextProvider,
        { i18n: this.controller.i18n },
        h(CabinetSettingsPanel, {
          controller: this.controller,
          isSessionActive: () => this.root === root
        })
      )
    )
  }

  override hide(): void {
    const cleanup = this.cleanupWindowListeners
    this.cleanupWindowListeners = null
    cleanup?.()

    const root = this.root
    this.root = null
    root?.unmount()

    this.hostEl?.remove()
    this.hostEl = null
    this.containerEl.replaceChildren()
  }
}
