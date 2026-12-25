import { runInNewContext } from 'node:vm'

import { describe, expect, it, vi } from 'vitest'

import { isExplicitlyUnsupportedSystemAuth } from '@/protection'
import {
  createMacOsSystemAuthProvider,
  createStubSystemAuthProvider,
  SYSTEM_AUTH_REASONS_BY_LOCALE
} from '@/system-auth'
import type { ExecFileFn, ExecFileResult, SystemAuthReasonKey } from '@/system-auth'

function okExec(stdout: string): ExecFileResult {
  return { error: null, stdout, stderr: '' }
}

function makeInteractiveStdout(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    mode: 'interactive',
    calls: 1,
    outcome: true,
    errorKind: 'objc-nil',
    errorCode: null,
    verified: true,
    elapsedMs: 120,
    ...overrides
  })
}

describe('createStubSystemAuthProvider', () => {
  it('returns unimplemented capability for default and custom platforms', async () => {
    const defaultProvider = createStubSystemAuthProvider()
    await expect(defaultProvider.getCapability()).resolves.toEqual({
      supported: false,
      platform: 'unknown',
      reason: 'unimplemented'
    })

    const darwinProvider = createStubSystemAuthProvider('darwin')
    await expect(darwinProvider.getCapability()).resolves.toEqual({
      supported: false,
      platform: 'darwin',
      reason: 'unimplemented'
    })
  })

  it('returns unimplemented outcome when authenticating', async () => {
    const provider = createStubSystemAuthProvider('darwin')
    await expect(provider.authenticate('verify-host')).resolves.toEqual({
      ok: false,
      reason: 'unimplemented'
    })
  })

  it('supports unsupported-platform reason', async () => {
    const provider = createStubSystemAuthProvider('win32', 'unsupported-platform')
    await expect(provider.getCapability()).resolves.toEqual({
      supported: false,
      platform: 'win32',
      reason: 'unsupported-platform'
    })
    await expect(provider.authenticate('view-secret')).resolves.toEqual({
      ok: false,
      reason: 'unsupported'
    })
  })
})

describe('createMacOsSystemAuthProvider (mocked execFile)', () => {
  it('reports unsupported-platform on non-darwin without invoking execFile', async () => {
    const execFile = vi.fn<ExecFileFn>()
    const provider = createMacOsSystemAuthProvider({ platform: 'linux', execFile })

    await expect(provider.getCapability()).resolves.toEqual({
      supported: false,
      platform: 'linux',
      reason: 'unsupported-platform'
    })
    await expect(provider.authenticate('view-secret')).resolves.toEqual({
      ok: false,
      reason: 'unsupported'
    })
    expect(execFile).not.toHaveBeenCalled()
  })

  it('maps getCapability probe biometryType values and unavailable cases', async () => {
    const execFile = vi.fn<ExecFileFn>()
    const provider = createMacOsSystemAuthProvider({ platform: 'darwin', execFile })

    execFile.mockResolvedValueOnce(
      okExec(JSON.stringify({ mode: 'probe', canEvaluate: true, biometryType: 1 }))
    )
    await expect(provider.getCapability()).resolves.toEqual({
      supported: true,
      platform: 'darwin',
      reason: 'available',
      biometryType: 'touch-id'
    })

    execFile.mockResolvedValueOnce(
      okExec(JSON.stringify({ mode: 'probe', canEvaluate: true, biometryType: 0 }))
    )
    await expect(provider.getCapability()).resolves.toEqual({
      supported: true,
      platform: 'darwin',
      reason: 'available',
      biometryType: 'none'
    })

    execFile.mockResolvedValueOnce(
      okExec(JSON.stringify({ mode: 'probe', canEvaluate: true, biometryType: 2 }))
    )
    await expect(provider.getCapability()).resolves.toEqual({
      supported: true,
      platform: 'darwin',
      reason: 'available',
      biometryType: 'face-id'
    })

    execFile.mockResolvedValueOnce(
      okExec(JSON.stringify({ mode: 'probe', canEvaluate: true, biometryType: 4 }))
    )
    await expect(provider.getCapability()).resolves.toEqual({
      supported: true,
      platform: 'darwin',
      reason: 'available',
      biometryType: 'optic-id'
    })

    execFile.mockResolvedValueOnce(
      okExec(JSON.stringify({ mode: 'probe', canEvaluate: false, biometryType: 0 }))
    )
    await expect(provider.getCapability()).resolves.toEqual({
      supported: false,
      platform: 'darwin',
      reason: 'unavailable'
    })

    execFile.mockResolvedValueOnce({
      error: new Error('osascript failed'),
      stdout: '',
      stderr: 'boom'
    })
    await expect(provider.getCapability()).resolves.toEqual({
      supported: false,
      platform: 'darwin',
      reason: 'unavailable'
    })

    execFile.mockRejectedValueOnce(new Error('spawn ENOENT'))
    await expect(provider.getCapability()).resolves.toEqual({
      supported: false,
      platform: 'darwin',
      reason: 'unavailable'
    })
  })

  it.each([
    { label: 'Objective-C nil', ok: true, error: { isNil: () => true }, expected: { ok: true } },
    {
      label: 'interaction denied',
      ok: false,
      error: { code: -1004 },
      expected: { ok: false, reason: 'unavailable' }
    },
    {
      label: 'invalidated context',
      ok: false,
      error: { code: -10 },
      expected: { ok: false, reason: 'failed' }
    },
    {
      label: 'unrecognized error on success',
      ok: true,
      error: { code: NaN },
      expected: { ok: false, reason: 'failed' }
    }
  ])('handles $label in the JXA callback', async ({ ok, error, expected }) => {
    // Execute the actual provider script. Only the native bridge is simulated.
    const execFile: ExecFileFn = (_file, args, _options, stdin) => {
      const context = {
        evaluatePolicyLocalizedReasonReply(
          _policy: number,
          _reason: string,
          reply: (success: boolean, failure: unknown) => void
        ) {
          reply(ok, error)
        }
      }
      const stdout: unknown = runInNewContext(
        `${stdin}\nrun(args)`,
        {
          args: args.slice(3),
          ObjC: {
            import: vi.fn<(framework: string) => void>(),
            block: (_signature: unknown, callback: unknown) => callback
          },
          $: {
            LAContext: { alloc: { init: context } },
            NSRunLoop: { currentRunLoop: {} },
            LAPolicyDeviceOwnerAuthentication: 2
          }
        },
        { timeout: 1000 }
      )
      if (typeof stdout !== 'string') throw new Error('Expected a JXA result')
      return Promise.resolve(okExec(stdout))
    }
    const provider = createMacOsSystemAuthProvider({ platform: 'darwin', execFile })
    await expect(provider.authenticate('view-secret')).resolves.toEqual(expected)
  })

  it('succeeds on verified objc-nil response and keeps JXA stdin fixed without interpolation', async () => {
    const execFile = vi.fn<ExecFileFn>().mockResolvedValue(okExec(makeInteractiveStdout()))
    const provider = createMacOsSystemAuthProvider({ platform: 'darwin', execFile })

    await expect(provider.authenticate('view-secret')).resolves.toEqual({ ok: true })
    await expect(provider.authenticate('enable-auth')).resolves.toEqual({ ok: true })

    expect(execFile).toHaveBeenCalledTimes(2)
    const firstCall = execFile.mock.calls[0]
    const secondCall = execFile.mock.calls[1]
    if (!firstCall || !secondCall) {
      throw new Error('Expected two execFile calls')
    }

    expect(firstCall[0]).toBe('/usr/bin/osascript')
    expect(firstCall[1]).toEqual(['-l', 'JavaScript', '-', '--interactive', 'view-secret', 'en'])
    expect(secondCall[1]).toEqual(['-l', 'JavaScript', '-', '--interactive', 'enable-auth', 'en'])
    expect(firstCall[3]).toBe(secondCall[3])

    const expectedKeys: readonly SystemAuthReasonKey[] = [
      'view-secret',
      'enable-auth',
      'disable-auth',
      'view-recovery',
      'verify-host'
    ]
    for (const locale of ['en', 'zh-CN'] as const) {
      for (const key of expectedKeys) {
        const reason = SYSTEM_AUTH_REASONS_BY_LOCALE[locale][key]
        expect(typeof reason).toBe('string')
        expect(reason.trim().length).toBeGreaterThan(0)
        expect(firstCall[3]).toContain(reason)
      }
    }
    expect(firstCall[3]).not.toContain('${')
  })

  it('passes validated language from getLanguage callback and explicit option with identical fixed stdin', async () => {
    const execFile = vi.fn<ExecFileFn>().mockResolvedValue(okExec(makeInteractiveStdout()))
    let activeLang: 'en' | 'zh-CN' = 'zh-CN'
    const provider = createMacOsSystemAuthProvider({
      platform: 'darwin',
      execFile,
      getLanguage: () => activeLang
    })

    await expect(provider.authenticate('view-secret')).resolves.toEqual({ ok: true })
    activeLang = 'en'
    await expect(provider.authenticate('view-recovery')).resolves.toEqual({ ok: true })
    await expect(provider.authenticate('disable-auth', { language: 'zh-CN' })).resolves.toEqual({
      ok: true
    })

    expect(execFile).toHaveBeenCalledTimes(3)
    const [call1, call2, call3] = execFile.mock.calls
    if (!call1 || !call2 || !call3) throw new Error('Expected three execFile calls')
    expect(call1[1]).toEqual(['-l', 'JavaScript', '-', '--interactive', 'view-secret', 'zh-CN'])
    expect(call2[1]).toEqual(['-l', 'JavaScript', '-', '--interactive', 'view-recovery', 'en'])
    expect(call3[1]).toEqual(['-l', 'JavaScript', '-', '--interactive', 'disable-auth', 'zh-CN'])
    expect(call1[3]).toBe(call2[3])
    expect(call2[3]).toBe(call3[3])
    expect(call1[3]).not.toContain('${')
  })

  it('maps cancellation error codes (-2, -4, -9) to cancelled', async () => {
    await Promise.all(
      [-2, -4, -9].map(async (code) => {
        const execFile = vi.fn<ExecFileFn>().mockResolvedValue(
          okExec(
            makeInteractiveStdout({
              outcome: false,
              errorKind: 'error',
              errorCode: code,
              verified: false
            })
          )
        )
        const provider = createMacOsSystemAuthProvider({ platform: 'darwin', execFile })
        await expect(provider.authenticate('view-secret')).resolves.toEqual({
          ok: false,
          reason: 'cancelled'
        })
      })
    )
  })

  it('maps unavailable error codes (-1004, -6, -5) to unavailable', async () => {
    await Promise.all(
      [-1004, -6, -5].map(async (code) => {
        const execFile = vi.fn<ExecFileFn>().mockResolvedValue(
          okExec(
            makeInteractiveStdout({
              outcome: false,
              errorKind: 'error',
              errorCode: code,
              verified: false
            })
          )
        )
        const provider = createMacOsSystemAuthProvider({ platform: 'darwin', execFile })
        await expect(provider.authenticate('view-secret')).resolves.toEqual({
          ok: false,
          reason: 'unavailable'
        })
      })
    )
  })

  it('returns failed for -10, timeout/killed, malformed JSON, calls=0/2, and late elapsedMs', async () => {
    const providerLimit = 500
    const badResults: ExecFileResult[] = [
      okExec(
        makeInteractiveStdout({
          outcome: false,
          errorKind: 'error',
          errorCode: -10,
          verified: false
        })
      ),
      {
        error: Object.assign(new Error('killed'), { killed: true }),
        stdout: '',
        stderr: ''
      },
      okExec('{not-valid-json'),
      okExec(makeInteractiveStdout({ calls: 0, verified: false })),
      okExec(makeInteractiveStdout({ calls: 2, verified: false })),
      okExec(makeInteractiveStdout({ elapsedMs: providerLimit }))
    ]

    await Promise.all(
      badResults.map(async (result) => {
        const execFile = vi.fn<ExecFileFn>().mockResolvedValue(result)
        const provider = createMacOsSystemAuthProvider({
          platform: 'darwin',
          execFile,
          interactiveTimeoutMs: providerLimit
        })
        const outcome = await provider.authenticate('view-secret')
        expect(outcome).toMatchObject({ ok: false, reason: 'failed' })
      })
    )
  })

  it('rejects unknown reason keys and unknown languages before invoking execFile', async () => {
    const execFile = vi.fn<ExecFileFn>()
    const provider = createMacOsSystemAuthProvider({ platform: 'darwin', execFile })
    const injected: string = 'custom-reason"); process.exit(1); //'

    const badReason: unknown = await Reflect.apply(provider.authenticate, provider, [injected])
    expect(badReason).toMatchObject({ ok: false, reason: 'failed', message: 'unknown-reason' })

    const badOptLang: unknown = await Reflect.apply(provider.authenticate, provider, [
      'view-secret',
      { language: 'fr' }
    ])
    expect(badOptLang).toMatchObject({ ok: false, reason: 'failed', message: 'unknown-language' })

    const badCallbackProvider = createMacOsSystemAuthProvider({
      platform: 'darwin',
      execFile,
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      getLanguage: () => 'fr' as 'en'
    })
    const badCbLang = await badCallbackProvider.authenticate('view-secret')
    expect(badCbLang).toMatchObject({ ok: false, reason: 'failed', message: 'unknown-language' })

    expect(execFile).not.toHaveBeenCalled()
  })

  it('classifies explicitly unsupported OS vs macOS temporary unavailable', () => {
    expect(
      isExplicitlyUnsupportedSystemAuth({
        supported: false,
        platform: 'linux',
        reason: 'unsupported-platform'
      })
    ).toBe(true)
    expect(
      isExplicitlyUnsupportedSystemAuth({
        supported: false,
        platform: 'win32',
        reason: 'unimplemented'
      })
    ).toBe(true)
    expect(
      isExplicitlyUnsupportedSystemAuth({
        supported: false,
        platform: 'darwin',
        reason: 'unavailable'
      })
    ).toBe(false)
    expect(
      isExplicitlyUnsupportedSystemAuth({
        supported: true,
        platform: 'darwin',
        reason: 'available',
        biometryType: 'touch-id'
      })
    ).toBe(false)
  })
})
