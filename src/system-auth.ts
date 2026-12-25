import { execFile as nodeExecFile } from 'node:child_process'

import enLocale from './locales/en.json'
import zhCNLocale from './locales/zh-CN.json'

export type SystemAuthLanguage = 'en' | 'zh-CN'

export type SystemAuthReasonKey =
  | 'view-secret'
  | 'enable-auth'
  | 'disable-auth'
  | 'view-recovery'
  | 'verify-host'

export const SYSTEM_AUTH_REASONS_BY_LOCALE: Readonly<
  Record<SystemAuthLanguage, Readonly<Record<SystemAuthReasonKey, string>>>
> = Object.freeze({
  en: Object.freeze({ ...enLocale.systemAuth.reasons }),
  'zh-CN': Object.freeze({ ...zhCNLocale.systemAuth.reasons })
})

export type SystemAuthBiometryType = 'none' | 'touch-id' | 'face-id' | 'optic-id' | 'unknown'

export interface SystemAuthCapability {
  readonly supported: boolean
  readonly platform: string
  readonly reason: 'unimplemented' | 'unsupported-platform' | 'unavailable' | 'available'
  readonly biometryType?: SystemAuthBiometryType
}

export type SystemAuthOutcome =
  | { readonly ok: true }
  | {
      readonly ok: false
      readonly reason: 'unimplemented' | 'unsupported' | 'unavailable' | 'cancelled' | 'failed'
      readonly message?: string
    }

export interface SystemAuthProvider {
  readonly getCapability: () => Promise<SystemAuthCapability>
  readonly authenticate: (
    reasonKey: SystemAuthReasonKey,
    options?: { readonly language?: SystemAuthLanguage }
  ) => Promise<SystemAuthOutcome>
}

export interface ExecFileResult {
  readonly error: (Error & { readonly killed?: boolean; readonly code?: number | string }) | null
  readonly stdout: string
  readonly stderr: string
}

export type ExecFileFn = (
  file: string,
  args: readonly string[],
  options: { readonly encoding: 'utf8'; readonly timeout: number; readonly maxBuffer: number },
  stdin: string
) => Promise<ExecFileResult>

export interface MacOsSystemAuthOptions {
  readonly execFile?: ExecFileFn
  readonly platform?: string
  readonly interactiveTimeoutMs?: number
  readonly probeTimeoutMs?: number
  readonly getLanguage?: () => SystemAuthLanguage
}

const DEFAULT_INTERACTIVE_TIMEOUT_MS = 120_000
const MIN_INTERACTIVE_TIMEOUT_MS = 100
const MAX_INTERACTIVE_TIMEOUT_MS = 300_000
const DEFAULT_PROBE_TIMEOUT_MS = 5000
const EXEC_TIMEOUT_BUFFER_MS = 5000
const MAX_OUTPUT_BUFFER_BYTES = 8192

const JXA_PROBE_SCRIPT = `ObjC.import('Foundation')
ObjC.import('LocalAuthentication')

function run() {
  const ctx = $.LAContext.alloc.init
  const policy = Number($.LAPolicyDeviceOwnerAuthentication)
  if (policy !== 2) {
    return JSON.stringify({ mode: 'probe', canEvaluate: false, biometryType: null })
  }
  try {
    const err = Ref()
    const canEvaluate = ctx.canEvaluatePolicyError(policy, err) === true
    const rawBiometry = typeof ctx.biometryType === 'number' ? ctx.biometryType : Number(ctx.biometryType)
    return JSON.stringify({
      mode: 'probe',
      canEvaluate: canEvaluate,
      biometryType: Number.isFinite(rawBiometry) ? rawBiometry : null
    })
  } finally {
    ctx.invalidate
  }
}`

const JXA_INTERACTIVE_SCRIPT =
  "ObjC.import('Foundation')\n" +
  "ObjC.import('LocalAuthentication')\n\n" +
  'const REASONS_BY_LANG = Object.freeze({\n' +
  '  en: Object.freeze(' +
  JSON.stringify(SYSTEM_AUTH_REASONS_BY_LOCALE.en) +
  '),\n' +
  "  'zh-CN': Object.freeze(" +
  JSON.stringify(SYSTEM_AUTH_REASONS_BY_LOCALE['zh-CN']) +
  ')\n' +
  '})\n\n' +
  'function run(args) {\n' +
  "  if (args.length < 3 || args.length > 4 || args[0] !== '--interactive') {\n" +
  "    throw new Error('Missing interactive selection')\n" +
  '  }\n' +
  '  const reasonKey = args[1]\n' +
  '  const lang = args[2]\n' +
  '  if (!Object.prototype.hasOwnProperty.call(REASONS_BY_LANG, lang)) {\n' +
  "    throw new Error('Unknown language')\n" +
  '  }\n' +
  '  const reasons = REASONS_BY_LANG[lang]\n' +
  '  if (!Object.prototype.hasOwnProperty.call(reasons, reasonKey)) {\n' +
  "    throw new Error('Unknown reason key')\n" +
  '  }\n' +
  '  const why = reasons[reasonKey]\n' +
  '  let limit = 120000\n' +
  '  if (args.length === 4) {\n' +
  '    const rawLimit = args[3]\n' +
  "    if (typeof rawLimit !== 'string' || !/^[0-9]+$/.test(rawLimit)) {\n" +
  "      throw new Error('Invalid timeout limit')\n" +
  '    }\n' +
  '    const parsedLimit = Number(rawLimit)\n' +
  '    if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 100 || parsedLimit > 300000) {\n' +
  "      throw new Error('Out-of-range timeout limit')\n" +
  '    }\n' +
  '    limit = parsedLimit\n' +
  '  }\n' +
  '  const ctx = $.LAContext.alloc.init\n' +
  '  const loop = $.NSRunLoop.currentRunLoop\n' +
  '  const dates = $.NSDate\n' +
  '  const policy = Number($.LAPolicyDeviceOwnerAuthentication)\n' +
  '  let calls = 0, result = null, failure = null\n' +
  "  const reply = ObjC.block(['void', ['bool', 'id']], function(ok, err) {\n" +
  '    result = ok\n' +
  '    failure = err\n' +
  '    calls += 1\n' +
  '  })\n' +
  "  if (typeof reply !== 'function' || policy !== 2) {\n" +
  "    throw new Error('Unsupported bridge or policy')\n" +
  '  }\n' +
  '  const start = Date.now()\n' +
  '  try {\n' +
  '    ctx.evaluatePolicyLocalizedReasonReply(policy, why, reply)\n' +
  '    while (calls === 0 && Date.now() - start < limit) {\n' +
  '      loop.runUntilDate(dates.dateWithTimeIntervalSinceNow(0.035))\n' +
  '    }\n' +
  '    const elapsedMs = Date.now() - start\n' +
  '    // JXA may represent Objective-C nil as a truthy bridge object.\n' +
  "    const nilWrapper = failure != null && typeof failure.isNil === 'function' && failure.isNil() === true\n" +
  '    const absent = failure == null || nilWrapper\n' +
  '    const code = absent ? null : Number(failure.code)\n' +
  '    const ok = calls === 1 && result === true && absent && elapsedMs >= 0 && elapsedMs < limit\n' +
  '    return JSON.stringify({\n' +
  "      mode: 'interactive',\n" +
  '      calls: calls,\n' +
  "      outcome: typeof result === 'boolean' ? result : null,\n" +
  "      errorKind: nilWrapper ? 'objc-nil' : absent ? 'empty' : 'error',\n" +
  "      errorCode: absent ? null : Number.isFinite(code) ? code : 'unknown',\n" +
  '      verified: ok,\n' +
  '      elapsedMs: elapsedMs\n' +
  '    })\n' +
  '  } finally {\n' +
  '    ctx.invalidate\n' +
  '  }\n' +
  '}'

function defaultRuntimePlatform(): string {
  return typeof process !== 'undefined' ? process.platform : 'unknown'
}

function mapBiometryType(raw: unknown): SystemAuthBiometryType {
  switch (raw) {
    case 0:
      return 'none'
    case 1:
      return 'touch-id'
    case 2:
      return 'face-id'
    case 4:
      return 'optic-id'
    default:
      return 'unknown'
  }
}

function parseJsonRecord(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null
    }
    const record: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(parsed)) {
      record[key] = value
    }
    return record
  } catch {
    return null
  }
}

function isSystemAuthLanguage(value: unknown): value is SystemAuthLanguage {
  return value === 'en' || value === 'zh-CN'
}

function isReasonKey(value: unknown): value is SystemAuthReasonKey {
  return typeof value === 'string' && Object.hasOwn(SYSTEM_AUTH_REASONS_BY_LOCALE.en, value)
}

function validateInteractiveTimeoutMs(raw: number | undefined): number {
  const value = raw ?? DEFAULT_INTERACTIVE_TIMEOUT_MS
  if (
    !Number.isSafeInteger(value) ||
    value < MIN_INTERACTIVE_TIMEOUT_MS ||
    value > MAX_INTERACTIVE_TIMEOUT_MS
  ) {
    throw new RangeError(
      `interactiveTimeoutMs must be a safe integer between ${MIN_INTERACTIVE_TIMEOUT_MS} and ${MAX_INTERACTIVE_TIMEOUT_MS}`
    )
  }
  return value
}

function validateProbeTimeoutMs(raw: number | undefined): number {
  const value = raw ?? DEFAULT_PROBE_TIMEOUT_MS
  if (!Number.isSafeInteger(value) || value < 100 || value > 60_000) {
    throw new RangeError('probeTimeoutMs must be a safe integer between 100 and 60000')
  }
  return value
}

const defaultExecFile: ExecFileFn = (file, args, options, stdin) =>
  new Promise<ExecFileResult>((resolve) => {
    try {
      const child = nodeExecFile(
        file,
        [...args],
        {
          encoding: options.encoding,
          timeout: options.timeout,
          maxBuffer: options.maxBuffer
        },
        (err, stdout, stderr) => {
          resolve({
            error: err ?? null,
            stdout: typeof stdout === 'string' ? stdout : String(stdout),
            stderr: typeof stderr === 'string' ? stderr : String(stderr)
          })
        }
      )
      child.stdin?.on('error', () => {})
      child.stdin?.end(stdin)
    } catch (err) {
      resolve({
        error: err instanceof Error ? err : new Error(String(err)),
        stdout: '',
        stderr: ''
      })
    }
  })

export function createStubSystemAuthProvider(
  platform?: string,
  reason: 'unimplemented' | 'unsupported-platform' = 'unimplemented'
): SystemAuthProvider {
  const resolvedPlatform = platform ?? 'unknown'
  const authReason = reason === 'unsupported-platform' ? 'unsupported' : 'unimplemented'
  return {
    getCapability: () =>
      Promise.resolve({
        supported: false,
        platform: resolvedPlatform,
        reason
      }),
    authenticate: (
      _reasonKey: SystemAuthReasonKey,
      _options?: { readonly language?: SystemAuthLanguage }
    ) =>
      Promise.resolve({
        ok: false,
        reason: authReason
      })
  }
}

export function createMacOsSystemAuthProvider(
  options?: MacOsSystemAuthOptions
): SystemAuthProvider {
  const resolvedPlatform = options?.platform ?? defaultRuntimePlatform()
  const execFileFn = options?.execFile ?? defaultExecFile
  const interactiveTimeoutMs = validateInteractiveTimeoutMs(options?.interactiveTimeoutMs)
  const probeTimeoutMs = validateProbeTimeoutMs(options?.probeTimeoutMs)

  if (resolvedPlatform !== 'darwin') {
    return createStubSystemAuthProvider(resolvedPlatform, 'unsupported-platform')
  }

  return {
    getCapability: async () => {
      let result: ExecFileResult
      try {
        result = await execFileFn(
          '/usr/bin/osascript',
          ['-l', 'JavaScript', '-'],
          {
            encoding: 'utf8',
            timeout: probeTimeoutMs,
            maxBuffer: MAX_OUTPUT_BUFFER_BYTES
          },
          JXA_PROBE_SCRIPT
        )
      } catch {
        return {
          supported: false,
          platform: 'darwin',
          reason: 'unavailable'
        }
      }

      if (result.error !== null) {
        return {
          supported: false,
          platform: 'darwin',
          reason: 'unavailable'
        }
      }

      const data = parseJsonRecord(result.stdout)
      if (!data || data['mode'] !== 'probe' || data['canEvaluate'] !== true) {
        return {
          supported: false,
          platform: 'darwin',
          reason: 'unavailable'
        }
      }

      return {
        supported: true,
        platform: 'darwin',
        reason: 'available',
        biometryType: mapBiometryType(data['biometryType'])
      }
    },

    authenticate: async (
      reasonKey: SystemAuthReasonKey,
      authOptions?: { readonly language?: SystemAuthLanguage }
    ) => {
      if (!isReasonKey(reasonKey)) {
        return { ok: false, reason: 'failed', message: 'unknown-reason' }
      }
      const lang: unknown = authOptions?.language ?? options?.getLanguage?.() ?? 'en'
      if (!isSystemAuthLanguage(lang)) {
        return { ok: false, reason: 'failed', message: 'unknown-language' }
      }

      const args =
        interactiveTimeoutMs === DEFAULT_INTERACTIVE_TIMEOUT_MS
          ? ['-l', 'JavaScript', '-', '--interactive', reasonKey, lang]
          : [
              '-l',
              'JavaScript',
              '-',
              '--interactive',
              reasonKey,
              lang,
              String(interactiveTimeoutMs)
            ]

      let result: ExecFileResult
      try {
        result = await execFileFn(
          '/usr/bin/osascript',
          args,
          {
            encoding: 'utf8',
            timeout: interactiveTimeoutMs + EXEC_TIMEOUT_BUFFER_MS,
            maxBuffer: MAX_OUTPUT_BUFFER_BYTES
          },
          JXA_INTERACTIVE_SCRIPT
        )
      } catch {
        return { ok: false, reason: 'failed', message: 'exec-error' }
      }

      if (result.error !== null) {
        return {
          ok: false,
          reason: 'failed',
          message: result.error.killed ? 'interrupted-or-timed-out' : 'script-error'
        }
      }

      const data = parseJsonRecord(result.stdout)
      const elapsedMs = data?.['elapsedMs']
      if (
        !data ||
        data['mode'] !== 'interactive' ||
        data['calls'] !== 1 ||
        typeof elapsedMs !== 'number' ||
        !Number.isSafeInteger(elapsedMs) ||
        elapsedMs < 0 ||
        elapsedMs >= interactiveTimeoutMs
      ) {
        return { ok: false, reason: 'failed', message: 'incomplete-or-late-callback' }
      }

      const errorKind = data['errorKind']
      const errorCode = data['errorCode']
      if (
        data['outcome'] === true &&
        data['verified'] === true &&
        (errorKind === 'objc-nil' || errorKind === 'empty') &&
        errorCode === null
      ) {
        return { ok: true }
      }

      if (errorCode === -2 || errorCode === -4 || errorCode === -9) {
        return { ok: false, reason: 'cancelled' }
      }
      if (
        errorCode === -5 ||
        errorCode === -6 ||
        errorCode === -7 ||
        errorCode === -8 ||
        errorCode === -1004
      ) {
        return { ok: false, reason: 'unavailable' }
      }
      return { ok: false, reason: 'failed' }
    }
  }
}

export function createPlatformSystemAuthProvider(
  options?: MacOsSystemAuthOptions
): SystemAuthProvider {
  const resolvedPlatform = options?.platform ?? defaultRuntimePlatform()
  if (resolvedPlatform === 'darwin') {
    return createMacOsSystemAuthProvider({ ...options, platform: resolvedPlatform })
  }
  return createStubSystemAuthProvider(resolvedPlatform, 'unsupported-platform')
}
