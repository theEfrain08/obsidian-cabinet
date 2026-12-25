import { createInstance } from 'i18next'
import type { i18n, TFunction } from 'i18next'

import enLocale from './locales/en.json'
import zhCNLocale from './locales/zh-CN.json'
import { isExactNumberValue } from './records.ts'
import type {
  DirectoryLanguage,
  FieldKind,
  FieldValidationErrorCode,
  FieldValue,
  NumericFieldValue
} from './records.ts'
import type { CabinetDirectoryError, DirectoryErrorCode } from './store.ts'

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'cabinet'
    resources: {
      cabinet: typeof enLocale
    }
    returnNull: false
  }
}

export const SUPPORTED_DISPLAY_LANGUAGES = ['en', 'zh-CN'] as const

export type SupportedDisplayLanguage = (typeof SUPPORTED_DISPLAY_LANGUAGES)[number]

export const CABINET_I18N_NAMESPACE = 'cabinet' as const

export const CABINET_I18N_RESOURCES = {
  en: { [CABINET_I18N_NAMESPACE]: enLocale },
  'zh-CN': { [CABINET_I18N_NAMESPACE]: zhCNLocale }
} as const

export function normalizeHostLanguage(
  hostLanguage: string | null | undefined
): SupportedDisplayLanguage {
  if (typeof hostLanguage !== 'string') {
    return 'en'
  }
  const normalized = hostLanguage.trim().toLowerCase()
  if (normalized === 'zh' || normalized.startsWith('zh-') || normalized.startsWith('zh_')) {
    return 'zh-CN'
  }
  return 'en'
}

export function resolveDisplayLanguage(
  preference: DirectoryLanguage | null | undefined,
  hostLanguage: string | null | undefined
): SupportedDisplayLanguage {
  if (preference === 'en' || preference === 'zh-CN') {
    return preference
  }
  return normalizeHostLanguage(hostLanguage)
}

export function createCabinetI18n(initialLanguage: SupportedDisplayLanguage = 'en'): i18n {
  const instance = createInstance()
  void instance.init({
    initAsync: false,
    lng: initialLanguage,
    fallbackLng: 'en',
    supportedLngs: [...SUPPORTED_DISPLAY_LANGUAGES],
    load: 'currentOnly',
    defaultNS: CABINET_I18N_NAMESPACE,
    ns: [CABINET_I18N_NAMESPACE],
    resources: CABINET_I18N_RESOURCES,
    interpolation: {
      escapeValue: false
    },
    returnNull: false,
    returnEmptyString: false
  })
  return instance
}

export function getCurrentDisplayLanguage(instance: i18n): SupportedDisplayLanguage {
  return normalizeHostLanguage(instance.resolvedLanguage ?? instance.language)
}

const PURE_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|z|([+-])(\d{2}):(\d{2}))?$/

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false
  }
  const check = new Date(Date.UTC(year, month - 1, day, 0, 0, 0))
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  )
}

export function formatDisplayDate(
  raw: string,
  language: SupportedDisplayLanguage,
  options?: { readonly timeZone?: string }
): string {
  const trimmed = raw.trim()
  const pureMatch = PURE_DATE_RE.exec(trimmed)
  if (pureMatch) {
    const year = Number(pureMatch[1])
    const month = Number(pureMatch[2])
    const day = Number(pureMatch[3])
    if (!isValidCalendarDate(year, month, day)) {
      return raw
    }
    return new Intl.DateTimeFormat(language, {
      timeZone: 'UTC',
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    }).format(new Date(Date.UTC(year, month - 1, day, 0, 0, 0)))
  }

  const dtMatch = DATETIME_RE.exec(trimmed)
  if (!dtMatch) {
    return raw
  }
  const year = Number(dtMatch[1])
  const month = Number(dtMatch[2])
  const day = Number(dtMatch[3])
  const hour = Number(dtMatch[4])
  const minute = Number(dtMatch[5])
  const hasSeconds = dtMatch[6] !== undefined
  const second = hasSeconds ? Number(dtMatch[6]) : 0
  const ms = dtMatch[7] !== undefined ? Number(dtMatch[7].padEnd(3, '0')) : 0
  if (!isValidCalendarDate(year, month, day) || hour > 23 || minute > 59 || second > 59) {
    return raw
  }

  const suffix = dtMatch[8]
  const wallClockMs = Date.UTC(year, month - 1, day, hour, minute, second, ms)
  const formatOpts: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    ...(hasSeconds ? { second: '2-digit' } : {})
  }

  if (suffix === undefined) {
    return new Intl.DateTimeFormat(language, {
      ...formatOpts,
      timeZone: 'UTC'
    }).format(new Date(wallClockMs))
  }

  let offsetMinutes = 0
  const offsetSign = dtMatch[9]
  if (offsetSign !== undefined) {
    const offsetHours = Number(dtMatch[10] ?? '0')
    const offsetMins = Number(dtMatch[11] ?? '0')
    if (offsetHours > 23 || offsetMins > 59) {
      return raw
    }
    offsetMinutes = (offsetSign === '+' ? 1 : -1) * (offsetHours * 60 + offsetMins)
  }

  if (options?.timeZone !== undefined) {
    try {
      const instantMs = wallClockMs - offsetMinutes * 60_000
      return new Intl.DateTimeFormat(language, {
        ...formatOpts,
        timeZone: options.timeZone
      }).format(new Date(instantMs))
    } catch {
      return raw
    }
  }

  const formattedWallClock = new Intl.DateTimeFormat(language, {
    ...formatOpts,
    timeZone: 'UTC'
  }).format(new Date(wallClockMs))
  return `${formattedWallClock} ${suffix}`
}

const EXACT_INT_RE = /^[+-]?\d+$/
const EXACT_DECIMAL_RE = /^([+-]?)(\d+)\.(\d+)$/

export function formatDisplayNumber(
  value: NumericFieldValue,
  language: SupportedDisplayLanguage
): string {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return String(value)
    }
    const normalized = Object.is(value, -0) ? 0 : value
    return new Intl.NumberFormat(language, { maximumFractionDigits: 20 }).format(normalized)
  }

  const trimmed = value.raw.trim()
  if (EXACT_INT_RE.test(trimmed)) {
    return new Intl.NumberFormat(language).format(BigInt(trimmed))
  }
  const decMatch = EXACT_DECIMAL_RE.exec(trimmed)
  if (decMatch) {
    const sign = decMatch[1]
    const intDigits = decMatch[2]
    const fracDigits = decMatch[3]
    if (intDigits !== undefined && fracDigits !== undefined) {
      const formatter = new Intl.NumberFormat(language)
      const minusSign =
        sign === '-'
          ? (formatter.formatToParts(-1).find((part) => part.type === 'minusSign')?.value ?? '-')
          : ''
      const decimalSep =
        formatter.formatToParts(1.1).find((part) => part.type === 'decimal')?.value ?? '.'
      return `${minusSign}${formatter.format(BigInt(intDigits))}${decimalSep}${fracDigits}`
    }
  }
  return value.raw
}

export function formatDisplayFieldValue(
  kind: FieldKind,
  value: FieldValue,
  language: SupportedDisplayLanguage
): string {
  if (kind === 'number' && (typeof value === 'number' || isExactNumberValue(value))) {
    return formatDisplayNumber(value, language)
  }
  if (kind === 'date' && typeof value === 'string') {
    return formatDisplayDate(value, language)
  }
  if (kind === 'choice' && Array.isArray(value)) {
    return value.join(', ')
  }
  if (kind === 'boolean' && typeof value === 'boolean') {
    return String(value)
  }
  if (typeof value === 'string') {
    return value
  }
  if (typeof value === 'number' || isExactNumberValue(value)) {
    return formatDisplayNumber(value, language)
  }
  if (Array.isArray(value)) {
    return value.join(', ')
  }
  return String(value)
}

function appendDetail(message: string, detail: string | undefined): string {
  return detail ? `${message} (${detail})` : message
}

const DIRECTORY_ERROR_KEYS = {
  'invalid-path': 'errors.invalidPath',
  'empty-directory': 'errors.emptyDirectory',
  'inspect-failed': 'errors.directoryReadFailed',
  'load-records-failed': 'errors.loadRecordsFailed',
  'unreadable-directory': 'errors.inspection.unreadable-directory',
  'missing-vault-key': 'errors.inspection.missing-vault-key',
  'missing-config-file': 'errors.inspection.missing-config-file',
  'unreadable-config': 'errors.inspection.unreadable-config',
  'unsupported-version': 'errors.inspection.unsupported-version',
  'invalid-schema': 'errors.inspection.invalid-schema',
  'invalid-views': 'errors.inspection.invalid-views',
  'invalid-settings': 'errors.inspection.invalid-settings',
  'invalid-vault-key': 'errors.inspection.invalid-vault-key'
} as const satisfies Record<DirectoryErrorCode, string>

export function formatDirectoryError(t: TFunction, error: CabinetDirectoryError): string {
  const message = t(DIRECTORY_ERROR_KEYS[error.code])
  return appendDetail(message, error.detail)
}

const VALIDATION_ERROR_KEYS = {
  'invalid-number': 'validation.invalidNumber',
  'invalid-exact-number': 'validation.invalidNumber',
  'non-finite-number': 'validation.invalidNumber',
  'invalid-boolean': 'validation.invalidBoolean',
  'invalid-choice': 'validation.invalidChoice',
  'invalid-choice-item': 'validation.invalidChoice',
  'invalid-string': 'validation.invalidText',
  'unknown-kind': 'validation.invalidValue',
  'invalid-local-entry': 'validation.invalidValue'
} as const satisfies Record<FieldValidationErrorCode, string>

export function formatValidationError(
  t: TFunction,
  error:
    | { readonly kind: 'required'; readonly fieldLabel: string }
    | {
        readonly kind: 'field-validation'
        readonly fieldLabel: string
        readonly code?: FieldValidationErrorCode
      }
): string {
  if (error.kind === 'required') {
    return t('validation.required', { field: error.fieldLabel })
  }
  const key = error.code ? VALIDATION_ERROR_KEYS[error.code] : 'validation.invalidValue'
  return t(key, { field: error.fieldLabel })
}

export type WorkbenchActionFailureReason =
  | 'no-directory'
  | 'unauthorized'
  | 'stale'
  | 'conflict'
  | 'corrupt'
  | 'validation'
  | 'not-found'
  | 'cancelled'
  | 'unimplemented'
  | 'unsupported'
  | 'unavailable'
  | 'failed'
  | 'field-locked'
  | 'in-use'
  | 'invalid-icon'
  | 'decrypt-failed'
  | 'field-kind-mismatch'
  | 'persist-failed'

export type WorkbenchActionResult<T = void> =
  | (T extends void ? { readonly ok: true } : { readonly ok: true; readonly data: T })
  | {
      readonly ok: false
      readonly reason: WorkbenchActionFailureReason
      readonly detail?: string
    }

const WORKBENCH_ACTION_ERROR_KEYS = {
  'no-directory': 'errors.noDirectory',
  unauthorized: 'errors.protection.unauthorized',
  stale: 'errors.workbench.stale',
  conflict: 'errors.workbench.conflict',
  corrupt: 'errors.workbench.corrupt',
  validation: 'errors.workbench.validation',
  'not-found': 'errors.workbench.notFound',
  cancelled: 'errors.protection.cancelled',
  unimplemented: 'errors.protection.unimplemented',
  unsupported: 'errors.protection.unsupported',
  unavailable: 'errors.protection.unavailable',
  failed: 'errors.protection.failed',
  'field-locked': 'errors.workbench.fieldLocked',
  'in-use': 'errors.workbench.inUse',
  'invalid-icon': 'errors.workbench.invalidIcon',
  'decrypt-failed': 'errors.workbench.decryptFailed',
  'field-kind-mismatch': 'errors.workbench.fieldKindMismatch',
  'persist-failed': 'errors.workbench.persistFailed'
} as const satisfies Record<WorkbenchActionFailureReason, string>

export function formatWorkbenchActionError(
  t: TFunction,
  reason: WorkbenchActionFailureReason,
  detail?: string
): string {
  return appendDetail(t(WORKBENCH_ACTION_ERROR_KEYS[reason]), detail)
}
