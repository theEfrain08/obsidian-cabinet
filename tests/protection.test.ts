import { describe, expect, it, vi } from 'vitest'

import {
  createProtectionSession,
  createVaultKeyBundle,
  decryptFieldValue,
  encryptFieldValue,
  formatRecoveryCredential,
  importFieldCryptoKey,
  isExplicitlyUnsupportedSystemAuth,
  maskRecoveryCredential,
  normalizeRecoveryCredential,
  parseCipherEnvelopeHeader,
  parseVaultKeyMarkdown,
  ProtectionError,
  secretStorageIdForKey,
  unwrapVaultKey,
  wipeBytes
} from '@/protection'
import type { FieldCipherContext, FieldDecryptContext } from '@/protection'
import { FieldValidationError } from '@/records'
import type {
  ExactNumberValue,
  FieldKind,
  FieldValue,
  ParsedRecord,
  StoredFieldEntry
} from '@/records'
import { createCabinetStore } from '@/store'
import type { SystemAuthOutcome, SystemAuthProvider } from '@/system-auth'

import { createStubSecretStorage } from './fixtures/obsidian-stub'
import { TEST_KDF_ITERATIONS } from './fixtures/plugin'

function makeSystemAuth(options?: {
  readonly supported?: boolean
  readonly platform?: 'darwin' | 'win32' | 'linux'
  readonly reason?: 'available' | 'unsupported-platform' | 'unimplemented' | 'unavailable'
  readonly outcomes?: SystemAuthOutcome[]
  readonly onAuthenticate?: (reasonKey: string) => Promise<SystemAuthOutcome>
  readonly onGetCapability?: SystemAuthProvider['getCapability']
}): SystemAuthProvider {
  const supported = options?.supported ?? true
  const queue = [
    ...(options?.outcomes ?? [supported ? { ok: true } : { ok: false, reason: 'unsupported' }])
  ]
  return {
    getCapability: vi.fn<SystemAuthProvider['getCapability']>(() => {
      if (options?.onGetCapability) {
        return options.onGetCapability()
      }
      return Promise.resolve(
        supported
          ? {
              supported: true,
              platform: options?.platform ?? 'darwin',
              reason: 'available',
              biometryType: 'touch-id'
            }
          : {
              supported: false,
              platform: options?.platform ?? 'linux',
              reason: options?.reason ?? 'unsupported-platform'
            }
      )
    }),
    authenticate: vi.fn<SystemAuthProvider['authenticate']>(async (reasonKey) => {
      if (options?.onAuthenticate) {
        return await options.onAuthenticate(reasonKey)
      }
      return queue.shift() ?? { ok: true }
    })
  }
}

describe('protection crypto primitives', () => {
  it('round-trips string, number, ExactNumberValue, boolean, and ordered choice array with AES-256-GCM', async () => {
    const bundle = await createVaultKeyBundle({ kdfIterations: TEST_KDF_ITERATIONS })
    const key = await importFieldCryptoKey(bundle.dekBytes)
    const ctx: FieldCipherContext = {
      recordId: 'record-a',
      scope: 'field',
      targetId: 'f1'
    }
    const exact: ExactNumberValue = { kind: 'exact-number', raw: '9007199254740993.1200' }
    const values: [FieldKind, FieldValue][] = [
      ['text', 'Confidential text'],
      ['number', 42.5],
      ['number', exact],
      ['boolean', true],
      ['boolean', false],
      ['choice', ['Production', 'Test']]
    ]

    try {
      await Promise.all(
        values.map(async ([kind, value]) => {
          const envelope = await encryptFieldValue(key, bundle.config.keyId, value, ctx, kind)
          expect(parseCipherEnvelopeHeader(envelope)).toEqual({ keyId: bundle.config.keyId })
          const decrypted = await decryptFieldValue(key, bundle.config.keyId, envelope, {
            ...ctx,
            expectedKind: kind
          })
          expect(decrypted).toEqual(value)
        })
      )
    } finally {
      wipeBytes(bundle.dekBytes)
    }
  })

  it('binds ciphertext via AAD and rejects tampered envelopes with ProtectionError', async () => {
    const bundle = await createVaultKeyBundle({ kdfIterations: TEST_KDF_ITERATIONS })
    const key = await importFieldCryptoKey(bundle.dekBytes)
    const ctxA: FieldDecryptContext = {
      expectedKind: 'password',
      recordId: 'rec-a',
      scope: 'field',
      targetId: 'f-secret'
    }
    const ctxB: FieldDecryptContext = {
      expectedKind: 'password',
      recordId: 'rec-b',
      scope: 'field',
      targetId: 'f-secret'
    }
    const ctxOtherField: FieldDecryptContext = {
      expectedKind: 'password',
      recordId: 'rec-a',
      scope: 'field',
      targetId: 'f-other'
    }
    const ctxOtherScope: FieldDecryptContext = {
      expectedKind: 'password',
      recordId: 'rec-a',
      scope: 'local',
      targetId: 'f-secret'
    }

    try {
      const envelope = await encryptFieldValue(
        key,
        bundle.config.keyId,
        'top-secret-value',
        ctxA,
        ctxA.expectedKind
      )

      await expect(
        decryptFieldValue(key, bundle.config.keyId, envelope, ctxB)
      ).rejects.toBeInstanceOf(ProtectionError)
      await expect(
        decryptFieldValue(key, bundle.config.keyId, envelope, ctxOtherField)
      ).rejects.toBeInstanceOf(ProtectionError)
      await expect(
        decryptFieldValue(key, bundle.config.keyId, envelope, ctxOtherScope)
      ).rejects.toBeInstanceOf(ProtectionError)
      await expect(
        decryptFieldValue(key, '00000000000000000000000000000000', envelope, ctxA)
      ).rejects.toBeInstanceOf(ProtectionError)

      const parts = envelope.split(':')
      const ct = parts[3] ?? ''
      const lastChar = ct.at(-1) === 'A' ? 'B' : 'A'
      const tampered = `${parts[0]}:${parts[1]}:${parts[2]}:${ct.slice(0, -1)}${lastChar}`
      await expect(
        decryptFieldValue(key, bundle.config.keyId, tampered, ctxA)
      ).rejects.toBeInstanceOf(ProtectionError)
    } finally {
      wipeBytes(bundle.dekBytes)
    }
  })

  it('formats, normalizes, masks recovery credentials and round-trips vault-key bundle', async () => {
    const raw = new Uint8Array(32)
    raw.fill(0xab)
    raw[31] = 0xef
    const formatted = formatRecoveryCredential(raw)
    expect(formatted.startsWith('CAB1-')).toBe(true)
    expect(maskRecoveryCredential(formatted)).toBe('CAB1-••••-••••-…-ABEF')

    const lowerSpaced = formatted.toLowerCase().replaceAll('-', ' ')
    const normalized = normalizeRecoveryCredential(lowerSpaced)
    expect(normalized).not.toBeNull()
    expect(Array.from(normalized ?? [])).toEqual(Array.from(raw))
    expect(normalizeRecoveryCredential('CAB1-TOO-SHORT')).toBeNull()
    expect(normalizeRecoveryCredential(formatted.replace('CAB1-', 'CAB2-'))).toBeNull()

    const bundle = await createVaultKeyBundle({ kdfIterations: TEST_KDF_ITERATIONS })
    expect(bundle.markdown).not.toContain(bundle.recoveryCredential)
    expect(secretStorageIdForKey(bundle.config.keyId)).toMatch(/^[a-z0-9-]+$/)

    const parsed = parseVaultKeyMarkdown(bundle.markdown)
    expect(parsed).toEqual(bundle.config)

    const unwrapped = await unwrapVaultKey(bundle.config, bundle.recoveryCredential)
    expect(unwrapped).not.toBeNull()
    expect(Array.from(unwrapped ?? [])).toEqual(Array.from(bundle.dekBytes))

    const wrongCred = formatRecoveryCredential(new Uint8Array(32))
    await expect(unwrapVaultKey(bundle.config, wrongCred)).resolves.toBeNull()

    wipeBytes(raw, normalized, unwrapped, bundle.dekBytes)
  })
})

describe('ProtectionSession lifecycle and authorization invariants', () => {
  it('persists device authorization across restarts and requires recovery on a new machine', async () => {
    const bundle = await createVaultKeyBundle({ kdfIterations: TEST_KDF_ITERATIONS })
    const secretId = secretStorageIdForKey(bundle.config.keyId)
    expect(secretId).toMatch(/^[a-z0-9-]+$/)

    const secretStorageA = createStubSecretStorage()
    secretStorageA.setSecret(secretId, bundle.recoveryCredential)
    const systemAuth = makeSystemAuth({ supported: true })

    // First session on Machine A
    const sessionA = createProtectionSession()
    const cfgA = await sessionA.configureDirectory({
      directoryPath: 'Cabinet',
      vaultKey: bundle.config,
      requireSystemAuth: true,
      deviceAuth: secretStorageA
    })
    expect(cfgA).toEqual({
      deviceAuthorized: true,
      needsRecoveryPrompt: false,
      stale: false
    })
    expect(JSON.stringify(sessionA.getState())).not.toContain(bundle.recoveryCredential)

    // Encrypt a secret
    const ctx: FieldDecryptContext = {
      expectedKind: 'password',
      recordId: 'r1',
      scope: 'field',
      targetId: 'f1'
    }
    const envelope = await sessionA.encryptField('my-api-secret', ctx, ctx.expectedKind)
    expect(JSON.stringify(sessionA.getState())).not.toContain('my-api-secret')

    // Simulated restart: fresh session reusing Machine A SecretStorage
    const restartedSession = createProtectionSession()
    const cfgRestart = await restartedSession.configureDirectory({
      directoryPath: 'Cabinet',
      vaultKey: bundle.config,
      requireSystemAuth: true,
      deviceAuth: secretStorageA
    })
    expect(cfgRestart.deviceAuthorized).toBe(true)
    expect(cfgRestart.needsRecoveryPrompt).toBe(false)
    const decrypted = await restartedSession.decryptField(envelope, ctx, systemAuth)
    expect(decrypted).toEqual({ ok: true, value: 'my-api-secret' })

    // Simulated migration to Machine B: empty SecretStorage
    const secretStorageB = createStubSecretStorage()
    const sessionB = createProtectionSession()
    const cfgB = await sessionB.configureDirectory({
      directoryPath: 'Cabinet',
      vaultKey: bundle.config,
      requireSystemAuth: true,
      deviceAuth: secretStorageB
    })
    expect(cfgB).toEqual({
      deviceAuthorized: false,
      needsRecoveryPrompt: true,
      stale: false
    })

    // Wrong credential mutates nothing
    const wrongCred = formatRecoveryCredential(new Uint8Array(32))
    const badRecover = await sessionB.recoverWithCredential(wrongCred, secretStorageB, systemAuth)
    expect(badRecover).toEqual({ ok: false, reason: 'invalid-credential' })
    expect(sessionB.getState().deviceAuthorized).toBe(false)
    expect(sessionB.getState().needsRecoveryPrompt).toBe(true)
    expect(secretStorageB.getSecret(secretId)).toBeNull()

    // Matching credential authorizes Machine B
    const goodRecover = await sessionB.recoverWithCredential(
      bundle.recoveryCredential,
      secretStorageB,
      systemAuth
    )
    expect(goodRecover).toEqual({ ok: true, unsupportedOsRecoveryEligible: false })
    expect(secretStorageB.getSecret(secretId)).toBe(bundle.recoveryCredential)
    expect(sessionB.getState().deviceAuthorized).toBe(true)
    expect(JSON.stringify(sessionB.getState())).not.toContain(bundle.recoveryCredential)

    wipeBytes(bundle.dekBytes)
  })

  it('shares view verification across panes, respects persistWorkbenchSession=false, and drops stale callbacks', async () => {
    const bundle = await createVaultKeyBundle({ kdfIterations: TEST_KDF_ITERATIONS })
    const secretStorage = createStubSecretStorage()
    secretStorage.setSecret(secretStorageIdForKey(bundle.config.keyId), bundle.recoveryCredential)

    const session = createProtectionSession()
    const auth = makeSystemAuth({
      supported: true,
      outcomes: [{ ok: true }, { ok: true }, { ok: true }]
    })

    await session.configureDirectory({
      directoryPath: 'Cabinet',
      vaultKey: bundle.config,
      requireSystemAuth: true,
      deviceAuth: secretStorage
    })

    // Settings recovery reveal does NOT set shared workbench viewVerified
    const reveal = await session.getRecoveryCredentialForAuthorizedDisplay(secretStorage, auth)
    expect(reveal).toEqual({ ok: true, credential: bundle.recoveryCredential })
    expect(session.getState().viewVerified).toBe(false)

    // Explicit persistWorkbenchSession: false check
    const ephemeral = await session.ensureViewAccess(auth, 'view-recovery', undefined, {
      persistWorkbenchSession: false
    })
    expect(ephemeral).toEqual({ ok: true })
    expect(session.getState().viewVerified).toBe(false)

    // Shared workbench verification only prompts once
    const ctx: FieldDecryptContext = {
      expectedKind: 'password',
      recordId: 'r1',
      scope: 'field',
      targetId: 'f1'
    }
    const ct = await session.encryptField('shared-secret', ctx, ctx.expectedKind)
    expect(await session.decryptField(ct, ctx, auth)).toEqual({ ok: true, value: 'shared-secret' })
    expect(session.getState().viewVerified).toBe(true)
    expect(auth.authenticate).toHaveBeenCalledTimes(3)
    expect(await session.decryptField(ct, ctx, auth)).toEqual({ ok: true, value: 'shared-secret' })
    expect(auth.authenticate).toHaveBeenCalledTimes(3)

    // Invalidation clears viewVerified while keeping deviceAuthorized
    session.invalidateViewVerification()
    expect(session.getState().viewVerified).toBe(false)
    expect(session.getState().deviceAuthorized).toBe(true)

    // External vault-key change clears both
    session.handleExternalVaultKeyChange()
    expect(session.getState().viewVerified).toBe(false)
    expect(session.getState().deviceAuthorized).toBe(false)
    expect(session.getState().needsRecoveryPrompt).toBe(true)

    // Re-configure and verify late callback after epoch bump is discarded as stale
    await session.configureDirectory({
      directoryPath: 'Cabinet',
      vaultKey: bundle.config,
      requireSystemAuth: true,
      deviceAuth: secretStorage
    })
    let resolveAuth: ((outcome: SystemAuthOutcome) => void) | undefined
    const deferredAuth = makeSystemAuth({
      supported: true,
      onAuthenticate: () =>
        new Promise<SystemAuthOutcome>((resolve) => {
          resolveAuth = resolve
        })
    })
    const pending = session.ensureViewAccess(deferredAuth, 'view-secret')
    session.invalidateViewVerification()
    resolveAuth?.({ ok: true })
    await expect(pending).resolves.toEqual({ ok: false, reason: 'stale' })
    expect(session.getState().viewVerified).toBe(false)

    wipeBytes(bundle.dekBytes)
  })

  it('guards toggleRequireSystemAuth with OS auth and does not persist on cancel/fail/unavailable', async () => {
    const bundle = await createVaultKeyBundle({ kdfIterations: TEST_KDF_ITERATIONS })
    const secretStorage = createStubSecretStorage()
    secretStorage.setSecret(secretStorageIdForKey(bundle.config.keyId), bundle.recoveryCredential)
    const session = createProtectionSession()
    const persist = vi.fn<(nextEnabled: boolean) => Promise<void>>(() => Promise.resolve())

    await session.configureDirectory({
      directoryPath: 'Cabinet',
      vaultKey: bundle.config,
      requireSystemAuth: false,
      deviceAuth: secretStorage
    })

    const cancelAuth = makeSystemAuth({
      supported: true,
      outcomes: [{ ok: false, reason: 'cancelled' }]
    })
    await expect(session.toggleRequireSystemAuth(true, cancelAuth, persist)).resolves.toEqual({
      ok: false,
      reason: 'cancelled'
    })
    expect(persist).not.toHaveBeenCalled()
    expect(session.getState().requireSystemAuth).toBe(false)

    const failAuth = makeSystemAuth({
      supported: true,
      outcomes: [{ ok: false, reason: 'failed' }]
    })
    await expect(session.toggleRequireSystemAuth(true, failAuth, persist)).resolves.toEqual({
      ok: false,
      reason: 'failed'
    })
    expect(persist).not.toHaveBeenCalled()

    const unavailableCap = makeSystemAuth({ supported: false })
    await expect(session.toggleRequireSystemAuth(true, unavailableCap, persist)).resolves.toEqual({
      ok: false,
      reason: 'unavailable'
    })
    expect(persist).not.toHaveBeenCalled()

    const okAuth = makeSystemAuth({ supported: true, outcomes: [{ ok: true }] })
    await expect(session.toggleRequireSystemAuth(true, okAuth, persist)).resolves.toEqual({
      ok: true
    })
    expect(okAuth.authenticate).toHaveBeenCalledWith('enable-auth')
    expect(persist).toHaveBeenCalledWith(true)
    expect(session.getState().requireSystemAuth).toBe(true)

    wipeBytes(bundle.dekBytes)
  })

  it('handles unsupported-OS post-recovery keep vs opt-out and refuses opt-out without eligibility', async () => {
    const bundle = await createVaultKeyBundle({ kdfIterations: TEST_KDF_ITERATIONS })
    const emptyStorage = createStubSecretStorage()
    const unsupportedAuth = makeSystemAuth({ supported: false })
    const session = createProtectionSession()
    const persist = vi.fn<(nextEnabled: boolean) => Promise<void>>(() => Promise.resolve())

    await session.configureDirectory({
      directoryPath: 'Cabinet',
      vaultKey: bundle.config,
      requireSystemAuth: true,
      deviceAuth: emptyStorage
    })

    // Refused before recovery auth
    await expect(session.disableRequireSystemAuthAfterRecovery(persist)).resolves.toEqual({
      ok: false,
      reason: 'not-eligible'
    })
    expect(persist).not.toHaveBeenCalled()

    // Case 1: recover then choose "Keep verification"
    const rec1 = await session.recoverWithCredential(
      bundle.recoveryCredential,
      emptyStorage,
      unsupportedAuth
    )
    expect(rec1).toEqual({ ok: true, unsupportedOsRecoveryEligible: true })
    session.keepRequireSystemAuthAfterRecovery()
    expect(session.getState().requireSystemAuth).toBe(true)
    expect(session.getState().unsupportedOsRecoveryEligible).toBe(false)
    await expect(session.disableRequireSystemAuthAfterRecovery(persist)).resolves.toEqual({
      ok: false,
      reason: 'not-eligible'
    })
    const ctx: FieldDecryptContext = {
      expectedKind: 'password',
      recordId: 'r1',
      scope: 'field',
      targetId: 'f1'
    }
    const ct = await session.encryptField('still-masked', ctx, ctx.expectedKind)
    const blockedDecrypt = await session.decryptField(ct, ctx, unsupportedAuth)
    expect(blockedDecrypt.ok).toBe(false)

    // Case 2: recover on a fresh session then choose "Disable viewing verification for this directory"
    const session2 = createProtectionSession()
    const storage2 = createStubSecretStorage()
    await session2.configureDirectory({
      directoryPath: 'Cabinet',
      vaultKey: bundle.config,
      requireSystemAuth: true,
      deviceAuth: storage2
    })
    const rec2 = await session2.recoverWithCredential(
      bundle.recoveryCredential,
      storage2,
      unsupportedAuth
    )
    expect(rec2).toEqual({ ok: true, unsupportedOsRecoveryEligible: true })
    await expect(session2.disableRequireSystemAuthAfterRecovery(persist)).resolves.toEqual({
      ok: true
    })
    expect(persist).toHaveBeenCalledTimes(1)
    expect(persist).toHaveBeenCalledWith(false)
    expect(session2.getState().requireSystemAuth).toBe(false)
    expect(session2.getState().unsupportedOsRecoveryEligible).toBe(false)
    expect(await session2.decryptField(ct, ctx, unsupportedAuth)).toEqual({
      ok: true,
      value: 'still-masked'
    })

    wipeBytes(bundle.dekBytes)
  })
})

describe('Zod field value validation before encryption', () => {
  it('rejects invalid number and password inputs with FieldValidationError without echoing plaintext', async () => {
    const bundle = await createVaultKeyBundle({ kdfIterations: TEST_KDF_ITERATIONS })
    const key = await importFieldCryptoKey(bundle.dekBytes)
    const secretStorage = createStubSecretStorage()
    secretStorage.setSecret(secretStorageIdForKey(bundle.config.keyId), bundle.recoveryCredential)
    const session = createProtectionSession()
    await session.configureDirectory({
      directoryPath: 'Cabinet',
      vaultKey: bundle.config,
      requireSystemAuth: false,
      deviceAuth: secretStorage
    })

    const numCtx: FieldCipherContext = { recordId: 'r1', scope: 'field', targetId: 'port' }
    await expect(
      encryptFieldValue(key, bundle.config.keyId, 'abc', numCtx, 'number')
    ).rejects.toBeInstanceOf(FieldValidationError)
    await expect(session.encryptField('abc', numCtx, 'number')).rejects.toBeInstanceOf(
      FieldValidationError
    )

    const secretSentinel = 'DO_NOT_LEAK_PASSWORD_VALUE_741'
    const pwCtx: FieldCipherContext = { recordId: 'r1', scope: 'field', targetId: 's3' }
    let caught: unknown
    try {
      await encryptFieldValue(key, bundle.config.keyId, [secretSentinel], pwCtx, 'password')
    } catch (err) {
      caught = err
    }
    if (!(caught instanceof FieldValidationError)) {
      throw new Error('Expected FieldValidationError from encryptFieldValue')
    }
    expect(caught.fieldId).toBe('s3')
    expect(caught.message).not.toContain(secretSentinel)
    expect(caught.detail).not.toContain(secretSentinel)

    let sessionCaught: unknown
    try {
      await session.encryptField([secretSentinel], pwCtx, 'password')
    } catch (err) {
      sessionCaught = err
    }
    if (!(sessionCaught instanceof FieldValidationError)) {
      throw new Error('Expected FieldValidationError from session.encryptField')
    }
    expect(sessionCaught.message).not.toContain(secretSentinel)
    expect(sessionCaught.detail).not.toContain(secretSentinel)

    wipeBytes(bundle.dekBytes)
  })
})

function makeStoreTestRecord(path: string, recordId: string, cipher?: string): ParsedRecord {
  const fields: Record<string, StoredFieldEntry> = cipher
    ? { f_pw: { fieldId: 'f_pw', state: 'encrypted', encrypted: cipher } }
    : {}
  return {
    path,
    recordId,
    recordType: 'record',
    recordVersion: 1,
    templateId: 't1',
    fields,
    unknownProperties: {},
    localFields: [],
    issues: []
  }
}

function makeStoreTestSnapshot(path: string, recordId: string) {
  return {
    path,
    rawContent: '',
    recordId,
    recordType: 'record' as const,
    recordVersion: 1 as const,
    templateId: 't1',
    encryptedValues: {},
    localEncryptedValues: {}
  }
}

describe('Session invalidation on policy or directory changes', () => {
  it('syncRequireSystemAuth bumps sessionEpoch and invalidates in-flight decrypt on false->true without leaking on true->false', async () => {
    const bundle = await createVaultKeyBundle({ kdfIterations: TEST_KDF_ITERATIONS })
    const storage = createStubSecretStorage()
    storage.setSecret(secretStorageIdForKey(bundle.config.keyId), bundle.recoveryCredential)
    const session = createProtectionSession()
    await session.configureDirectory({
      directoryPath: 'Cabinet',
      vaultKey: bundle.config,
      requireSystemAuth: false,
      deviceAuth: storage
    })
    const ctx: FieldDecryptContext = {
      expectedKind: 'password',
      recordId: 'r1',
      scope: 'field',
      targetId: 'pw'
    }
    const ct = await session.encryptField('val-1', ctx, ctx.expectedKind)

    const beforeTighten = session.getState()
    expect(beforeTighten.requireSystemAuth).toBe(false)
    session.syncRequireSystemAuth(true)
    const afterTighten = session.getState()
    expect(afterTighten.requireSystemAuth).toBe(true)
    expect(afterTighten.viewVerified).toBe(false)
    expect(afterTighten.sessionEpoch).toBeGreaterThan(beforeTighten.sessionEpoch)

    // Loosening must not auto-set viewVerified
    let resolveAuth!: (outcome: SystemAuthOutcome) => void
    const pendingAuth = makeSystemAuth({
      supported: true,
      onAuthenticate: () =>
        new Promise<SystemAuthOutcome>((resolve) => {
          resolveAuth = resolve
        })
    })
    const pendingDecrypt = session.decryptField(ct, ctx, pendingAuth)
    // Tighten again while auth is in flight -> old promise becomes stale
    session.syncRequireSystemAuth(false)
    expect(session.getState().viewVerified).toBe(false)
    session.syncRequireSystemAuth(true)
    resolveAuth({ ok: true })
    await expect(pendingDecrypt).resolves.toEqual({ ok: false, reason: 'stale' })
    expect(session.getState().viewVerified).toBe(false)

    // toggleRequireSystemAuth(true) must also bump sessionEpoch even if viewVerified was false
    const authOk = makeSystemAuth({ supported: true, outcomes: [{ ok: true }] })
    session.syncRequireSystemAuth(false)
    const epochBeforeToggle = session.getState().sessionEpoch
    await expect(
      session.toggleRequireSystemAuth(true, authOk, () => Promise.resolve())
    ).resolves.toEqual({ ok: true })
    expect(session.getState().sessionEpoch).toBeGreaterThan(epochBeforeToggle)
    expect(session.getState().viewVerified).toBe(false)

    // Recovery credential display must respect isRequestStillValid even when requireSystemAuth is false
    session.syncRequireSystemAuth(false)
    await expect(
      session.getRecoveryCredentialForAuthorizedDisplay(storage, authOk, () => false)
    ).resolves.toEqual({ ok: false, reason: 'stale' })

    wipeBytes(bundle.dekBytes)
  })

  it('tracks directoryGeneration and protectionEpoch accurately in CabinetStore without bumping on language or views changes', () => {
    const store = createCabinetStore()
    expect(store.getState().directoryGeneration).toBe(0)
    expect(store.getState().protectionEpoch).toBe(0)

    const schema = {
      format: 'template-records' as const,
      version: 1 as const,
      options: {},
      lists: {},
      fields: {},
      templates: {}
    }
    const views = {
      format: 'template-records' as const,
      version: 1 as const,
      views: []
    }
    const settingsOff = {
      format: 'template-records' as const,
      version: 1 as const,
      language: 'zh-CN' as const,
      requireSystemAuth: false
    }

    store.getState().setLoading('Cabinet')
    expect(store.getState().directoryGeneration).toBe(1)
    expect(store.getState().protectionEpoch).toBe(1)

    store.getState().setDirectoryLoaded({
      directoryPath: 'Cabinet',
      schema,
      views,
      settings: settingsOff,
      settingsRaw: JSON.stringify(settingsOff),
      vaultKeyMeta: { keyId: 'k1', mtime: 1 },
      recordsByPath: {},
      snapshotsByPath: {},
      hasEncryptedData: false,
      deviceAuthorized: true,
      viewVerified: true
    })
    const loadedDirGen = store.getState().directoryGeneration
    const loadedProtEpoch = store.getState().protectionEpoch
    expect(loadedDirGen).toBe(2)
    expect(loadedProtEpoch).toBe(2)

    // Changing language or views must NOT bump directoryGeneration, protectionEpoch, or blurCounter
    const settingsEn = { ...settingsOff, language: 'en' as const }
    store.getState().setSettings(settingsEn, JSON.stringify(settingsEn))
    store.getState().setViews(views, JSON.stringify(views))
    expect(store.getState().directoryGeneration).toBe(loadedDirGen)
    expect(store.getState().protectionEpoch).toBe(loadedProtEpoch)
    expect(store.getState().blurCounter).toBe(0)

    // Tightening requireSystemAuth false -> true bumps protectionEpoch and clears viewVerified
    const settingsOn = { ...settingsEn, requireSystemAuth: true }
    store.getState().setSettings(settingsOn, JSON.stringify(settingsOn))
    expect(store.getState().protectionEpoch).toBe(loadedProtEpoch + 1)
    expect(store.getState().viewVerified).toBe(false)

    // Explicit bumpProtectionEpoch and newer epoch in setProtectionFlags
    store.getState().bumpProtectionEpoch()
    expect(store.getState().protectionEpoch).toBe(loadedProtEpoch + 2)
    store.getState().setProtectionFlags({ protectionEpoch: loadedProtEpoch + 10 })
    expect(store.getState().protectionEpoch).toBe(loadedProtEpoch + 10)

    // Losing deviceAuthorized bumps protectionEpoch
    store.getState().setProtectionFlags({ deviceAuthorized: false })
    expect(store.getState().protectionEpoch).toBe(loadedProtEpoch + 11)

    // setDirectoryError and setUnconfigured bump directoryGeneration & protectionEpoch
    store.getState().setDirectoryError({
      directoryPath: 'Cabinet',
      error: { code: 'inspect-failed' }
    })
    expect(store.getState().directoryGeneration).toBe(loadedDirGen + 1)
    expect(store.getState().protectionEpoch).toBe(loadedProtEpoch + 12)

    store.getState().setUnconfigured()
    expect(store.getState().directoryGeneration).toBe(loadedDirGen + 2)
    expect(store.getState().protectionEpoch).toBe(loadedProtEpoch + 13)
  })

  it('reconciles duplicate-record-id and keyMismatchPaths incrementally in CabinetStore identically to full scan', () => {
    const store = createCabinetStore()
    const keyA = 'aaaaaaaaaaaaaaaa'
    const keyB = 'bbbbbbbbbbbbbbbb'
    store.getState().setDirectoryLoaded({
      directoryPath: 'Cabinet',
      schema: {
        format: 'template-records',
        version: 1,
        options: {},
        lists: {},
        fields: {},
        templates: {}
      },
      views: { version: 1, defaultView: 'all', views: [] },
      settings: { version: 1, language: 'en', requireSystemAuth: false },
      settingsRaw: '{}',
      vaultKeyMeta: { keyId: keyA, mtime: 1 },
      recordsByPath: {},
      snapshotsByPath: {},
      hasEncryptedData: false
    })

    const dupId = '11111111111111111111111111111111'
    store
      .getState()
      .updateRecord(
        makeStoreTestRecord('Cabinet/records/b.md', dupId, `cb1:${keyB}:AAAA:BBBB`),
        makeStoreTestSnapshot('Cabinet/records/b.md', dupId)
      )
    expect(store.getState().recordsByPath['Cabinet/records/b.md']?.issues).toEqual([])
    expect(store.getState().keyMismatchPaths).toEqual(['Cabinet/records/b.md'])

    store
      .getState()
      .updateRecord(
        makeStoreTestRecord('Cabinet/records/a.md', dupId),
        makeStoreTestSnapshot('Cabinet/records/a.md', dupId)
      )
    const expectedDupMsg = `Duplicate recordId "${dupId}" found in: Cabinet/records/a.md, Cabinet/records/b.md`
    expect(store.getState().recordsByPath['Cabinet/records/a.md']?.issues).toEqual([
      { kind: 'duplicate-record-id', message: expectedDupMsg }
    ])
    expect(store.getState().recordsByPath['Cabinet/records/b.md']?.issues).toEqual([
      { kind: 'duplicate-record-id', message: expectedDupMsg }
    ])

    // Removing colliding copy clears duplicate-record-id and keyMismatchPaths cleanly
    store.getState().removeRecord('Cabinet/records/b.md')
    expect(store.getState().recordsByPath['Cabinet/records/a.md']?.issues).toEqual([])
    expect(store.getState().keyMismatchPaths).toEqual([])

    store.getState().setViewsCorrupt('bad json')
    store.getState().setSyncError('EIO')
    expect(store.getState().viewsCorruptDetail).toBe('bad json')
    expect(store.getState().syncError).toBe('EIO')
    store.getState().setKeyMismatchPaths(['Cabinet/records/x.md'])
    expect(store.getState().keyMismatchPaths).toEqual(['Cabinet/records/x.md'])
  })
})

describe('Device authorization and recovery', () => {
  it('supports re-verifying recovery credential after Keep on explicitly unsupported OS while blocking macOS temporary unavailable, bad credential, and persist failure', async () => {
    const bundle = await createVaultKeyBundle({ kdfIterations: TEST_KDF_ITERATIONS })
    const storage = createStubSecretStorage()
    const unsupportedAuth: SystemAuthProvider = {
      getCapability: () =>
        Promise.resolve({
          supported: false,
          platform: 'linux',
          reason: 'unsupported-platform'
        }),
      authenticate: () => Promise.resolve({ ok: false, reason: 'unsupported' })
    }
    const macTempUnavailableAuth: SystemAuthProvider = {
      getCapability: () =>
        Promise.resolve({
          supported: false,
          platform: 'darwin',
          reason: 'unavailable'
        }),
      authenticate: () => Promise.resolve({ ok: false, reason: 'unavailable' })
    }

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
        platform: 'darwin',
        reason: 'unavailable'
      })
    ).toBe(false)

    // macOS temporary unavailable during recovery must NOT grant disable eligibility
    const macSession = createProtectionSession()
    const macStorage = createStubSecretStorage()
    await macSession.configureDirectory({
      directoryPath: 'Cabinet',
      vaultKey: bundle.config,
      requireSystemAuth: true,
      deviceAuth: macStorage
    })
    const macRec = await macSession.recoverWithCredential(
      bundle.recoveryCredential,
      macStorage,
      macTempUnavailableAuth
    )
    expect(macRec).toEqual({ ok: true, unsupportedOsRecoveryEligible: false })

    // Explicitly unsupported OS: recover -> Keep -> re-verify failures -> re-verify success -> disable failure -> disable success -> restart stays authorized
    const session = createProtectionSession()
    await session.configureDirectory({
      directoryPath: 'Cabinet',
      vaultKey: bundle.config,
      requireSystemAuth: true,
      deviceAuth: storage
    })
    await expect(
      session.recoverWithCredential(bundle.recoveryCredential, storage, unsupportedAuth)
    ).resolves.toEqual({ ok: true, unsupportedOsRecoveryEligible: true })

    session.keepRequireSystemAuthAfterRecovery()
    expect(session.getState().unsupportedOsRecoveryEligible).toBe(false)
    expect(session.getState().requireSystemAuth).toBe(true)

    // Wrong credential rejected without flipping eligibility
    await expect(
      session.reverifyCredentialForUnsupportedOsDisable(
        'CAB1-0000-0000-0000',
        storage,
        unsupportedAuth
      )
    ).resolves.toEqual({ ok: false, reason: 'invalid-credential' })
    expect(session.getState().unsupportedOsRecoveryEligible).toBe(false)

    // Temporary unavailable rejected without flipping eligibility
    await expect(
      session.reverifyCredentialForUnsupportedOsDisable(
        bundle.recoveryCredential,
        storage,
        macTempUnavailableAuth
      )
    ).resolves.toEqual({ ok: false, reason: 'stale' })
    expect(session.getState().unsupportedOsRecoveryEligible).toBe(false)

    // Valid credential on explicitly unsupported OS restores eligibility without touching SecretStorage
    const savedSecretBefore = storage.getSecret(secretStorageIdForKey(bundle.config.keyId))
    await expect(
      session.reverifyCredentialForUnsupportedOsDisable(
        bundle.recoveryCredential,
        storage,
        unsupportedAuth
      )
    ).resolves.toEqual({ ok: true, unsupportedOsRecoveryEligible: true })
    expect(storage.getSecret(secretStorageIdForKey(bundle.config.keyId))).toBe(savedSecretBefore)

    // Persist failure keeps requireSystemAuth enabled
    await expect(
      session.disableRequireSystemAuthAfterRecovery(
        () => Promise.reject(new Error('disk-full')),
        unsupportedAuth
      )
    ).resolves.toMatchObject({ ok: false, reason: 'persist-failed' })
    expect(session.getState().requireSystemAuth).toBe(true)

    // Confirm disable when capability temporarily becomes unavailable must NOT disable
    await expect(
      session.disableRequireSystemAuthAfterRecovery(() => Promise.resolve(), macTempUnavailableAuth)
    ).resolves.toEqual({ ok: false, reason: 'not-eligible' })
    expect(session.getState().requireSystemAuth).toBe(true)

    // Confirm disable succeeds when still explicitly unsupported and persisted
    let persistedValue: boolean | null = null
    await expect(
      session.disableRequireSystemAuthAfterRecovery((next) => {
        persistedValue = next
        return Promise.resolve()
      }, unsupportedAuth)
    ).resolves.toEqual({ ok: true })
    expect(persistedValue).toBe(false)
    expect(session.getState().requireSystemAuth).toBe(false)

    // Restart with same SecretStorage & requireSystemAuth=false stays authorized without re-recovery
    const restarted = createProtectionSession()
    const cfg = await restarted.configureDirectory({
      directoryPath: 'Cabinet',
      vaultKey: bundle.config,
      requireSystemAuth: false,
      deviceAuth: storage
    })
    expect(cfg).toEqual({ deviceAuthorized: true, needsRecoveryPrompt: false, stale: false })

    wipeBytes(bundle.dekBytes)
  })

  it('rejects recovery when SecretStorage drops, mutates, or throws on read-back; authorizes only when persisted', async () => {
    const bundle = await createVaultKeyBundle({ kdfIterations: TEST_KDF_ITERATIONS })
    const unsupportedAuth = makeSystemAuth({
      supported: false,
      platform: 'linux',
      reason: 'unsupported-platform'
    })
    const secretId = secretStorageIdForKey(bundle.config.keyId)

    // 1. No-op storage (setSecret succeeds, getSecret returns null)
    const noopStorage = { getSecret: () => null, setSecret: () => undefined }
    const sNoop = createProtectionSession()
    await sNoop.configureDirectory({
      directoryPath: 'DirA',
      vaultKey: bundle.config,
      requireSystemAuth: true,
      deviceAuth: noopStorage
    })
    await expect(
      sNoop.recoverWithCredential(bundle.recoveryCredential, noopStorage, unsupportedAuth)
    ).resolves.toEqual({ ok: false, reason: 'storage-failed' })
    expect(sNoop.getState().deviceAuthorized).toBe(false)
    expect(sNoop.getState().unsupportedOsRecoveryEligible).toBe(false)
    expect(sNoop.getState().needsRecoveryPrompt).toBe(true)

    // 2. Mismatched read-back value
    const wrongStorage = { getSecret: () => 'WRONG-VALUE', setSecret: () => undefined }
    await expect(
      sNoop.recoverWithCredential(bundle.recoveryCredential, wrongStorage, unsupportedAuth)
    ).resolves.toEqual({ ok: false, reason: 'storage-failed' })
    expect(sNoop.getState().deviceAuthorized).toBe(false)

    // 3. getSecret throws & setSecret throws
    const throwGetStorage = {
      getSecret: () => {
        throw new Error('keychain-read-error')
      },
      setSecret: () => undefined
    }
    const throwSetStorage = {
      getSecret: () => null,
      setSecret: () => {
        throw new Error('keychain-write-error')
      }
    }
    await expect(
      sNoop.recoverWithCredential(bundle.recoveryCredential, throwGetStorage, unsupportedAuth)
    ).resolves.toEqual({ ok: false, reason: 'storage-failed' })
    await expect(
      sNoop.recoverWithCredential(bundle.recoveryCredential, throwSetStorage, unsupportedAuth)
    ).resolves.toEqual({ ok: false, reason: 'storage-failed' })
    expect(sNoop.getState().deviceAuthorized).toBe(false)

    // 4. Working storage persists & restarted session stays authorized
    const goodStorage = createStubSecretStorage()
    await expect(
      sNoop.recoverWithCredential(bundle.recoveryCredential, goodStorage, unsupportedAuth)
    ).resolves.toEqual({ ok: true, unsupportedOsRecoveryEligible: true })
    expect(goodStorage.getSecret(secretId)).toBe(bundle.recoveryCredential)
    const restarted = createProtectionSession()
    await expect(
      restarted.configureDirectory({
        directoryPath: 'DirA',
        vaultKey: bundle.config,
        requireSystemAuth: true,
        deviceAuth: goodStorage
      })
    ).resolves.toEqual({ deviceAuthorized: true, needsRecoveryPrompt: false, stale: false })

    // 5. Directory switch mid-recovery returns stale and does not authorize new directory
    const sSwitch = createProtectionSession()
    const storageSwitch = createStubSecretStorage()
    await sSwitch.configureDirectory({
      directoryPath: 'DirA',
      vaultKey: bundle.config,
      requireSystemAuth: true,
      deviceAuth: storageSwitch
    })
    const authSwitch = makeSystemAuth({
      supported: false,
      platform: 'linux',
      reason: 'unsupported-platform',
      onGetCapability: () => {
        sSwitch.clearDirectory()
        return Promise.resolve({
          supported: false,
          platform: 'linux',
          reason: 'unsupported-platform'
        })
      }
    })
    await expect(
      sSwitch.recoverWithCredential(bundle.recoveryCredential, storageSwitch, authSwitch)
    ).resolves.toEqual({ ok: false, reason: 'stale' })
    expect(sSwitch.getState().deviceAuthorized).toBe(false)

    wipeBytes(bundle.dekBytes)
  })
})

it('binds both field scopes to their stored type, including across reloads', async () => {
  const bundle = await createVaultKeyBundle({ kdfIterations: TEST_KDF_ITERATIONS })
  try {
    const key = await importFieldCryptoKey(bundle.dekBytes)
    const keyId = bundle.config.keyId
    await Promise.all(
      (['field', 'local'] as const).map(async (scope) => {
        const ctx = { scope, recordId: 'sample', targetId: 'x9' }
        const textCtx = { ...ctx, expectedKind: 'text' as const }
        const text = await encryptFieldValue(key, keyId, 'ordinary text', ctx, 'text')
        const typed = await encryptFieldValue(
          key,
          keyId,
          'otpauth://totp/Example?secret=JBSWY3DPEHPK3PXP',
          ctx,
          'totp'
        )
        await expect(decryptFieldValue(key, keyId, text, textCtx)).resolves.toBe('ordinary text')
        await expect(decryptFieldValue(key, keyId, typed, textCtx)).rejects.toMatchObject({
          code: 'field-kind-mismatch'
        })
      })
    )
  } finally {
    wipeBytes(bundle.dekBytes)
  }
})

it('round-trips exact trailing-dot numbers through encrypted storage', async () => {
  const bundle = await createVaultKeyBundle({ kdfIterations: TEST_KDF_ITERATIONS })
  try {
    const key = await importFieldCryptoKey(bundle.dekBytes)
    const ctx: FieldDecryptContext = {
      scope: 'field',
      recordId: 'sample',
      targetId: 'n1',
      expectedKind: 'number'
    }
    const value: ExactNumberValue = { kind: 'exact-number', raw: '123456789012345678901.' }
    const encrypted = await encryptFieldValue(key, bundle.config.keyId, value, ctx, 'number')
    await expect(decryptFieldValue(key, bundle.config.keyId, encrypted, ctx)).resolves.toEqual(
      value
    )
  } finally {
    wipeBytes(bundle.dekBytes)
  }
})

describe('public v1 encrypted field fixtures', () => {
  // Fixed synthetic AES-GCM fixtures, independent of the production writer.
  const keyId = '00000000000000000000000000000000'
  const decrypt = async (
    body: string,
    expectedKind: FieldKind,
    scope: 'field' | 'local' = 'field'
  ) =>
    decryptFieldValue(
      await importFieldCryptoKey(new Uint8Array(32)),
      keyId,
      `cb1:${keyId}:${body}`,
      {
        scope,
        recordId: 'sample',
        targetId: 'x9',
        expectedKind
      }
    )

  it('recovers the original v1 test key from a frozen vault-key document', async () => {
    const config = parseVaultKeyMarkdown(`---
format: cabinet-key
version: 1
keyId: "00000000000000000000000000000000"
kdf: pbkdf2-sha256
kdfIterations: 600000
salt: EREREREREREREREREREREQ
wrappedDekIv: EhISEhISEhISEhIS
wrappedDek: FddvGMZg-PX3HABSOLd7DEoPSwqS34JlgiWvgww8AGy5GzG0EBSf_NEnXx4jDdRI
---
`)
    if (!config) throw new Error('A v1 vault key must remain readable.')
    const recovered = await unwrapVaultKey(config, 'CAB1' + '-0000'.repeat(16))
    expect(recovered).toEqual(new Uint8Array(32))
    wipeBytes(recovered)
  })

  it('reads the first public typed envelope and rejects a value incompatible with its kind', async () => {
    await expect(
      decrypt(
        'AQEBAQEBAQEBAQEB:DmK1SECrDJgRwsaqmUQVB9hH1nl_h0ZFeNpj1N2S9-X_BihcPcgESne8hvTGHg',
        'password'
      )
    ).resolves.toBe('test')
    await expect(
      decrypt(
        'BQUFBQUFBQUFBQUF:lR4Rl8iR6vB7FkUFABYuOscaDT7X1dqrWwGPRQgjS77s5Ncla-KTRYFy8k8',
        'number'
      )
    ).rejects.toMatchObject({ code: 'invalid-payload' })
  })

  it('rejects ciphertext without a stored field type for text, TOTP, local fields and numbers', async () => {
    const untyped = 'AgICAgICAgICAgIC:P9p6zwJRtkD3iPgC60I0NFczldluLx2UtGsKTA'
    await Promise.all(
      [
        decrypt(untyped, 'text'),
        decrypt(untyped, 'totp'),
        decrypt('AwMDAwMDAwMDAwMD:4xFCBvAkSPVUQzdrl2W4ZHonnGhmmYDEbrZVdg', 'totp', 'local'),
        decrypt('BAQEBAQEBAQEBAQE:NiIWYSxAU_GK_gSnZ7zrASsIk0pjdOBKfQ', 'number')
      ].map(async (result) => expect(result).rejects.toMatchObject({ code: 'field-kind-mismatch' }))
    )
  })
})
