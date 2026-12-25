// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'

import {
  applyRecordPatchInDirectory,
  createObsidianVaultIO,
  createRecordInDirectory,
  createWriteQueue,
  deleteRecordInDirectory,
  deleteSharedFieldInDirectory,
  deleteTemplateInDirectory,
  DirectoryInitError,
  DirectoryReferenceInUseError,
  DirectorySchemaConflictError,
  DirectorySettingsConflictError,
  DirectoryViewsConflictError,
  findRecordKeyMismatches,
  initializeDataDirectory,
  inspectDataDirectory,
  loadDirectoryRecords,
  normalizeDirectoryPath,
  patchDirectoryViewLayout,
  saveDirectorySchema,
  saveDirectorySchemaWithMerge,
  saveDirectorySettings,
  saveDirectoryViews,
  WriteQueueCancelledError
} from '@/directory'
import CabinetPlugin from '@/main'
import { RecordConflictError, RecordCorruptError, StaleNoteError } from '@/markdown'
import {
  createProtectionSession,
  formatRecoveryCredential,
  secretStorageIdForKey
} from '@/protection'
import type { SchemaConfig } from '@/records'
import { isBlankDirectoryConfig, isRecordWritable } from '@/records'
import { createCabinetStore } from '@/store'
import type { SystemAuthProvider } from '@/system-auth'

import {
  createInMemoryVault,
  createMockApp,
  createStubSecretStorage
} from './fixtures/obsidian-stub'
import {
  asObsidianApp,
  asObsidianVault,
  createDeferred,
  TEST_KDF_ITERATIONS,
  TEST_MANIFEST
} from './fixtures/plugin'

function waitUntil(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  return vi.waitFor(
    () => {
      if (!predicate()) {
        throw new Error('Condition not yet met')
      }
    },
    { timeout: timeoutMs, interval: 10 }
  )
}

function readKnownVaultKey(data: unknown, dir: string): string | undefined {
  if (typeof data !== 'object' || data === null || !('knownVaultKeys' in data)) {
    return undefined
  }
  const known = data.knownVaultKeys
  if (typeof known !== 'object' || known === null) {
    return undefined
  }
  const value: unknown = Reflect.get(known, dir)
  return typeof value === 'string' ? value : undefined
}

const SAMPLE_SCHEMA: SchemaConfig = {
  format: 'template-records',
  version: 1,
  options: {},
  lists: {},
  fields: {
    f_title: { name: 'Title', kind: 'text', property: 'title' },
    f_secret: { name: 'Secret', kind: 'text', property: 'api_secret' }
  },
  templates: {
    t_api: {
      name: 'API Record',
      enabled: true,
      fields: [
        { id: 'f_title', required: true, protection: 'public' },
        { id: 'f_secret', required: false, protection: 'encrypted' }
      ]
    }
  }
}

function makeAllowedAuth(): SystemAuthProvider {
  return {
    getCapability: () =>
      Promise.resolve({
        supported: true,
        platform: 'darwin',
        reason: 'available',
        biometryType: 'touch-id'
      }),
    authenticate: () => Promise.resolve({ ok: true })
  }
}

function setReactInputValue(input: HTMLInputElement, value: string): void {
  const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
  const setter: unknown = desc ? Reflect.get(desc, 'set') : undefined
  if (typeof setter === 'function') {
    Reflect.apply(setter, input, [value])
  } else {
    input.value = value
  }
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('normalizeDirectoryPath & inspectDataDirectory', () => {
  it('normalizes valid vault-relative paths and rejects traversal/absolute paths', () => {
    expect(normalizeDirectoryPath('  Cabinet//Personal/ ')).toBe('Cabinet/Personal')
    expect(normalizeDirectoryPath('Cabinet\\Work')).toBe('Cabinet/Work')
    expect(normalizeDirectoryPath('')).toBeNull()
    expect(normalizeDirectoryPath('/abs/path')).toBeNull()
    expect(normalizeDirectoryPath('../escape')).toBeNull()
    expect(normalizeDirectoryPath('Cabinet/../escape')).toBeNull()
    expect(normalizeDirectoryPath('C:\\Vault\\Cabinet')).toBeNull()
  })

  it('classifies missing and empty folders as empty with zero writes', async () => {
    const vault = createInMemoryVault(undefined, ['EmptyDir'])
    const io = createObsidianVaultIO(asObsidianVault(vault))

    await expect(inspectDataDirectory(io, 'MissingDir')).resolves.toEqual({
      kind: 'empty',
      rootDir: 'MissingDir'
    })
    await expect(inspectDataDirectory(io, 'EmptyDir')).resolves.toEqual({
      kind: 'empty',
      rootDir: 'EmptyDir'
    })
    expect(vault.writes).toEqual([])
  })

  it.each(['notes.md', 'Projects/note.md', '.metadata'])(
    'refuses to initialize an unrelated nonempty folder containing %s without reading its contents',
    async (file) => {
      const vault = createInMemoryVault({ ['Personal/' + file]: 'private note' })
      const io = createObsidianVaultIO(asObsidianVault(vault))
      const list = vi.spyOn(io, 'list')
      await expect(inspectDataDirectory(io, 'Personal')).resolves.toMatchObject({
        kind: 'corrupt-or-partial',
        reason: 'missing-config-file'
      })
      await expect(
        initializeDataDirectory(io, 'Personal', createStubSecretStorage())
      ).rejects.toBeInstanceOf(DirectoryInitError)
      expect(list.mock.calls).toEqual([['Personal'], ['Personal']])
      expect(vault.reads).toEqual([])
      expect(vault.writes).toEqual([])
      expect(vault.getFiles()).toEqual({ ['Personal/' + file]: 'private note' })
    }
  )

  it('reports corrupt-or-partial for missing vault-key, corrupt JSON, and unsupported version with zero writes', async () => {
    const secretStorage = createStubSecretStorage()
    const validVault = createInMemoryVault()
    const validIo = createObsidianVaultIO(asObsidianVault(validVault))
    const init = await initializeDataDirectory(validIo, 'Cabinet', secretStorage, {
      kdfIterations: TEST_KDF_ITERATIONS
    })

    // Valid empty Cabinet (0 records, 0 templates, 0 .base files)
    validVault.clearWriteLog()
    const okRes = await inspectDataDirectory(validIo, 'Cabinet')
    expect(okRes.kind).toBe('cabinet-valid')
    expect(validVault.writes).toEqual([])

    // Missing vault-key.md with knownKeyId
    const missingKeyFiles = validVault.getFiles()
    delete missingKeyFiles['Cabinet/_config/vault-key.md']
    const missingKeyVault = createInMemoryVault(missingKeyFiles)
    const missingKeyRes = await inspectDataDirectory(
      createObsidianVaultIO(asObsidianVault(missingKeyVault)),
      'Cabinet',
      { knownKeyId: init.inspection.vaultKey.keyId }
    )
    expect(missingKeyRes.kind).toBe('corrupt-or-partial')
    expect(missingKeyVault.writes).toEqual([])

    // Records present without vault-key.md
    const onlyRecordsVault = createInMemoryVault({
      'Partial/records/r1.md': '---\nrecord_id: abc\n---\n'
    })
    const onlyRecordsRes = await inspectDataDirectory(
      createObsidianVaultIO(asObsidianVault(onlyRecordsVault)),
      'Partial'
    )
    expect(onlyRecordsRes.kind).toBe('corrupt-or-partial')
    expect(onlyRecordsVault.writes).toEqual([])

    // Corrupt schema.json (malformed JSON)
    const corruptJsonFiles = validVault.getFiles()
    const badSchemaText = '{bad json'
    corruptJsonFiles['Cabinet/_config/schema.json'] = badSchemaText
    const corruptJsonVault = createInMemoryVault(corruptJsonFiles)
    const corruptJsonRes = await inspectDataDirectory(
      createObsidianVaultIO(asObsidianVault(corruptJsonVault)),
      'Cabinet'
    )
    expect(corruptJsonRes.kind).toBe('corrupt-or-partial')
    expect(corruptJsonRes).toMatchObject({
      kind: 'corrupt-or-partial',
      detail: expect.stringContaining('_config/schema.json')
    })
    expect(corruptJsonVault.getFiles()['Cabinet/_config/schema.json']).toBe(badSchemaText)
    expect(corruptJsonVault.writes).toEqual([])

    // Corrupt schema.json (templates.t2.fields[2].required: "false")
    const exampleSchema = structuredClone(SAMPLE_SCHEMA)
    const badSchemaObj: Record<string, unknown> = {
      ...exampleSchema,
      templates: {
        t1: exampleSchema.templates.t_api,
        t2: {
          name: 'Access Key',
          enabled: true,
          fields: [{ id: 'f_title' }, { id: 'f_secret' }, { id: 'f_secret', required: 'false' }]
        }
      }
    }
    const badSchemaFiles = validVault.getFiles()
    const badSchemaRaw = JSON.stringify(badSchemaObj, null, 2)
    badSchemaFiles['Cabinet/_config/schema.json'] = badSchemaRaw
    const badSchemaVault = createInMemoryVault(badSchemaFiles)
    const badSchemaRes = await inspectDataDirectory(
      createObsidianVaultIO(asObsidianVault(badSchemaVault)),
      'Cabinet'
    )
    if (badSchemaRes.kind !== 'corrupt-or-partial') {
      throw new Error(`Expected corrupt-or-partial, got ${badSchemaRes.kind}`)
    }
    expect(badSchemaRes.detail).toContain('_config/schema.json')
    expect(badSchemaRes.detail).toContain('templates.t2.fields[2].required')
    expect(badSchemaVault.getFiles()['Cabinet/_config/schema.json']).toBe(badSchemaRaw)
    expect(badSchemaVault.writes).toEqual([])

    // Corrupt views.json (invalid structure)
    const badViewsFiles = validVault.getFiles()
    const badViewsRaw = JSON.stringify({
      version: 1,
      defaultView: 'v1',
      views: [{ id: 'v1', name: 'Cloud Services', templates: 'not-an-array', tables: {} }]
    })
    badViewsFiles['Cabinet/_config/views.json'] = badViewsRaw
    const badViewsVault = createInMemoryVault(badViewsFiles)
    const badViewsRes = await inspectDataDirectory(
      createObsidianVaultIO(asObsidianVault(badViewsVault)),
      'Cabinet'
    )
    if (badViewsRes.kind !== 'corrupt-or-partial') {
      throw new Error(`Expected corrupt-or-partial, got ${badViewsRes.kind}`)
    }
    expect(badViewsRes.detail).toContain('_config/views.json')
    expect(badViewsRes.detail).toContain('views[0].templates')
    expect(badViewsVault.getFiles()['Cabinet/_config/views.json']).toBe(badViewsRaw)
    expect(badViewsVault.writes).toEqual([])

    // Corrupt settings.json (requireSystemAuth: "false")
    const badSettingsFiles = validVault.getFiles()
    const badSettingsRaw = JSON.stringify({
      version: 1,
      language: 'en',
      requireSystemAuth: 'false'
    })
    badSettingsFiles['Cabinet/_config/settings.json'] = badSettingsRaw
    const badSettingsVault = createInMemoryVault(badSettingsFiles)
    const badSettingsRes = await inspectDataDirectory(
      createObsidianVaultIO(asObsidianVault(badSettingsVault)),
      'Cabinet'
    )
    if (badSettingsRes.kind !== 'corrupt-or-partial') {
      throw new Error(`Expected corrupt-or-partial, got ${badSettingsRes.kind}`)
    }
    expect(badSettingsRes.detail).toContain('_config/settings.json')
    expect(badSettingsRes.detail).toContain('requireSystemAuth')
    expect(badSettingsVault.getFiles()['Cabinet/_config/settings.json']).toBe(badSettingsRaw)
    expect(badSettingsVault.writes).toEqual([])

    // Unsupported version
    const badVerFiles = validVault.getFiles()
    const badVerRaw = JSON.stringify({
      version: 99,
      language: 'en',
      requireSystemAuth: false
    })
    badVerFiles['Cabinet/_config/settings.json'] = badVerRaw
    const badVerVault = createInMemoryVault(badVerFiles)
    const badVerRes = await inspectDataDirectory(
      createObsidianVaultIO(asObsidianVault(badVerVault)),
      'Cabinet'
    )
    if (badVerRes.kind !== 'corrupt-or-partial') {
      throw new Error(`Expected corrupt-or-partial, got ${badVerRes.kind}`)
    }
    expect(badVerRes.detail).toContain('_config/settings.json')
    expect(badVerRes.detail).toContain('version')
    expect(badVerVault.getFiles()['Cabinet/_config/settings.json']).toBe(badVerRaw)
    expect(badVerVault.writes).toEqual([])
  })
})

describe('initializeDataDirectory, writeQueue, and multi-directory switching', () => {
  it('creates exact layout without .base or shortcut files and stores credential only in SecretStorage', async () => {
    const vault = createInMemoryVault()
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const secretStorage = createStubSecretStorage()

    const { inspection, recoveryCredential } = await initializeDataDirectory(
      io,
      'Cabinet',
      secretStorage,
      { language: 'en', kdfIterations: TEST_KDF_ITERATIONS }
    )

    expect(vault.listAllPaths()).toEqual([
      'Cabinet/_config/schema.json',
      'Cabinet/_config/settings.json',
      'Cabinet/_config/vault-key.md',
      'Cabinet/_config/views.json'
    ])
    expect(await io.exists('Cabinet/_config/icons')).toBe(true)
    expect(await io.exists('Cabinet/records')).toBe(true)
    expect(vault.listAllPaths().some((p) => p.endsWith('.base'))).toBe(false)

    const secretId = secretStorageIdForKey(inspection.vaultKey.keyId)
    expect(secretId).toMatch(/^[a-z0-9-]+$/)
    expect(secretStorage.getSecret(secretId)).toBe(recoveryCredential)

    for (const [filePath, content] of Object.entries(vault.getFiles())) {
      expect(content, `Recovery credential leaked into ${filePath}`).not.toContain(
        recoveryCredential
      )
    }
  })

  it('rechecks emptiness when a note arrives between directory selection and initialization', async () => {
    const raceVault = createInMemoryVault(undefined, ['Race'])
    const raceIo = createObsidianVaultIO(asObsidianVault(raceVault))
    await expect(inspectDataDirectory(raceIo, 'Race')).resolves.toMatchObject({ kind: 'empty' })
    raceVault.setExternalFile('Race/notes.md', 'hello')
    await expect(
      initializeDataDirectory(raceIo, 'Race', createStubSecretStorage())
    ).rejects.toBeInstanceOf(DirectoryInitError)
    expect(raceVault.writes).toEqual([])
    expect(raceVault.getFiles()).toEqual({ 'Race/notes.md': 'hello' })
  })

  it('shares the injected vault and its write log with workspace leaves', async () => {
    const vault = createInMemoryVault()
    const app = createMockApp({ vault })
    const leaf = app.workspace.getLeaf('tab')
    expect(leaf.app).toBe(app)
    await leaf.app.vault.create('example.md', 'example')
    expect(vault.getFileText('example.md')).toBe('example')
    expect(app.vaultWrites).toEqual(['vault.create(example.md)'])
  })

  it('reports failed device authorization separately when initialization created the files', async () => {
    const vault = createInMemoryVault()
    const app = createMockApp({ vault })
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      const controller = plugin['createSettingsController']()
      await expect(controller.initializeDirectory('Cabinet')).resolves.toMatchObject({
        ok: false,
        reason: 'device-auth-failed'
      })
      const io = createObsidianVaultIO(asObsidianVault(vault))
      await expect(inspectDataDirectory(io, 'Cabinet')).resolves.toMatchObject({
        kind: 'cabinet-valid'
      })
      expect(plugin.store.getState().deviceAuthorized).toBe(false)
      expect(plugin.store.getState().directoryPath).toBeNull()
    } finally {
      plugin.unload()
    }
  })

  it('supports independent personal/work directory settings and cancels stale queued writes on epoch advance', async () => {
    const vault = createInMemoryVault()
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const secretStorage = createStubSecretStorage()
    const store = createCabinetStore()

    const initDefault = await initializeDataDirectory(io, 'CabinetAuto', secretStorage, {
      kdfIterations: TEST_KDF_ITERATIONS
    })
    expect(initDefault.inspection.settings.language).toBe('auto')
    expect(JSON.parse(vault.getFiles()['CabinetAuto/_config/settings.json'] ?? '{}')).toMatchObject(
      {
        version: 1,
        language: 'auto'
      }
    )

    const personal = await initializeDataDirectory(io, 'Personal', secretStorage, {
      language: 'zh-CN',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const work = await initializeDataDirectory(io, 'Work', secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })

    expect(personal.inspection.settings.language).toBe('zh-CN')
    expect(work.inspection.settings.language).toBe('en')

    // Settings conflict detection
    const updatedRaw = await saveDirectorySettings(
      io,
      'Work',
      { version: 1, language: 'en', requireSystemAuth: true },
      work.inspection.settingsRaw
    )
    await expect(
      saveDirectorySettings(
        io,
        'Work',
        { version: 1, language: 'zh-CN', requireSystemAuth: false },
        work.inspection.settingsRaw
      )
    ).rejects.toBeInstanceOf(DirectorySettingsConflictError)
    expect(JSON.parse(updatedRaw)).toMatchObject({ language: 'en', requireSystemAuth: true })

    // Switch store from Personal to Work and cancel stale write queue task
    store.getState().setDirectoryLoaded({
      directoryPath: 'Personal',
      schema: personal.inspection.schema,
      views: personal.inspection.views,
      settings: personal.inspection.settings,
      settingsRaw: personal.inspection.settingsRaw,
      vaultKeyMeta: {
        keyId: personal.inspection.vaultKey.keyId,
        mtime: personal.inspection.vaultKeyMtime
      },
      recordsByPath: {},
      snapshotsByPath: {},
      hasEncryptedData: false
    })

    const queue = createWriteQueue()
    const personalEpoch = queue.getEpoch()
    let markStarted: (() => void) | undefined
    const blockerStarted = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    let releaseBlocker: (() => void) | undefined
    const blocker = queue.enqueue(
      personalEpoch,
      () =>
        new Promise<void>((resolve) => {
          markStarted?.()
          releaseBlocker = resolve
        })
    )
    const staleTask = queue.enqueue(personalEpoch, () => Promise.resolve('should-not-run'))

    await blockerStarted
    // Simulate directory switch while a task is already in flight
    queue.advanceEpoch()
    releaseBlocker?.()
    await blocker
    await expect(staleTask).rejects.toBeInstanceOf(WriteQueueCancelledError)

    const reloadedPersonal = await inspectDataDirectory(io, 'Personal')
    expect(reloadedPersonal).toMatchObject({
      kind: 'cabinet-valid',
      settings: {
        language: 'zh-CN',
        requireSystemAuth: false
      }
    })
    expect(JSON.stringify(store.getState())).not.toContain(personal.recoveryCredential)
    expect(JSON.stringify(store.getState())).not.toContain(work.recoveryCredential)
  })
})

describe('records patching, duplicate recordId, and end-to-end machine migration', () => {
  it('patches records via Vault.process, raises StaleNoteError on external edit, and keeps duplicate recordId files', async () => {
    const vault = createInMemoryVault()
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const secretStorage = createStubSecretStorage()
    const queue = createWriteQueue()
    const epoch = queue.getEpoch()

    const init = await initializeDataDirectory(io, 'Cabinet', secretStorage, {
      kdfIterations: TEST_KDF_ITERATIONS
    })
    await io.process(
      'Cabinet/_config/schema.json',
      () => `${JSON.stringify(SAMPLE_SCHEMA, null, 2)}\n`
    )

    const created = await createRecordInDirectory(io, queue, epoch, 'Cabinet', {
      schema: SAMPLE_SCHEMA,
      templateId: 't_api',
      values: { f_title: 'Primary API' }
    })
    vault.clearWriteLog()

    const patched = await applyRecordPatchInDirectory(
      io,
      queue,
      epoch,
      created.snapshot,
      SAMPLE_SCHEMA,
      {
        fields: {
          f_title: { op: 'set', value: 'Updated API' }
        }
      }
    )
    expect(vault.writes.some((w) => w.startsWith('vault.process('))).toBe(true)
    expect(patched.record.fields.f_title?.value).toBe('Updated API')

    // External edit causes StaleNoteError when patching with outdated snapshot
    vault.setExternalFile(
      created.record.path,
      patched.content.replace('Updated API', 'External Edit')
    )
    await expect(
      applyRecordPatchInDirectory(io, queue, epoch, patched.snapshot, SAMPLE_SCHEMA, {
        fields: {
          f_title: { op: 'set', value: 'Conflicting Write' }
        }
      })
    ).rejects.toBeInstanceOf(StaleNoteError)

    // Duplicate recordId keeps BOTH files and marks duplicate-record-id on both
    const dupPath = 'Cabinet/records/duplicate-copy.md'
    vault.setExternalFile(dupPath, patched.content)
    const loaded = await loadDirectoryRecords(
      io,
      'Cabinet',
      SAMPLE_SCHEMA,
      init.inspection.vaultKey.keyId
    )
    const first = loaded.recordsByPath[created.record.path]
    const second = loaded.recordsByPath[dupPath]
    expect(first).toBeDefined()
    expect(second).toBeDefined()
    expect(first?.issues.some((i) => i.kind === 'duplicate-record-id')).toBe(true)
    expect(second?.issues.some((i) => i.kind === 'duplicate-record-id')).toBe(true)
  })

  it('migrates vault files only from Machine A to Machine B with recovery credential flow', async () => {
    // Machine A setup
    const vaultA = createInMemoryVault()
    const ioA = createObsidianVaultIO(asObsidianVault(vaultA))
    const storageA = createStubSecretStorage()
    const sessionA = createProtectionSession()
    const queueA = createWriteQueue()
    const auth = makeAllowedAuth()

    const initA = await initializeDataDirectory(ioA, 'Cabinet', storageA, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    await ioA.process(
      'Cabinet/_config/schema.json',
      () => `${JSON.stringify(SAMPLE_SCHEMA, null, 2)}\n`
    )
    await sessionA.configureDirectory({
      directoryPath: 'Cabinet',
      vaultKey: initA.inspection.vaultKey,
      requireSystemAuth: true,
      deviceAuth: storageA
    })

    const created = await createRecordInDirectory(ioA, queueA, queueA.getEpoch(), 'Cabinet', {
      schema: SAMPLE_SCHEMA,
      templateId: 't_api',
      values: { f_title: 'OpenAI Key' }
    })
    const ciphertext = await sessionA.encryptField(
      'sk-migration-secret',
      {
        recordId: created.record.recordId,
        scope: 'field',
        targetId: 'f_secret'
      },
      'text'
    )
    await applyRecordPatchInDirectory(
      ioA,
      queueA,
      queueA.getEpoch(),
      created.snapshot,
      SAMPLE_SCHEMA,
      {
        fields: {
          f_secret: { op: 'set-encrypted', ciphertext }
        }
      }
    )

    // Copy ONLY vault files to Machine B (empty SecretStorage!)
    const vaultB = createInMemoryVault(vaultA.getFiles())
    const ioB = createObsidianVaultIO(asObsidianVault(vaultB))
    const storageB = createStubSecretStorage()
    const sessionB = createProtectionSession()

    const inspectB = await inspectDataDirectory(ioB, 'Cabinet')
    expect(inspectB.kind).toBe('cabinet-valid')
    if (inspectB.kind !== 'cabinet-valid') return

    const cfgB = await sessionB.configureDirectory({
      directoryPath: 'Cabinet',
      vaultKey: inspectB.vaultKey,
      requireSystemAuth: true,
      deviceAuth: storageB
    })
    expect(cfgB.deviceAuthorized).toBe(false)
    expect(cfgB.needsRecoveryPrompt).toBe(true)

    const loadedB = await loadDirectoryRecords(
      ioB,
      'Cabinet',
      inspectB.schema,
      inspectB.vaultKey.keyId
    )
    expect(loadedB.hasEncryptedData).toBe(true)
    expect(loadedB.mismatchedKeyPaths).toEqual([])
    const recordB = loadedB.recordsByPath[created.record.path]
    expect(recordB?.fields.f_title?.value).toBe('OpenAI Key')
    expect(recordB?.fields.f_secret?.encrypted).toBe(ciphertext)

    // Unauthorized decryption fails (encrypted stays masked)
    await expect(
      sessionB.decryptField(
        ciphertext,
        {
          recordId: created.record.recordId,
          scope: 'field',
          targetId: 'f_secret',
          expectedKind: 'text'
        },
        auth
      )
    ).resolves.toMatchObject({ ok: false, reason: 'unauthorized' })

    // Wrong credential rejected
    const wrongCred = formatRecoveryCredential(new Uint8Array(32))
    await expect(sessionB.recoverWithCredential(wrongCred, storageB, auth)).resolves.toEqual({
      ok: false,
      reason: 'invalid-credential'
    })

    // Matching credential authorizes Machine B
    await expect(
      sessionB.recoverWithCredential(initA.recoveryCredential, storageB, auth)
    ).resolves.toEqual({ ok: true, unsupportedOsRecoveryEligible: false })

    // Restart on Machine B succeeds without re-entering credential
    const sessionB2 = createProtectionSession()
    const cfgB2 = await sessionB2.configureDirectory({
      directoryPath: 'Cabinet',
      vaultKey: inspectB.vaultKey,
      requireSystemAuth: true,
      deviceAuth: storageB
    })
    expect(cfgB2.deviceAuthorized).toBe(true)
    expect(cfgB2.needsRecoveryPrompt).toBe(false)
    await expect(
      sessionB2.decryptField(
        ciphertext,
        {
          recordId: created.record.recordId,
          scope: 'field',
          targetId: 'f_secret',
          expectedKind: 'text'
        },
        auth
      )
    ).resolves.toEqual({ ok: true, value: 'sk-migration-secret' })
  })
})

describe('Schema changes, encrypted creation and guarded deletion', () => {
  it('saves valid schema with conflict detection and rejects invalid schema without writing', async () => {
    const vault = createInMemoryVault()
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const secretStorage = createStubSecretStorage()
    const init = await initializeDataDirectory(io, 'Cabinet', secretStorage, {
      kdfIterations: TEST_KDF_ITERATIONS
    })

    const nextSchema: SchemaConfig = {
      ...init.inspection.schema,
      fields: {
        f_platform: { name: 'Platform', kind: 'text', property: 'platform' }
      },
      templates: {
        t_ak: {
          name: 'Access Key',
          enabled: true,
          fields: [{ id: 'f_platform', required: true }]
        }
      }
    }

    const savedRaw = await saveDirectorySchema(io, 'Cabinet', nextSchema, init.inspection.schemaRaw)
    expect(JSON.parse(savedRaw)).toMatchObject({ templates: { t_ak: { name: 'Access Key' } } })

    await expect(
      saveDirectorySchema(io, 'Cabinet', nextSchema, init.inspection.schemaRaw)
    ).rejects.toBeInstanceOf(DirectorySchemaConflictError)

    const invalidSchema: SchemaConfig = {
      ...nextSchema,
      templates: {
        t_bad: {
          name: 'Bad',
          enabled: true,
          fields: [{ id: 'f_missing' }]
        }
      }
    }
    await expect(saveDirectorySchema(io, 'Cabinet', invalidSchema, savedRaw)).rejects.toThrow(
      /Invalid directory schema payload/
    )
    expect(vault.getFileText('Cabinet/_config/schema.json')).toBe(savedRaw)
  })

  it('generates recordId before prepareEncrypted so AAD matches YAML record_id, and guards delete against stale files', async () => {
    const vault = createInMemoryVault()
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const secretStorage = createStubSecretStorage()
    const queue = createWriteQueue()
    const init = await initializeDataDirectory(io, 'Cabinet', secretStorage, {
      kdfIterations: TEST_KDF_ITERATIONS
    })

    const schema: SchemaConfig = {
      ...init.inspection.schema,
      fields: {
        f_name: { name: 'Name', kind: 'text', property: 'name' },
        f_secret: { name: 'Secret', kind: 'password' }
      },
      templates: {
        t_ak: {
          name: 'Access Key',
          enabled: true,
          fields: [{ id: 'f_name' }, { id: 'f_secret', required: true, protection: 'encrypted' }]
        }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', schema, init.inspection.schemaRaw)

    const session = createProtectionSession()
    await session.configureDirectory({
      directoryPath: 'Cabinet',
      vaultKey: init.inspection.vaultKey,
      requireSystemAuth: false,
      deviceAuth: secretStorage
    })

    const created = await createRecordInDirectory(io, queue, queue.getEpoch(), 'Cabinet', {
      schema,
      templateId: 't_ak',
      values: { f_name: 'Primary' },
      prepareEncrypted: async (recordId) => ({
        encryptedValues: {
          f_secret: await session.encryptField(
            'sk-aad-verified',
            { recordId, scope: 'field', targetId: 'f_secret' },
            'password'
          )
        }
      })
    })

    const ciphertext = created.record.fields.f_secret?.encrypted
    expect(ciphertext).toBeDefined()
    if (!ciphertext) throw new Error('Expected encrypted secret')
    const auth: SystemAuthProvider = {
      getCapability: () =>
        Promise.resolve({ supported: false, platform: 'test', reason: 'unavailable' }),
      authenticate: () => Promise.resolve({ ok: false, reason: 'unavailable' })
    }
    await expect(
      session.decryptField(
        ciphertext,
        {
          recordId: created.record.recordId,
          scope: 'field',
          targetId: 'f_secret',
          expectedKind: 'password'
        },
        auth
      )
    ).resolves.toEqual({ ok: true, value: 'sk-aad-verified' })

    // Stale external modification aborts delete
    vault.setExternalFile(created.record.path, `${created.content}\nexternal edit\n`)
    await expect(
      deleteRecordInDirectory(io, queue, queue.getEpoch(), created.snapshot, schema)
    ).rejects.toBeInstanceOf(StaleNoteError)
    expect(await io.exists(created.record.path)).toBe(true)

    // Matching snapshot deletes cleanly
    const reloaded = await loadDirectoryRecords(
      io,
      'Cabinet',
      schema,
      init.inspection.vaultKey.keyId
    )
    const freshSnap = reloaded.snapshotsByPath[created.record.path]
    if (!freshSnap) throw new Error('Expected reloaded snapshot')
    await deleteRecordInDirectory(io, queue, queue.getEpoch(), freshSnap, schema)
    expect(await io.exists(created.record.path)).toBe(false)
  })

  it('reads only Cabinet configuration during inspection and checks each record once at load', async () => {
    const vault = createInMemoryVault()
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const init = await initializeDataDirectory(io, 'Cabinet', createStubSecretStorage(), {
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const notePath = 'Cabinet/records/note.md'
    vault.setExternalFile('Cabinet/notes.md', 'private note')
    vault.setExternalFile('Cabinet/Archive/notes.md', 'unrelated note')
    vault.setExternalFile(notePath, '---\ntitle: Unrelated note\n---\n')
    vault.clearWriteLog()
    vault.reads.length = 0

    const inspection = await inspectDataDirectory(io, 'Cabinet', {
      knownKeyId: init.inspection.vaultKey.keyId
    })
    if (inspection.kind !== 'cabinet-valid') throw new Error('Expected a valid Cabinet directory')
    expect(vault.reads.toSorted()).toEqual([
      'Cabinet/_config/schema.json',
      'Cabinet/_config/settings.json',
      'Cabinet/_config/vault-key.md',
      'Cabinet/_config/views.json'
    ])
    vault.reads.length = 0
    const loaded = await loadDirectoryRecords(
      io,
      'Cabinet',
      inspection.schema,
      inspection.vaultKey.keyId
    )
    expect(vault.reads).toEqual([notePath])
    const note = loaded.recordsByPath[notePath]
    if (!note) throw new Error('Expected the invalid note to remain visible')
    expect(isRecordWritable(note)).toBe(false)
    expect(vault.writes).toEqual([])
  })

  it('aborts queued createRecordInDirectory and applyRecordPatchInDirectory with RecordConflictError when schema policy changes on disk', async () => {
    const vault = createInMemoryVault()
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const storage = createStubSecretStorage()
    const queue = createWriteQueue()
    const init = await initializeDataDirectory(io, 'Cabinet', storage, {
      kdfIterations: TEST_KDF_ITERATIONS
    })
    await saveDirectorySchema(io, 'Cabinet', SAMPLE_SCHEMA, init.inspection.schemaRaw)

    const created = await createRecordInDirectory(io, queue, queue.getEpoch(), 'Cabinet', {
      schema: SAMPLE_SCHEMA,
      templateId: 't_api',
      values: { f_title: 'Initial' }
    })

    // Downgrade f_secret from encrypted -> public on disk before queued writes run
    const downgraded: SchemaConfig = {
      ...SAMPLE_SCHEMA,
      templates: {
        t_api: {
          ...SAMPLE_SCHEMA.templates.t_api!,
          fields: [
            { id: 'f_title', required: true, protection: 'public' },
            { id: 'f_secret', required: false, protection: 'public' }
          ]
        }
      }
    }
    vault.setExternalFile('Cabinet/_config/schema.json', JSON.stringify(downgraded, null, 2))
    const writesBefore = vault.writes.length

    await expect(
      createRecordInDirectory(io, queue, queue.getEpoch(), 'Cabinet', {
        schema: SAMPLE_SCHEMA,
        templateId: 't_api',
        values: { f_title: 'Blocked' },
        schemaPolicyCheck: {
          rootDir: 'Cabinet',
          expectedTemplateId: 't_api',
          fieldPolicies: {
            f_secret: { kind: 'text', protection: 'encrypted', inTemplate: true }
          }
        }
      })
    ).rejects.toBeInstanceOf(RecordConflictError)
    expect(vault.writes.length).toBe(writesBefore)

    await expect(
      applyRecordPatchInDirectory(
        io,
        queue,
        queue.getEpoch(),
        created.snapshot,
        SAMPLE_SCHEMA,
        { fields: { f_title: { op: 'set', value: 'ShouldNotWrite' } } },
        {
          rootDir: 'Cabinet',
          expectedTemplateId: 't_api',
          fieldPolicies: {
            f_title: { kind: 'text', protection: 'public', inTemplate: true },
            f_secret: { kind: 'text', protection: 'encrypted', inTemplate: true }
          }
        }
      )
    ).rejects.toBeInstanceOf(RecordConflictError)
    expect(vault.getFileText(created.record.path)).toBe(created.content)
  })
})

describe('Loading records and recovering from incomplete reads', () => {
  it('handles unreadable records, corrupt views fallback, device-auth read-back failure, invalid-identity delete block, and key mismatches', async () => {
    const vault = createInMemoryVault()
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const storage = createStubSecretStorage()
    const queue = createWriteQueue()
    const init = await initializeDataDirectory(io, 'Cabinet', storage, {
      kdfIterations: TEST_KDF_ITERATIONS
    })
    await saveDirectorySchema(io, 'Cabinet', SAMPLE_SCHEMA, init.inspection.schemaRaw)

    // 1. initializeDataDirectory throws device-auth-failed if SecretStorage read-back mismatches
    const brokenStorage = {
      getSecret: () => null,
      setSecret: () => {}
    }
    await expect(
      initializeDataDirectory(io, 'BrokenAuth', brokenStorage, {
        kdfIterations: TEST_KDF_ITERATIONS
      })
    ).rejects.toMatchObject({ reason: 'device-auth-failed' })

    // 2. Corrupt views.json: default returns corrupt-or-partial; fallback mounts safe All-Records with zero writes
    const origViews = vault.getFileText('Cabinet/_config/views.json') ?? ''
    vault.setExternalFile('Cabinet/_config/views.json', '{not-json')
    const writesBeforeInspect = vault.writes.length
    const strictInspect = await inspectDataDirectory(io, 'Cabinet')
    expect(strictInspect.kind).toBe('corrupt-or-partial')
    if (strictInspect.kind !== 'corrupt-or-partial') {
      throw new Error('Expected corrupt-or-partial for strict inspect')
    }
    expect(strictInspect.reason).toBe('invalid-views')

    const fallbackInspect = await inspectDataDirectory(io, 'Cabinet', {
      allowCorruptViewsFallback: true
    })
    expect(fallbackInspect.kind).toBe('cabinet-valid')
    if (fallbackInspect.kind !== 'cabinet-valid') {
      throw new Error('Expected cabinet-valid fallback')
    }
    expect(fallbackInspect.viewsRaw).toBeNull()
    expect(fallbackInspect.viewsCorruptDetail).toBeDefined()
    expect(fallbackInspect.views).toEqual({ version: 1, defaultView: 'all', views: [] })
    expect(vault.writes.length).toBe(writesBeforeInspect)
    vault.setExternalFile('Cabinet/_config/views.json', origViews)

    // 3. Invalid identity record cannot be deleted via deleteRecordInDirectory
    const invalidRecPath = 'Cabinet/records/bad-ver.md'
    vault.setExternalFile(
      invalidRecPath,
      '---\nrecord_type: record\nrecord_version: 2\nrecord_id: "bad1"\nrecord_template: t_api\n---\n'
    )
    const loadedWithBad = await loadDirectoryRecords(
      io,
      'Cabinet',
      SAMPLE_SCHEMA,
      init.inspection.vaultKey.keyId
    )
    const badSnap = loadedWithBad.snapshotsByPath[invalidRecPath]
    if (!badSnap) throw new Error('Expected bad record snapshot')
    await expect(
      deleteRecordInDirectory(io, queue, queue.getEpoch(), badSnap, SAMPLE_SCHEMA)
    ).rejects.toBeInstanceOf(RecordCorruptError)
    expect(await io.exists(invalidRecPath)).toBe(true)

    // 4. Unreadable record blocks deleteSharedFieldInDirectory & deleteTemplateInDirectory
    const unreadablePath = 'Cabinet/records/unreadable.md'
    vault.setExternalFile(
      unreadablePath,
      '---\nrecord_type: record\nrecord_version: 1\nrecord_id: "u1"\nrecord_template: t_api\n---\n'
    )
    const schemaWithUnused: SchemaConfig = {
      ...SAMPLE_SCHEMA,
      fields: {
        ...SAMPLE_SCHEMA.fields,
        f_unused: { name: 'Unused', kind: 'text', property: 'unused_prop' }
      },
      templates: {
        ...SAMPLE_SCHEMA.templates,
        t_empty: { name: 'Empty Template', enabled: true, fields: [] }
      }
    }
    const schemaRaw = await saveDirectorySchema(
      io,
      'Cabinet',
      schemaWithUnused,
      vault.getFileText('Cabinet/_config/schema.json') ?? ''
    )
    vault.onRead = (path, run) =>
      path === unreadablePath ? Promise.reject(new Error('EACCES')) : run()
    try {
      const loadedUnreadable = await loadDirectoryRecords(
        io,
        'Cabinet',
        schemaWithUnused,
        init.inspection.vaultKey.keyId
      )
      expect(loadedUnreadable.unreadablePaths).toEqual([{ path: unreadablePath, error: 'EACCES' }])
      await expect(
        deleteSharedFieldInDirectory(
          io,
          queue,
          queue.getEpoch(),
          'Cabinet',
          'f_unused',
          schemaRaw,
          init.inspection.vaultKey.keyId
        )
      ).rejects.toBeInstanceOf(DirectoryReferenceInUseError)
      await expect(
        deleteTemplateInDirectory(
          io,
          queue,
          queue.getEpoch(),
          'Cabinet',
          't_empty',
          schemaRaw,
          init.inspection.vaultKey.keyId
        )
      ).rejects.toBeInstanceOf(DirectoryReferenceInUseError)
    } finally {
      vault.onRead = null
    }

    // 5. findRecordKeyMismatches checks template fields, local fields, and malformed headers
    const mismatchPath = 'Cabinet/records/mismatch.md'
    vault.setExternalFile(
      mismatchPath,
      [
        '---',
        'record_type: record',
        'record_version: 1',
        'record_id: "0123456789abcdef0123456789abcdef"',
        'record_template: t_api',
        'record_enc_f_secret: "cb1:0000000000000000:AAAA:BBBB"',
        '---',
        '```record-data',
        '{"local":[{"id":"loc1","name":"PIN","kind":"password","encrypted":"not-a-valid-header"}]}',
        '```',
        ''
      ].join('\n')
    )
    const loadedMismatch = await loadDirectoryRecords(
      io,
      'Cabinet',
      schemaWithUnused,
      init.inspection.vaultKey.keyId
    )
    expect(loadedMismatch.mismatchedKeyPaths).toContain(mismatchPath)
    const recMismatch = loadedMismatch.recordsByPath[mismatchPath]
    if (!recMismatch) throw new Error('Expected mismatched record')
    expect(findRecordKeyMismatches(recMismatch, init.inspection.vaultKey.keyId)).toEqual([
      'field:f_secret',
      'local:loc1'
    ])
  })

  it('handles concurrent A/B refreshes, write A during delete B, transient retry + syncError, duplicate-ID parity, key mismatch lock, and frozen baselines in CabinetPlugin', async () => {
    const vault = createInMemoryVault()
    const storage = createStubSecretStorage()
    const app = createMockApp({ vault, secretStorage: storage })
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const queue = createWriteQueue()
    const initA = await initializeDataDirectory(io, 'DirA', storage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const initB = await initializeDataDirectory(io, 'DirB', storage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const schemaRaw = await saveDirectorySchema(
      io,
      'DirA',
      SAMPLE_SCHEMA,
      initA.inspection.schemaRaw
    )
    await saveDirectorySchema(io, 'DirB', SAMPLE_SCHEMA, initB.inspection.schemaRaw)

    const recA = await createRecordInDirectory(io, queue, queue.getEpoch(), 'DirA', {
      schema: SAMPLE_SCHEMA,
      templateId: 't_api',
      values: { f_title: 'Alpha' }
    })
    const recB = await createRecordInDirectory(io, queue, queue.getEpoch(), 'DirA', {
      schema: SAMPLE_SCHEMA,
      templateId: 't_api',
      values: { f_title: 'Beta' }
    })

    app.initialData = {
      activeDirectory: 'DirA',
      knownVaultKeys: { DirA: initA.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitUntil(() => plugin.store.getState().status === 'ready')
      expect(plugin.store.getState().status).toBe('ready')
      expect(plugin.store.getState().deviceAuthorized).toBe(true)

      const actions = plugin.createWorkbenchActions()

      // 1. Concurrent external updates to A and B: both survive even when A resolves AFTER B
      const gateA = createDeferred<string>()
      const gateB = createDeferred<string>()
      app.vault.onRead = (path, run) => {
        if (path === recA.record.path) return gateA.promise
        if (path === recB.record.path) return gateB.promise
        return run()
      }
      const nextAContent = recA.content.replace('Alpha', 'Alpha-2')
      const nextBContent = recB.content.replace('Beta', 'Beta-2')
      app.vault.setExternalFile(recA.record.path, nextAContent)
      app.vault.setExternalFile(recB.record.path, nextBContent)
      gateB.resolve(nextBContent)
      await waitUntil(
        () =>
          plugin.store.getState().recordsByPath[recB.record.path]?.fields.f_title?.value ===
          'Beta-2'
      )
      gateA.resolve(nextAContent)
      await waitUntil(
        () =>
          plugin.store.getState().recordsByPath[recA.record.path]?.fields.f_title?.value ===
          'Alpha-2'
      )
      app.vault.onRead = null

      expect(plugin.store.getState().recordsByPath[recA.record.path]?.fields.f_title?.value).toBe(
        'Alpha-2'
      )
      expect(plugin.store.getState().recordsByPath[recB.record.path]?.fields.f_title?.value).toBe(
        'Beta-2'
      )

      // 2. Internal write on A while external delete hits B AND external edit hits A (write A fails)
      const snapA = plugin.store.getState().snapshotsByPath[recA.record.path]
      if (!snapA) throw new Error('Expected snapA')
      const procGate = createDeferred<void>()
      let releaseProc!: () => void
      const procReleased = new Promise<void>((resolve) => {
        releaseProc = resolve
      })
      app.vault.onProcess = async (path, run) => {
        if (path === recA.record.path) {
          procGate.resolve()
          await procReleased
          throw new Error('simulated-write-fail')
        }
        return run()
      }
      const writePromise = actions.updateRecord(recA.record.path, snapA, {
        mode: 'edit',
        hasChanges: true,
        publicFieldOps: { f_title: { op: 'set', value: 'ShouldFail' } },
        pendingEncryptFieldOps: [],
        publicLocalOps: [],
        pendingEncryptLocalOps: []
      })
      await procGate.promise
      // Delete B while A write is in flight -> B disappears immediately
      app.vault.deleteExternalFile(recB.record.path)
      await waitUntil(() => plugin.store.getState().recordsByPath[recB.record.path] === undefined)
      expect(plugin.store.getState().recordsByPath[recB.record.path]).toBeUndefined()
      // Modify A externally while A write is in flight -> reconciled after A write fails
      const extA = recA.content.replace('Alpha', 'Alpha-External')
      app.vault.setExternalFile(recA.record.path, extA)
      releaseProc()
      const failedWrite = await writePromise
      app.vault.onProcess = null
      expect(failedWrite.ok).toBe(false)
      await waitUntil(
        () =>
          plugin.store.getState().recordsByPath[recA.record.path]?.fields.f_title?.value ===
          'Alpha-External'
      )

      // 3. Transient read failure retries once cleanly; persistent failure sets syncError
      const extA2 = recA.content.replace('Alpha', 'Alpha-RetryOk')
      let attempts = 0
      app.vault.onRead = (path, run) => {
        if (path === recA.record.path) {
          attempts += 1
          if (attempts === 1) return Promise.reject(new Error('EBUSY'))
        }
        return run()
      }
      app.vault.setExternalFile(recA.record.path, extA2)
      await waitUntil(
        () =>
          plugin.store.getState().recordsByPath[recA.record.path]?.fields.f_title?.value ===
          'Alpha-RetryOk'
      )
      expect(plugin.store.getState().syncError).toBeNull()

      app.vault.onRead = (path, run) =>
        path === recA.record.path ? Promise.reject(new Error('EACCES')) : run()
      app.vault.setExternalFile(recA.record.path, recA.content.replace('Alpha', 'Alpha-Fail'))
      await waitUntil(() => plugin.store.getState().syncError === 'EACCES')
      app.vault.onRead = null

      // 4. Incremental duplicate-ID matches full scan & clears when moved away
      const dupPath = 'DirA/records/dup-copy.md'
      app.vault.setExternalFile(dupPath, recA.content.replace('Alpha', 'Alpha-Copy'))
      await waitUntil(() =>
        Boolean(
          plugin.store
            .getState()
            .recordsByPath[dupPath]?.issues.some((i) => i.kind === 'duplicate-record-id')
        )
      )
      expect(
        plugin.store
          .getState()
          .recordsByPath[recA.record.path]?.issues.some((i) => i.kind === 'duplicate-record-id')
      ).toBe(true)
      app.vault.deleteExternalFile(dupPath)
      await waitUntil(
        () =>
          !plugin.store
            .getState()
            .recordsByPath[recA.record.path]?.issues.some((i) => i.kind === 'duplicate-record-id')
      )

      // 5. frozen baseline on encryptPendingField aborts when directory/schema/value changes
      const pendingPath = 'DirA/records/pending-1.md'
      const pendingContent = [
        '---',
        'record_type: record',
        'record_version: 1',
        'record_id: "abcdef0123456789abcdef0123456789"',
        'record_template: t_api',
        'title: "Plain Secret"',
        'api_secret: "plain-secret-val"',
        '---',
        ''
      ].join('\n')
      app.vault.setExternalFile(pendingPath, pendingContent)
      await waitUntil(() => Boolean(plugin.store.getState().snapshotsByPath[pendingPath]))
      const pendingSnap = plugin.store.getState().snapshotsByPath[pendingPath]
      if (!pendingSnap) throw new Error('Expected pendingSnap')
      const badDirEnc = await actions.encryptPendingField(
        {
          recordPath: pendingPath,
          fieldId: 'f_secret',
          snapshot: pendingSnap,
          expectedDirectoryPath: 'OtherDir',
          expectedTemplateId: 't_api',
          expectedValue: 'plain-secret-val',
          expectedSchemaRaw: schemaRaw
        },
        () => true
      )
      expect(badDirEnc).toEqual({ ok: false, reason: 'stale' })
      expect(app.vault.getFileText(pendingPath)).toBe(pendingContent)

      const badValEnc = await actions.encryptPendingField(
        {
          recordPath: pendingPath,
          fieldId: 'f_secret',
          snapshot: pendingSnap,
          expectedDirectoryPath: 'DirA',
          expectedTemplateId: 't_api',
          expectedValue: 'wrong-old-value',
          expectedSchemaRaw: schemaRaw
        },
        () => true
      )
      expect(badValEnc).toEqual({ ok: false, reason: 'conflict' })
      expect(app.vault.getFileText(pendingPath)).toBe(pendingContent)

      // 6. swap vault-key.md to DirB's key while DirA has record with DirA's cipher -> mismatch locks session & preserves knownVaultKeys
      const validEnc = await actions.encryptPendingField(
        {
          recordPath: pendingPath,
          fieldId: 'f_secret',
          snapshot: pendingSnap,
          expectedDirectoryPath: 'DirA',
          expectedTemplateId: 't_api',
          expectedValue: 'plain-secret-val',
          expectedSchemaRaw: schemaRaw
        },
        () => true
      )
      expect(validEnc.ok).toBe(true)
      const dirAKeyText = app.vault.getFileText('DirA/_config/vault-key.md') ?? ''
      const dirBKeyText = app.vault.getFileText('DirB/_config/vault-key.md') ?? ''
      app.vault.setExternalFile('DirA/_config/vault-key.md', dirBKeyText)
      await waitUntil(
        () =>
          plugin.store.getState().status === 'ready' &&
          plugin.store.getState().keyMismatchPaths.includes(pendingPath)
      )
      expect(plugin.store.getState().deviceAuthorized).toBe(false)
      expect(readKnownVaultKey(app.initialData, 'DirA')).toBe(initA.inspection.vaultKey.keyId)

      // Restore correct key file and re-check -> recovers cleanly
      app.vault.setExternalFile('DirA/_config/vault-key.md', dirAKeyText)
      await actions.recheckDirectory?.()
      await waitUntil(
        () =>
          plugin.store.getState().status === 'ready' &&
          plugin.store.getState().keyMismatchPaths.length === 0 &&
          plugin.store.getState().deviceAuthorized
      )

      // 7. rename inside records/, out of records/, and back into records/
      const renamedPath = 'DirA/records/renamed-rec.md'
      await vault.adapter.rename(recA.record.path, renamedPath)
      await waitUntil(
        () =>
          plugin.store.getState().recordsByPath[recA.record.path] === undefined &&
          plugin.store.getState().recordsByPath[renamedPath] !== undefined
      )
      await vault.adapter.rename(renamedPath, 'DirA/moved-out.md')
      await waitUntil(() => plugin.store.getState().recordsByPath[renamedPath] === undefined)
      await vault.adapter.rename('DirA/moved-out.md', recA.record.path)
      await waitUntil(() => plugin.store.getState().recordsByPath[recA.record.path] !== undefined)
    } finally {
      plugin.unload()
    }
  })
})

describe('Configuration saves and incremental indexing', () => {
  it('preserves unknown JSON keys across config saves, blocks bulk starter presets on non-blank zero-template dirs, and supports partial-save recovery via applyStarterViewsOnly', async () => {
    const vault = createInMemoryVault()
    const storage = createStubSecretStorage()
    const app = createMockApp({ vault, secretStorage: storage })
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const init = await initializeDataDirectory(io, 'Cfg', storage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })

    // 1. Preserve unknown top-level keys in settings.json, schema.json, and views.json
    const settingsWithFuture = JSON.stringify(
      { version: 1, language: 'en', requireSystemAuth: false, future: 42 },
      null,
      2
    )
    vault.setExternalFile('Cfg/_config/settings.json', settingsWithFuture)
    const savedSettings = await saveDirectorySettings(
      io,
      'Cfg',
      { version: 1, language: 'zh-CN', requireSystemAuth: false },
      settingsWithFuture
    )
    expect(JSON.parse(savedSettings)).toEqual({
      version: 1,
      language: 'zh-CN',
      requireSystemAuth: false,
      future: 42
    })

    const schemaWithFuture = JSON.stringify(
      {
        format: 'template-records',
        version: 1,
        options: {},
        lists: {},
        fields: { f_keep: { name: 'Keep', kind: 'text', property: 'keep' } },
        templates: {},
        future_schema: 'keep-schema'
      },
      null,
      2
    )
    vault.setExternalFile('Cfg/_config/schema.json', schemaWithFuture)
    const savedSchemaRaw = await saveDirectorySchema(
      io,
      'Cfg',
      {
        format: 'template-records',
        version: 1,
        options: {},
        lists: {},
        fields: { f_keep: { name: 'Keep', kind: 'text', property: 'keep' } },
        templates: {}
      },
      schemaWithFuture
    )
    expect(JSON.parse(savedSchemaRaw)).toMatchObject({ future_schema: 'keep-schema' })

    const viewsWithFuture = JSON.stringify(
      { version: 1, defaultView: 'all', views: [], future_views: true },
      null,
      2
    )
    vault.setExternalFile('Cfg/_config/views.json', viewsWithFuture)
    const savedViewsRaw = await saveDirectoryViews(
      io,
      'Cfg',
      { version: 1, defaultView: 'all', views: [] },
      viewsWithFuture
    )
    expect(JSON.parse(savedViewsRaw)).toMatchObject({ future_views: true })

    // 2. isBlankDirectoryConfig: false when templates is empty but fields/lists/options/views remain
    expect(
      isBlankDirectoryConfig(
        {
          format: 'template-records',
          version: 1,
          options: {},
          lists: {},
          fields: { f_keep: { name: 'Keep', kind: 'text', property: 'keep' } },
          templates: {}
        },
        { version: 1, defaultView: 'all', views: [] }
      )
    ).toBe(false)
    expect(
      isBlankDirectoryConfig(
        {
          format: 'template-records',
          version: 1,
          options: {},
          lists: {},
          fields: {},
          templates: {}
        },
        { version: 1, defaultView: 'all', views: [] }
      )
    ).toBe(true)

    // 3. CabinetPlugin refuses bulk applyStarterPresets on zero-template non-blank config with zero writes
    app.initialData = {
      activeDirectory: 'Cfg',
      knownVaultKeys: { Cfg: init.inspection.vaultKey.keyId }
    }
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitUntil(() => plugin.store.getState().status === 'ready')
      const actions = plugin.createWorkbenchActions()
      const writesBefore = vault.writes.length
      const refused = await actions.applyStarterPresets?.()
      expect(refused).toEqual({ ok: false, reason: 'conflict' })
      expect(vault.writes.length).toBe(writesBefore)

      // 4. Truly blank directory: views.json failure during applyStarterPresets yields partialSaved: { schema: true, views: false }
      const blankInit = await initializeDataDirectory(io, 'Blank', storage, {
        language: 'en',
        kdfIterations: TEST_KDF_ITERATIONS
      })
      app.initialData = {
        activeDirectory: 'Blank',
        knownVaultKeys: {
          Cfg: init.inspection.vaultKey.keyId,
          Blank: blankInit.inspection.vaultKey.keyId
        }
      }
      const blankPlugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
      try {
        blankPlugin.onload()
        await waitUntil(
          () =>
            blankPlugin.store.getState().status === 'ready' &&
            blankPlugin.store.getState().directoryPath === 'Blank'
        )
        const blankActions = blankPlugin.createWorkbenchActions()
        const origProcess = vault.onProcess
        vault.onProcess = (path, run) => {
          if (path === 'Blank/_config/views.json') {
            return Promise.reject(new Error('views-io-fail'))
          }
          return run()
        }
        const partialRes = await blankActions.applyStarterPresets?.()
        vault.onProcess = origProcess
        expect(partialRes?.ok).toBe(false)
        expect(partialRes).toMatchObject({ partialSaved: { schema: true, views: false } })
        expect(
          Object.keys(blankPlugin.store.getState().schema?.templates ?? {}).length
        ).toBeGreaterThan(0)
        expect(blankPlugin.store.getState().views?.views).toEqual([])

        // Retry via applyStarterViewsOnly adds starter views without duplicating schema definitions
        const templateCountBeforeRetry = Object.keys(
          blankPlugin.store.getState().schema?.templates ?? {}
        ).length
        const retryRes = await blankActions.applyStarterViewsOnly?.()
        expect(retryRes).toEqual({ ok: true })
        expect(Object.keys(blankPlugin.store.getState().schema?.templates ?? {}).length).toBe(
          templateCountBeforeRetry
        )
        expect((blankPlugin.store.getState().views?.views ?? []).length).toBeGreaterThan(0)
      } finally {
        blankPlugin.unload()
      }
    } finally {
      plugin.unload()
    }
  })

  it('updates derivedByPath incrementally for 1 record, drops old plaintext on protection tightening, and reads each record once on directory load', async () => {
    const vault = createInMemoryVault()
    const storage = createStubSecretStorage()
    const app = createMockApp({ vault, secretStorage: storage })
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const queue = createWriteQueue()
    const init = await initializeDataDirectory(io, 'Perf', storage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    await saveDirectorySchema(io, 'Perf', SAMPLE_SCHEMA, init.inspection.schemaRaw)
    const r1 = await createRecordInDirectory(io, queue, queue.getEpoch(), 'Perf', {
      schema: SAMPLE_SCHEMA,
      templateId: 't_api',
      values: { f_title: 'One-Secret-Hint' }
    })
    const r2 = await createRecordInDirectory(io, queue, queue.getEpoch(), 'Perf', {
      schema: SAMPLE_SCHEMA,
      templateId: 't_api',
      values: { f_title: 'Two-Stable' }
    })

    app.initialData = {
      activeDirectory: 'Perf',
      knownVaultKeys: { Perf: init.inspection.vaultKey.keyId }
    }
    vault.reads.length = 0
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitUntil(() => plugin.store.getState().status === 'ready')
      // Single-pass load: each record read exactly once
      expect(vault.reads.filter((p) => p === r1.record.path)).toHaveLength(1)
      expect(vault.reads.filter((p) => p === r2.record.path)).toHaveLength(1)

      const prevDerived = plugin.store.getState().derivedByPath
      const prevOrder = plugin.store.getState().orderedRecordPaths
      const r1Updated = {
        ...r1.record,
        fields: {
          ...r1.record.fields,
          f_title: { fieldId: 'f_title', state: 'public' as const, value: 'One-Updated' }
        }
      }
      plugin.store.getState().updateRecord(r1Updated, r1.snapshot)
      const nextDerived = plugin.store.getState().derivedByPath
      // Untouched record preserves exact object identity AND orderedRecordPaths keeps reference
      expect(nextDerived[r2.record.path]).toBe(prevDerived[r2.record.path])
      expect(nextDerived[r1.record.path]).not.toBe(prevDerived[r1.record.path])
      expect(plugin.store.getState().orderedRecordPaths).toBe(prevOrder)
      expect(nextDerived[r1.record.path]?.searchEntry.values).toContain('One-Updated')

      // Tightening f_title to encrypted clears old value from derivedByPath immediately
      const tightenedSchema: SchemaConfig = {
        ...SAMPLE_SCHEMA,
        templates: {
          t_api: {
            ...SAMPLE_SCHEMA.templates.t_api!,
            fields: [
              { id: 'f_title', required: true, protection: 'encrypted' },
              { id: 'f_secret', required: false, protection: 'encrypted' }
            ]
          }
        }
      }
      plugin.store.getState().setSchemaAndRecords({
        schema: tightenedSchema,
        schemaRaw: JSON.stringify(tightenedSchema),
        recordsByPath: plugin.store.getState().recordsByPath,
        snapshotsByPath: plugin.store.getState().snapshotsByPath,
        hasEncryptedData: false
      })
      expect(
        plugin.store.getState().derivedByPath[r1.record.path]?.searchEntry.values
      ).not.toContain('One-Updated')
      expect(
        plugin.store.getState().derivedByPath[r2.record.path]?.searchEntry.values
      ).not.toContain('Two-Stable')
    } finally {
      plugin.unload()
    }
  })
})

describe('Changes during directory switches and queued writes', () => {
  it('cancels in-flight createRecord across DirA -> DirB (and DirA -> DirB -> DirA) switches with zero cross-key writes', async () => {
    const vault = createInMemoryVault()
    const storage = createStubSecretStorage()
    const app = createMockApp({ vault, secretStorage: storage })
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const queue = createWriteQueue()
    const initA = await initializeDataDirectory(io, 'DirA', storage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const initB = await initializeDataDirectory(io, 'DirB', storage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    await saveDirectorySchema(io, 'DirA', SAMPLE_SCHEMA, initA.inspection.schemaRaw)
    await saveDirectorySchema(io, 'DirB', SAMPLE_SCHEMA, initB.inspection.schemaRaw)

    await createRecordInDirectory(io, queue, queue.getEpoch(), 'DirA', {
      schema: SAMPLE_SCHEMA,
      templateId: 't_api',
      values: { f_title: 'Alpha' }
    })
    await createRecordInDirectory(io, queue, queue.getEpoch(), 'DirA', {
      schema: SAMPLE_SCHEMA,
      templateId: 't_api',
      values: { f_title: 'Beta' }
    })

    app.initialData = {
      activeDirectory: 'DirA',
      knownVaultKeys: {
        DirA: initA.inspection.vaultKey.keyId,
        DirB: initB.inspection.vaultKey.keyId
      }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitUntil(
        () =>
          plugin.store.getState().status === 'ready' &&
          plugin.store.getState().directoryPath === 'DirA' &&
          plugin.store.getState().deviceAuthorized
      )
      const actions = plugin.createWorkbenchActions()
      const settingsTab = app.settingTabs[0]
      if (!settingsTab) throw new Error('Expected registered settings tab')
      const dirARecordsBefore = (await io.list('DirA/records')).files.length
      const dirBRecordsBefore = (await io.list('DirB/records')).files.length

      // Pause DirA/records list during createRecord, switch to DirB, then release list
      const entered = createDeferred<void>()
      const release = createDeferred<void>()
      const originalList = vault.adapter.list.bind(vault.adapter)
      let paused = false
      const listSpy = vi.spyOn(vault.adapter, 'list').mockImplementation(async (dir) => {
        if (!paused && dir === 'DirA/records') {
          paused = true
          entered.resolve()
          await release.promise
        }
        return originalList(dir)
      })
      try {
        const createPromise = actions.createRecord({
          mode: 'create',
          templateId: 't_api',
          publicValues: { f_title: 'Third' },
          pendingEncryptFields: [{ fieldId: 'f_secret', kind: 'text', value: 'synth-secret-a' }],
          publicLocalFields: [],
          pendingEncryptLocalFields: []
        })
        await entered.promise

        // Switch active directory to DirB through real Settings tab UI
        settingsTab.display()
        await waitUntil(() => settingsTab.containerEl.querySelector('input') !== null)
        const input = settingsTab.containerEl.querySelector('input')
        if (!(input instanceof HTMLInputElement)) {
          throw new Error('Expected directory input in settings tab')
        }
        setReactInputValue(input, 'DirB')
        const confirmBtn = Array.from(settingsTab.containerEl.querySelectorAll('button')).find(
          (btn) => btn.textContent?.includes('Use this directory')
        )
        if (!confirmBtn) throw new Error('Expected Use this directory button')
        confirmBtn.click()
        await waitUntil(
          () =>
            plugin.store.getState().status === 'ready' &&
            plugin.store.getState().directoryPath === 'DirB' &&
            plugin.store.getState().deviceAuthorized
        )

        release.resolve()
        const res = await createPromise
        expect(res.ok).toBe(false)
        expect(res).toMatchObject({ reason: 'stale' })
      } finally {
        release.resolve()
        listSpy.mockRestore()
        settingsTab.hide()
      }

      const dirARecordsAfter = (await io.list('DirA/records')).files
      const dirBRecordsAfter = (await io.list('DirB/records')).files
      expect(dirARecordsAfter).toHaveLength(dirARecordsBefore)
      expect(dirBRecordsAfter).toHaveLength(dirBRecordsBefore)
    } finally {
      plugin.unload()
    }
  })

  it('cancels createRecord during encryptField, during exists check, and across DirA -> DirB -> DirA while preserving normal write', async () => {
    const vault = createInMemoryVault()
    const storage = createStubSecretStorage()
    const app = createMockApp({ vault, secretStorage: storage })
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const initA = await initializeDataDirectory(io, 'DirA', storage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const initB = await initializeDataDirectory(io, 'DirB', storage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    await saveDirectorySchema(io, 'DirA', SAMPLE_SCHEMA, initA.inspection.schemaRaw)
    await saveDirectorySchema(io, 'DirB', SAMPLE_SCHEMA, initB.inspection.schemaRaw)
    app.initialData = {
      activeDirectory: 'DirA',
      knownVaultKeys: {
        DirA: initA.inspection.vaultKey.keyId,
        DirB: initB.inspection.vaultKey.keyId
      }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitUntil(
        () =>
          plugin.store.getState().status === 'ready' &&
          plugin.store.getState().directoryPath === 'DirA' &&
          plugin.store.getState().deviceAuthorized
      )
      const actions = plugin.createWorkbenchActions()
      const settingsTab = app.settingTabs[0]
      if (!settingsTab) throw new Error('Expected settings tab')
      const switchDir = async (target: string) => {
        settingsTab.display()
        await waitUntil(() => settingsTab.containerEl.querySelector('input') !== null)
        const input = settingsTab.containerEl.querySelector('input')
        if (!(input instanceof HTMLInputElement)) throw new Error('Expected directory input')
        setReactInputValue(input, target)
        const confirmBtn = Array.from(settingsTab.containerEl.querySelectorAll('button')).find(
          (btn) => btn.textContent?.includes('Use this directory')
        )
        if (!confirmBtn) throw new Error('Expected confirm button')
        confirmBtn.click()
        await waitUntil(
          () =>
            plugin.store.getState().status === 'ready' &&
            plugin.store.getState().directoryPath === target &&
            plugin.store.getState().deviceAuthorized
        )
        settingsTab.hide()
      }

      // Case 1: pause during encryptField and do DirA -> DirB -> DirA
      const encEntered = createDeferred<void>()
      const encRelease = createDeferred<void>()
      const origEncrypt = plugin.protection.encryptField
      const encSpy = vi
        .spyOn(plugin.protection, 'encryptField')
        .mockImplementation(async (val, ctx, kind, binding) => {
          encEntered.resolve()
          await encRelease.promise
          return origEncrypt(val, ctx, kind, binding)
        })
      try {
        const p = actions.createRecord({
          mode: 'create',
          templateId: 't_api',
          publicValues: { f_title: 'BounceABA' },
          pendingEncryptFields: [{ fieldId: 'f_secret', kind: 'text', value: 'synth-aba' }],
          publicLocalFields: [],
          pendingEncryptLocalFields: []
        })
        await encEntered.promise
        await switchDir('DirB')
        await switchDir('DirA')
        encRelease.resolve()
        const res = await p
        expect(res).toMatchObject({ ok: false, reason: 'stale' })
      } finally {
        encRelease.resolve()
        encSpy.mockRestore()
      }
      expect((await io.list('DirA/records')).files).toHaveLength(0)

      // Case 2: pause during final io.exists check before io.write
      const existsEntered = createDeferred<void>()
      const existsRelease = createDeferred<void>()
      const origExists = vault.adapter.exists.bind(vault.adapter)
      let pausedExists = false
      const existsSpy = vi.spyOn(vault.adapter, 'exists').mockImplementation(async (p) => {
        if (!pausedExists && p.startsWith('DirA/records/') && p.endsWith('.md')) {
          pausedExists = true
          existsEntered.resolve()
          await existsRelease.promise
        }
        return origExists(p)
      })
      try {
        const p = actions.createRecord({
          mode: 'create',
          templateId: 't_api',
          publicValues: { f_title: 'DuringExists' },
          pendingEncryptFields: [{ fieldId: 'f_secret', kind: 'text', value: 'synth-exists' }],
          publicLocalFields: [],
          pendingEncryptLocalFields: []
        })
        await existsEntered.promise
        await switchDir('DirB')
        existsRelease.resolve()
        const res = await p
        expect(res).toMatchObject({ ok: false, reason: 'stale' })
      } finally {
        existsRelease.resolve()
        existsSpy.mockRestore()
      }
      expect((await io.list('DirA/records')).files).toHaveLength(0)
      expect((await io.list('DirB/records')).files).toHaveLength(0)

      // Case 3: normal write on DirB succeeds once and decrypts under DirB key
      const writesBefore = vault.writes.length
      const normal = await actions.createRecord({
        mode: 'create',
        templateId: 't_api',
        publicValues: { f_title: 'CleanB' },
        pendingEncryptFields: [{ fieldId: 'f_secret', kind: 'text', value: 'synth-b-ok' }],
        publicLocalFields: [],
        pendingEncryptLocalFields: []
      })
      expect(normal.ok).toBe(true)
      if (!normal.ok || !normal.data) throw new Error('Expected normal create to succeed')
      const cipher = normal.data.fields.f_secret?.encrypted
      expect(cipher?.startsWith(`cb1:${initB.inspection.vaultKey.keyId}:`)).toBe(true)
      expect(
        vault.writes.slice(writesBefore).filter((w) => w.includes('DirB/records/'))
      ).toHaveLength(1)
    } finally {
      plugin.unload()
    }
  })

  it('aborts in-flight public createRecord when schema tightens protection to encrypted mid-create', async () => {
    const vault = createInMemoryVault()
    const storage = createStubSecretStorage()
    const app = createMockApp({ vault, secretStorage: storage })
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const queue = createWriteQueue()
    const initA = await initializeDataDirectory(io, 'DirA', storage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    await saveDirectorySchema(io, 'DirA', SAMPLE_SCHEMA, initA.inspection.schemaRaw)
    await createRecordInDirectory(io, queue, queue.getEpoch(), 'DirA', {
      schema: SAMPLE_SCHEMA,
      templateId: 't_api',
      values: { f_title: 'Alpha' }
    })
    await createRecordInDirectory(io, queue, queue.getEpoch(), 'DirA', {
      schema: SAMPLE_SCHEMA,
      templateId: 't_api',
      values: { f_title: 'Beta' }
    })
    app.initialData = {
      activeDirectory: 'DirA',
      knownVaultKeys: { DirA: initA.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitUntil(
        () =>
          plugin.store.getState().status === 'ready' &&
          plugin.store.getState().directoryPath === 'DirA'
      )
      const actions = plugin.createWorkbenchActions()

      const entered = createDeferred<void>()
      const release = createDeferred<void>()
      const originalList = vault.adapter.list.bind(vault.adapter)
      let paused = false
      const listSpy = vi.spyOn(vault.adapter, 'list').mockImplementation(async (dir) => {
        if (!paused && dir === 'DirA/records') {
          paused = true
          entered.resolve()
          await release.promise
        }
        return originalList(dir)
      })
      try {
        const createPromise = actions.createRecord({
          mode: 'create',
          templateId: 't_api',
          publicValues: { f_title: 'Third' },
          pendingEncryptFields: [],
          publicLocalFields: [],
          pendingEncryptLocalFields: []
        })
        await entered.promise

        // Tighten f_title protection to encrypted after first verifySchemaPolicyOnDisk already ran
        const tightened: SchemaConfig = {
          ...SAMPLE_SCHEMA,
          templates: {
            t_api: {
              ...SAMPLE_SCHEMA.templates.t_api!,
              fields: [
                { id: 'f_title', required: true, protection: 'encrypted' },
                { id: 'f_secret', required: false, protection: 'encrypted' }
              ]
            }
          }
        }
        vault.setExternalFile('DirA/_config/schema.json', JSON.stringify(tightened, null, 2))
        await waitUntil(
          () =>
            plugin.store.getState().schema?.templates.t_api?.fields.find((f) => f.id === 'f_title')
              ?.protection === 'encrypted'
        )

        release.resolve()
        const res = await createPromise
        expect(res.ok).toBe(false)
        expect(res).toMatchObject({ reason: 'conflict' })
      } finally {
        release.resolve()
        listSpy.mockRestore()
      }

      const files = (await io.list('DirA/records')).files
      expect(files).toHaveLength(2)
      for (const file of files) {
        expect(vault.getFileText(file)).not.toContain('Third')
      }
      expect(
        Object.values(plugin.store.getState().derivedByPath).some((d) =>
          d.searchEntry.values.includes('Third')
        )
      ).toBe(false)

      // Unrelated settings change still allows normal creation under tightened encrypted path
      vault.setExternalFile(
        'DirA/_config/settings.json',
        JSON.stringify({ version: 1, language: 'zh-CN', requireSystemAuth: false }, null, 2)
      )
      await waitUntil(() => plugin.store.getState().settings?.language === 'zh-CN')
      const encCreate = await actions.createRecord({
        mode: 'create',
        templateId: 't_api',
        publicValues: {},
        pendingEncryptFields: [{ fieldId: 'f_title', kind: 'text', value: 'ThirdEnc' }],
        publicLocalFields: [],
        pendingEncryptLocalFields: []
      })
      expect(encCreate.ok).toBe(true)
      const encFile = encCreate.ok && encCreate.data ? vault.getFileText(encCreate.data.path) : null
      expect(encFile).not.toContain('ThirdEnc')
    } finally {
      plugin.unload()
    }
  })

  it('reconciles record edits, requireSystemAuth tightening, creates, deletes, chained renames, and config edits occurring during loading', async () => {
    const vault = createInMemoryVault()
    const storage = createStubSecretStorage()
    const app = createMockApp({ vault, secretStorage: storage })
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const queue = createWriteQueue()
    const initA = await initializeDataDirectory(io, 'DirA', storage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    await saveDirectorySchema(io, 'DirA', SAMPLE_SCHEMA, initA.inspection.schemaRaw)
    const alpha = await createRecordInDirectory(io, queue, queue.getEpoch(), 'DirA', {
      schema: SAMPLE_SCHEMA,
      templateId: 't_api',
      values: { f_title: 'Alpha' }
    })
    const chainA = await createRecordInDirectory(io, queue, queue.getEpoch(), 'DirA', {
      schema: SAMPLE_SCHEMA,
      templateId: 't_api',
      values: { f_title: 'ChainStart' }
    })
    app.initialData = {
      activeDirectory: 'DirA',
      knownVaultKeys: { DirA: initA.inspection.vaultKey.keyId }
    }

    const oldAlpha = vault.getFileText(alpha.record.path) ?? ''
    const entered = createDeferred<void>()
    const release = createDeferred<void>()
    let paused = false
    vault.onRead = (path, run) => {
      if (!paused && path === alpha.record.path) {
        paused = true
        entered.resolve()
        return release.promise.then(() => oldAlpha)
      }
      return run()
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await entered.promise
      expect(plugin.store.getState().status).toBe('loading')

      // External record edit + requireSystemAuth tightening + create + chained rename + views edit during loading
      vault.setExternalFile(alpha.record.path, oldAlpha.replace('Alpha', 'Latest'))
      vault.setExternalFile(
        'DirA/_config/settings.json',
        JSON.stringify({ version: 1, language: 'en', requireSystemAuth: true }, null, 2)
      )
      const createdDuringLoad = 'DirA/records/created-load.md'
      vault.setExternalFile(
        createdDuringLoad,
        oldAlpha
          .replace(alpha.record.recordId, '1234567890abcdef1234567890abcdef')
          .replace('Alpha', 'CreatedInLoad')
      )
      await vault.adapter.rename(chainA.record.path, 'DirA/records/chain-b.md')
      await vault.adapter.rename('DirA/records/chain-b.md', 'DirA/records/chain-c.md')
      vault.setExternalFile(
        'DirA/_config/views.json',
        JSON.stringify(
          {
            version: 1,
            defaultView: 'v_load',
            views: [{ id: 'v_load', name: 'LoadedView', templates: ['t_api'], tables: {} }]
          },
          null,
          2
        )
      )

      // Remove one-shot interceptor and let stale Alpha read resolve
      vault.onRead = null
      release.resolve()

      await waitUntil(() => plugin.store.getState().status === 'ready')
      expect(plugin.store.getState().recordsByPath[alpha.record.path]?.fields.f_title?.value).toBe(
        'Latest'
      )
      expect(plugin.store.getState().settings?.requireSystemAuth).toBe(true)
      expect(plugin.protection.getState().requireSystemAuth).toBe(true)
      expect(plugin.protection.getState().viewVerified).toBe(false)
      expect(plugin.store.getState().recordsByPath[createdDuringLoad]?.fields.f_title?.value).toBe(
        'CreatedInLoad'
      )
      expect(plugin.store.getState().recordsByPath[chainA.record.path]).toBeUndefined()
      expect(plugin.store.getState().recordsByPath['DirA/records/chain-b.md']).toBeUndefined()
      expect(
        plugin.store.getState().recordsByPath['DirA/records/chain-c.md']?.fields.f_title?.value
      ).toBe('ChainStart')
      expect(plugin.store.getState().views?.defaultView).toBe('v_load')
    } finally {
      vault.onRead = null
      release.resolve()
      plugin.unload()
    }

    // Read-error fail-safe: if settings.json changes during loading and re-read fails, never publish stale requireSystemAuth: false
    const vault2 = createInMemoryVault(vault.getFiles())
    vault2.setExternalFile(
      'DirA/_config/settings.json',
      JSON.stringify({ version: 1, language: 'en', requireSystemAuth: false }, null, 2)
    )
    const app2 = createMockApp({ vault: vault2, secretStorage: storage })
    app2.initialData = {
      activeDirectory: 'DirA',
      knownVaultKeys: { DirA: initA.inspection.vaultKey.keyId }
    }
    const errEntered = createDeferred<void>()
    const errRelease = createDeferred<void>()
    let errPaused = false
    let failSettings = false
    vault2.onRead = (path, run) => {
      if (!errPaused && path === alpha.record.path) {
        errPaused = true
        errEntered.resolve()
        return errRelease.promise.then(() => run())
      }
      if (failSettings && path === 'DirA/_config/settings.json') {
        return Promise.reject(new Error('EIO-settings'))
      }
      return run()
    }
    const plugin2 = new CabinetPlugin(asObsidianApp(app2), TEST_MANIFEST)
    try {
      plugin2.onload()
      await errEntered.promise
      failSettings = true
      vault2.setExternalFile(
        'DirA/_config/settings.json',
        JSON.stringify({ version: 1, language: 'en', requireSystemAuth: true }, null, 2)
      )
      errRelease.resolve()
      await waitUntil(() => plugin2.store.getState().status === 'error')
      expect(plugin2.store.getState().settings).toBeNull()
      expect(plugin2.protection.getState().deviceAuthorized).toBe(false)
    } finally {
      vault2.onRead = null
      errRelease.resolve()
      plugin2.unload()
    }
  })

  it('rejects queued-before-start createRecord and sibling updateRecord/encryptPendingField after policy tightening', async () => {
    const vault = createInMemoryVault()
    const storage = createStubSecretStorage()
    const app = createMockApp({ vault, secretStorage: storage })
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const queue = createWriteQueue()
    const initA = await initializeDataDirectory(io, 'DirA', storage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    await saveDirectorySchema(io, 'DirA', SAMPLE_SCHEMA, initA.inspection.schemaRaw)
    const alpha = await createRecordInDirectory(io, queue, queue.getEpoch(), 'DirA', {
      schema: SAMPLE_SCHEMA,
      templateId: 't_api',
      values: { f_title: 'Alpha' }
    })
    app.initialData = {
      activeDirectory: 'DirA',
      knownVaultKeys: { DirA: initA.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitUntil(
        () =>
          plugin.store.getState().status === 'ready' &&
          plugin.store.getState().directoryPath === 'DirA' &&
          plugin.store.getState().deviceAuthorized
      )
      const actions = plugin.createWorkbenchActions()

      // Hold the queue with an earlier record write so the new createRecord is queued before start
      const entered = createDeferred<void>()
      const release = createDeferred<void>()
      const origList = vault.adapter.list.bind(vault.adapter)
      let paused = false
      const listSpy = vi.spyOn(vault.adapter, 'list').mockImplementation(async (dir) => {
        if (!paused && dir === 'DirA/records') {
          paused = true
          entered.resolve()
          await release.promise
        }
        return origList(dir)
      })
      let queuedResult: Awaited<ReturnType<typeof actions.createRecord>>
      try {
        const firstWrite = actions.createRecord({
          mode: 'create',
          templateId: 't_api',
          publicValues: { f_title: 'Blocker' },
          pendingEncryptFields: [],
          publicLocalFields: [],
          pendingEncryptLocalFields: []
        })
        await entered.promise
        const queuedCreate = actions.createRecord({
          mode: 'create',
          templateId: 't_api',
          publicValues: { f_title: 'QueuedPlain' },
          pendingEncryptFields: [],
          publicLocalFields: [],
          pendingEncryptLocalFields: []
        })
        const tightened: SchemaConfig = {
          ...SAMPLE_SCHEMA,
          templates: {
            t_api: {
              ...SAMPLE_SCHEMA.templates.t_api!,
              fields: [
                { id: 'f_title', required: true, protection: 'encrypted' },
                { id: 'f_secret', required: false, protection: 'encrypted' }
              ]
            }
          }
        }
        vault.setExternalFile('DirA/_config/schema.json', JSON.stringify(tightened, null, 2))
        await waitUntil(
          () =>
            plugin.store.getState().schema?.templates.t_api?.fields.find((f) => f.id === 'f_title')
              ?.protection === 'encrypted'
        )
        release.resolve()
        const firstRes = await firstWrite
        expect(firstRes.ok).toBe(false)
        queuedResult = await queuedCreate
      } finally {
        release.resolve()
        listSpy.mockRestore()
      }
      expect(queuedResult).toMatchObject({ ok: false, reason: 'conflict' })
      for (const file of (await io.list('DirA/records')).files) {
        expect(vault.getFileText(file)).not.toContain('QueuedPlain')
      }

      // Restore SAMPLE_SCHEMA (f_title public) and verify sibling updateRecord fails closed on external property rename
      vault.setExternalFile('DirA/_config/schema.json', JSON.stringify(SAMPLE_SCHEMA, null, 2))
      await waitUntil(
        () =>
          plugin.store.getState().schema?.templates.t_api?.fields.find((f) => f.id === 'f_title')
            ?.protection === 'public'
      )
      const propChangedSchema: SchemaConfig = {
        ...SAMPLE_SCHEMA,
        fields: {
          ...SAMPLE_SCHEMA.fields,
          f_title: { ...SAMPLE_SCHEMA.fields.f_title!, property: 'cb_title_renamed' }
        }
      }
      const snapAlpha = plugin.store.getState().snapshotsByPath[alpha.record.path]
      if (!snapAlpha) throw new Error('Expected alpha snapshot')
      const schemaReadEntered = createDeferred<void>()
      const schemaReadRelease = createDeferred<void>()
      let schemaReadPaused = false
      const prevSchemaRaw = vault.getFileText('DirA/_config/schema.json') ?? ''
      vault.onRead = (p, run) => {
        if (!schemaReadPaused && p === 'DirA/_config/schema.json') {
          schemaReadPaused = true
          schemaReadEntered.resolve()
          return schemaReadRelease.promise.then(() => run())
        }
        return run()
      }
      try {
        const updatePromise = actions.updateRecord(alpha.record.path, snapAlpha, {
          mode: 'edit',
          hasChanges: true,
          publicFieldOps: { f_title: { op: 'set', value: 'MutatedPlain' } },
          pendingEncryptFieldOps: [],
          publicLocalOps: [],
          pendingEncryptLocalOps: []
        })
        await schemaReadEntered.promise
        vault.setExternalFile(
          'DirA/_config/schema.json',
          JSON.stringify(propChangedSchema, null, 2)
        )
        schemaReadRelease.resolve()
        const updRes = await updatePromise
        expect(updRes).toMatchObject({ ok: false, reason: 'conflict' })
      } finally {
        vault.onRead = null
        schemaReadRelease.resolve()
      }
      expect(vault.getFileText(alpha.record.path)).not.toContain('MutatedPlain')

      // Sibling encryptPendingField fails closed if schema field kind changes externally before io.process
      const encTightened: SchemaConfig = {
        ...SAMPLE_SCHEMA,
        templates: {
          t_api: {
            ...SAMPLE_SCHEMA.templates.t_api!,
            fields: [
              { id: 'f_title', required: true, protection: 'encrypted' },
              { id: 'f_secret', required: false, protection: 'encrypted' }
            ]
          }
        }
      }
      vault.setExternalFile('DirA/_config/schema.json', JSON.stringify(encTightened, null, 2))
      await waitUntil(
        () =>
          plugin.store.getState().schema?.templates.t_api?.fields.find((f) => f.id === 'f_title')
            ?.protection === 'encrypted'
      )
      const encSnap = plugin.store.getState().snapshotsByPath[alpha.record.path]
      const encSchemaRaw = plugin.store.getState().schemaRaw
      if (!encSnap || !encSchemaRaw) throw new Error('Expected alpha snapshot and schemaRaw')
      const kindChangedSchema: SchemaConfig = {
        ...encTightened,
        fields: {
          ...encTightened.fields,
          f_title: { ...encTightened.fields.f_title!, kind: 'url' }
        }
      }
      const epEntered = createDeferred<void>()
      const epRelease = createDeferred<void>()
      let epPaused = false
      vault.onRead = (p, run) => {
        if (!epPaused && p === 'DirA/_config/schema.json') {
          epPaused = true
          epEntered.resolve()
          return epRelease.promise.then(() => run())
        }
        return run()
      }
      try {
        const epPromise = actions.encryptPendingField(
          {
            recordPath: alpha.record.path,
            fieldId: 'f_title',
            snapshot: encSnap,
            expectedDirectoryPath: 'DirA',
            expectedTemplateId: 't_api',
            expectedValue: 'Alpha',
            expectedSchemaRaw: encSchemaRaw
          },
          () => true
        )
        await epEntered.promise
        vault.setExternalFile(
          'DirA/_config/schema.json',
          JSON.stringify(kindChangedSchema, null, 2)
        )
        epRelease.resolve()
        const epRes = await epPromise
        expect(epRes).toMatchObject({ ok: false, reason: 'conflict' })
      } finally {
        vault.onRead = null
        epRelease.resolve()
      }
      expect(vault.getFileText(alpha.record.path)).toContain('Alpha')
      vault.setExternalFile('DirA/_config/schema.json', prevSchemaRaw)
    } finally {
      vault.onRead = null
      plugin.unload()
    }
  })

  it('reconciles delete and schema edit with full-scan parity, discards old pending events on switch, and performs 0 extra reads when unchanged', async () => {
    const vault = createInMemoryVault()
    const storage = createStubSecretStorage()
    const app = createMockApp({ vault, secretStorage: storage })
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const queue = createWriteQueue()
    const initA = await initializeDataDirectory(io, 'DirA', storage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const initB = await initializeDataDirectory(io, 'DirB', storage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    await saveDirectorySchema(io, 'DirA', SAMPLE_SCHEMA, initA.inspection.schemaRaw)
    await saveDirectorySchema(io, 'DirB', SAMPLE_SCHEMA, initB.inspection.schemaRaw)
    const keep = await createRecordInDirectory(io, queue, queue.getEpoch(), 'DirA', {
      schema: SAMPLE_SCHEMA,
      templateId: 't_api',
      values: { f_title: 'KeepMe' }
    })
    const removeMe = await createRecordInDirectory(io, queue, queue.getEpoch(), 'DirA', {
      schema: SAMPLE_SCHEMA,
      templateId: 't_api',
      values: { f_title: 'DeleteDuringLoad' }
    })
    app.initialData = {
      activeDirectory: 'DirA',
      knownVaultKeys: {
        DirA: initA.inspection.vaultKey.keyId,
        DirB: initB.inspection.vaultKey.keyId
      }
    }

    // 1. Delete + duplicate-id + schema edit during loading matches full loadDirectoryRecords scan
    const keepRaw = vault.getFileText(keep.record.path) ?? ''
    const dupPath = 'DirA/records/dup-during-load.md'
    const schemaWithExtraField: SchemaConfig = {
      ...SAMPLE_SCHEMA,
      fields: {
        ...SAMPLE_SCHEMA.fields,
        f_note: { name: 'Note', property: 'cb_note', kind: 'text' }
      },
      templates: {
        t_api: {
          ...SAMPLE_SCHEMA.templates.t_api!,
          fields: [
            ...SAMPLE_SCHEMA.templates.t_api!.fields,
            { id: 'f_note', required: false, protection: 'public' }
          ]
        }
      }
    }
    const entered = createDeferred<void>()
    const release = createDeferred<void>()
    let paused = false
    vault.onRead = (p, run) => {
      if (!paused && p === keep.record.path) {
        paused = true
        entered.resolve()
        return release.promise.then(() => keepRaw)
      }
      return run()
    }
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await entered.promise
      await vault.adapter.remove(removeMe.record.path)
      vault.setExternalFile(dupPath, keepRaw.replace('KeepMe', 'DupDuringLoad'))
      vault.setExternalFile(
        'DirA/_config/schema.json',
        JSON.stringify(schemaWithExtraField, null, 2)
      )
      vault.onRead = null
      release.resolve()

      await waitUntil(() => plugin.store.getState().status === 'ready')
      const fullScan = await loadDirectoryRecords(
        io,
        'DirA',
        schemaWithExtraField,
        initA.inspection.vaultKey.keyId
      )
      const state = plugin.store.getState()
      expect(
        Object.keys(state.recordsByPath).toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      ).toEqual(
        Object.keys(fullScan.recordsByPath).toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      )
      expect(state.recordsByPath[removeMe.record.path]).toBeUndefined()
      expect(state.schema?.fields.f_note?.property).toBe('cb_note')
      expect(
        state.recordsByPath[keep.record.path]?.issues.some((i) => i.kind === 'duplicate-record-id')
      ).toBe(true)
      expect(
        state.recordsByPath[dupPath]?.issues.some((i) => i.kind === 'duplicate-record-id')
      ).toBe(true)
    } finally {
      vault.onRead = null
      release.resolve()
      plugin.unload()
    }

    // 2. Unchanged mount performs 0 extra reads/stats/lists
    const readPaths: string[] = []
    const listPaths: string[] = []
    let statCount = 0
    const origRead = vault.adapter.read.bind(vault.adapter)
    const origStat = vault.adapter.stat.bind(vault.adapter)
    const origList = vault.adapter.list.bind(vault.adapter)
    const readSpy = vi.spyOn(vault.adapter, 'read').mockImplementation(async (p) => {
      readPaths.push(p)
      return origRead(p)
    })
    const statSpy = vi.spyOn(vault.adapter, 'stat').mockImplementation(async (p) => {
      statCount += 1
      return origStat(p)
    })
    const listSpy = vi.spyOn(vault.adapter, 'list').mockImplementation(async (p) => {
      listPaths.push(p)
      return origList(p)
    })
    const pluginClean = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      pluginClean.onload()
      await waitUntil(() => pluginClean.store.getState().status === 'ready')
      expect(readPaths.filter((p) => p === 'DirA/_config/vault-key.md')).toHaveLength(1)
      expect(readPaths.filter((p) => p === keep.record.path)).toHaveLength(1)
      expect(readPaths.filter((p) => p === dupPath)).toHaveLength(1)
      expect(readPaths.filter((p) => p === 'DirA/_config/settings.json')).toHaveLength(1)
      expect(readPaths.filter((p) => p === 'DirA/_config/schema.json')).toHaveLength(1)
      expect(readPaths.filter((p) => p === 'DirA/_config/views.json')).toHaveLength(1)
      expect(readPaths).toHaveLength(6)
      expect(statCount).toBe(3) // vault-key.md + 2 records
      expect(listPaths.toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual([
        'DirA',
        'DirA/_config/icons',
        'DirA/records'
      ])
    } finally {
      readSpy.mockRestore()
      statSpy.mockRestore()
      listSpy.mockRestore()
      pluginClean.unload()
    }

    // 3. Directory switch during loading discards old directory's pending events
    const switchEntered = createDeferred<void>()
    const switchRelease = createDeferred<void>()
    let switchPaused = false
    vault.onRead = (p, run) => {
      if (!switchPaused && p === keep.record.path) {
        switchPaused = true
        switchEntered.resolve()
        return switchRelease.promise.then(() => run())
      }
      return run()
    }
    const appSwitch = createMockApp({ vault, secretStorage: storage })
    appSwitch.initialData = app.initialData
    const pluginSwitch = new CabinetPlugin(asObsidianApp(appSwitch), TEST_MANIFEST)
    try {
      pluginSwitch.onload()
      await switchEntered.promise
      // Fire dirty event for DirA while DirA is loading, then switch to DirB before releasing
      vault.setExternalFile(keep.record.path, keepRaw.replace('KeepMe', 'StaleDirAEvent'))
      const settingsTab = appSwitch.settingTabs[0]
      if (!settingsTab) throw new Error('Expected settings tab')
      settingsTab.display()
      await waitUntil(() => settingsTab.containerEl.querySelector('input') !== null)
      const input = settingsTab.containerEl.querySelector('input')
      if (!(input instanceof HTMLInputElement)) throw new Error('Expected directory input')
      setReactInputValue(input, 'DirB')
      const confirmBtn = Array.from(settingsTab.containerEl.querySelectorAll('button')).find(
        (btn) => btn.textContent?.includes('Use this directory')
      )
      if (!confirmBtn) throw new Error('Expected confirm button')
      confirmBtn.click()
      await waitUntil(
        () =>
          pluginSwitch.store.getState().status === 'ready' &&
          pluginSwitch.store.getState().directoryPath === 'DirB'
      )
      settingsTab.hide()
      vault.onRead = null
      switchRelease.resolve()
      await Promise.resolve()
      expect(pluginSwitch.store.getState().directoryPath).toBe('DirB')
      expect(pluginSwitch.store.getState().recordsByPath[keep.record.path]).toBeUndefined()
    } finally {
      vault.onRead = null
      switchRelease.resolve()
      pluginSwitch.unload()
    }
  })
})

describe('Reference checks before updating or deleting records and fields', () => {
  it('rejects local-only, public, encrypted, and delete writes when record template is missing from schema', async () => {
    const vault = createInMemoryVault()
    const storage = createStubSecretStorage()
    const app = createMockApp({ vault, secretStorage: storage })
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const queue = createWriteQueue()
    const initA = await initializeDataDirectory(io, 'DirA', storage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    await saveDirectorySchema(io, 'DirA', SAMPLE_SCHEMA, initA.inspection.schemaRaw)
    const alpha = await createRecordInDirectory(io, queue, queue.getEpoch(), 'DirA', {
      schema: SAMPLE_SCHEMA,
      templateId: 't_api',
      values: { f_title: 'Alpha' },
      localFields: [{ id: 'x_orig', name: 'Origin', kind: 'text', value: 'orig' }]
    })
    app.initialData = {
      activeDirectory: 'DirA',
      knownVaultKeys: { DirA: initA.inspection.vaultKey.keyId }
    }
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitUntil(
        () =>
          plugin.store.getState().status === 'ready' &&
          plugin.store.getState().recordsByPath[alpha.record.path] !== undefined
      )
      const originalRaw = vault.getFileText(alpha.record.path) ?? ''
      const actions = plugin.createWorkbenchActions()

      // Remove template t_api externally
      const noTemplates: SchemaConfig = { ...SAMPLE_SCHEMA, templates: {} }
      vault.setExternalFile('DirA/_config/schema.json', JSON.stringify(noTemplates, null, 2))
      await waitUntil(
        () =>
          plugin.store
            .getState()
            .recordsByPath[alpha.record.path]?.issues.some((i) => i.kind === 'missing-template') ===
          true
      )

      const writesBefore = vault.writes.length
      // local-only upsert on missing-template record
      const localUpsert = await actions.updateRecord(alpha.record.path, alpha.snapshot, {
        mode: 'edit',
        hasChanges: true,
        publicFieldOps: {},
        pendingEncryptFieldOps: [],
        publicLocalOps: [
          {
            op: 'upsert',
            entry: { id: 'x9', name: 'Extra', kind: 'text', value: 'changedValue' }
          }
        ],
        pendingEncryptLocalOps: []
      })
      expect(localUpsert.ok).toBe(false)
      expect(vault.getFileText(alpha.record.path)).toBe(originalRaw)
      expect(vault.writes).toHaveLength(writesBefore)

      // A missing template also blocks field removal, value changes and deletion.
      const localRemove = await actions.updateRecord(alpha.record.path, alpha.snapshot, {
        mode: 'edit',
        hasChanges: true,
        publicFieldOps: {},
        pendingEncryptFieldOps: [],
        publicLocalOps: [{ op: 'remove', id: 'x_orig' }],
        pendingEncryptLocalOps: []
      })
      expect(localRemove.ok).toBe(false)

      const pubEdit = await actions.updateRecord(alpha.record.path, alpha.snapshot, {
        mode: 'edit',
        hasChanges: true,
        publicFieldOps: { f_title: { op: 'set', value: 'Blocked' } },
        pendingEncryptFieldOps: [],
        publicLocalOps: [],
        pendingEncryptLocalOps: []
      })
      expect(pubEdit.ok).toBe(false)

      const encEdit = await actions.updateRecord(alpha.record.path, alpha.snapshot, {
        mode: 'edit',
        hasChanges: true,
        publicFieldOps: {},
        pendingEncryptFieldOps: [{ fieldId: 'f_secret', kind: 'text', value: 'blocked-sec' }],
        publicLocalOps: [],
        pendingEncryptLocalOps: []
      })
      expect(encEdit.ok).toBe(false)

      const delRes = await actions.deleteRecord(alpha.record.path, alpha.snapshot, 'DirA')
      expect(delRes.ok).toBe(false)
      expect(vault.getFileText(alpha.record.path)).toBe(originalRaw)
      expect(vault.writes).toHaveLength(writesBefore)

      // Recovery: restore template -> update succeeds with reloaded snapshot
      vault.setExternalFile('DirA/_config/schema.json', JSON.stringify(SAMPLE_SCHEMA, null, 2))
      await waitUntil(
        () =>
          !plugin.store
            .getState()
            .recordsByPath[alpha.record.path]?.issues.some((i) => i.kind === 'missing-template')
      )
      const freshSnap = plugin.store.getState().snapshotsByPath[alpha.record.path]
      if (!freshSnap) throw new Error('Expected fresh snapshot')
      const recovered = await actions.updateRecord(alpha.record.path, freshSnap, {
        mode: 'edit',
        hasChanges: true,
        publicFieldOps: {},
        pendingEncryptFieldOps: [],
        publicLocalOps: [
          { op: 'upsert', entry: { id: 'x9', name: 'Extra', kind: 'text', value: 'recovered' } }
        ],
        pendingEncryptLocalOps: []
      })
      expect(recovered.ok).toBe(true)
      expect(vault.getFileText(alpha.record.path)).toContain('recovered')
    } finally {
      plugin.unload()
    }
  })

  it('blocks permanent shared-field deletion for quoted boolean "false", valid false/0, type conflicts, corrupt record-data, and unreadable files', async () => {
    const vault = createInMemoryVault()
    const storage = createStubSecretStorage()
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const queue = createWriteQueue()
    const initA = await initializeDataDirectory(io, 'DirA', storage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const schemaWithBool: SchemaConfig = {
      ...SAMPLE_SCHEMA,
      fields: {
        ...SAMPLE_SCHEMA.fields,
        f_bool: { name: 'Flag', kind: 'boolean', property: 'flag' }
      }
    }
    const schemaRaw = await saveDirectorySchema(
      io,
      'DirA',
      schemaWithBool,
      initA.inspection.schemaRaw
    )
    const rec = await createRecordInDirectory(io, queue, queue.getEpoch(), 'DirA', {
      schema: schemaWithBool,
      templateId: 't_api',
      values: { f_title: 'HistoricalBool' }
    })
    // Inject quoted string flag: "false" into valid record YAML
    const withQuotedBool = (vault.getFileText(rec.record.path) ?? '').replace(
      '\n---\n',
      '\nflag: "false"\n---\n'
    )
    expect(withQuotedBool).toContain('flag: "false"')
    vault.setExternalFile(rec.record.path, withQuotedBool)

    await expect(
      deleteSharedFieldInDirectory(
        io,
        queue,
        queue.getEpoch(),
        'DirA',
        'f_bool',
        schemaRaw,
        initA.inspection.vaultKey.keyId
      )
    ).rejects.toThrow(DirectoryReferenceInUseError)
    expect(vault.getFileText('DirA/_config/schema.json')).toBe(schemaRaw)
    expect(vault.getFileText('DirA/_config/schema.json')).toContain('"f_bool"')

    // Removing raw property allows clean deletion
    vault.setExternalFile(rec.record.path, withQuotedBool.replace('\nflag: "false"', ''))
    const deleted = await deleteSharedFieldInDirectory(
      io,
      queue,
      queue.getEpoch(),
      'DirA',
      'f_bool',
      schemaRaw,
      initA.inspection.vaultKey.keyId
    )
    expect(deleted.schema.fields.f_bool).toBeUndefined()

    // Unreadable record blocks deletion and pinpoints unreadable path
    const schemaRaw2 = await saveDirectorySchema(io, 'DirA', schemaWithBool, deleted.schemaRaw)
    const unreadablePath = 'DirA/records/broken-io.md'
    vault.setExternalFile(unreadablePath, '---\nrecord_type: record\n---\n')
    vault.onRead = (p, run) => {
      if (p === unreadablePath) {
        return Promise.reject(new Error('EIO-read'))
      }
      return run()
    }
    try {
      await expect(
        deleteSharedFieldInDirectory(
          io,
          queue,
          queue.getEpoch(),
          'DirA',
          'f_bool',
          schemaRaw2,
          initA.inspection.vaultKey.keyId
        )
      ).rejects.toMatchObject({
        name: 'DirectoryReferenceInUseError',
        scanComplete: false,
        unverifiablePaths: [unreadablePath]
      })
    } finally {
      vault.onRead = null
    }
  })
})

describe('Concurrent configuration edits and unknown properties', () => {
  it('saveDirectorySchemaWithMerge preserves concurrent protection and patchDirectoryViewLayout preserves concurrent views', async () => {
    const vault = createInMemoryVault()
    const storage = createStubSecretStorage()
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const initA = await initializeDataDirectory(io, 'DirA', storage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const baseRaw = await saveDirectorySchema(io, 'DirA', SAMPLE_SCHEMA, initA.inspection.schemaRaw)
    const tightened: SchemaConfig = {
      ...SAMPLE_SCHEMA,
      templates: {
        t_api: {
          ...SAMPLE_SCHEMA.templates.t_api!,
          fields: [
            { id: 'f_title', required: true, protection: 'encrypted' },
            { id: 'f_secret', required: false, protection: 'encrypted' }
          ]
        }
      }
    }
    vault.setExternalFile('DirA/_config/schema.json', JSON.stringify(tightened, null, 2))
    const draftRename: SchemaConfig = {
      ...SAMPLE_SCHEMA,
      templates: {
        t_api: {
          ...SAMPLE_SCHEMA.templates.t_api!,
          name: 'JustName'
        }
      }
    }
    const merged = await saveDirectorySchemaWithMerge(io, 'DirA', draftRename, {
      baseSchema: SAMPLE_SCHEMA,
      baseSchemaRaw: baseRaw,
      templateEditId: 't_api'
    })
    expect(merged.schema.templates.t_api?.name).toBe('JustName')
    expect(merged.schema.templates.t_api?.fields[0]?.protection).toBe('encrypted')

    // concurrent new view preserved when resizing column; same-column conflict rejected
    const twoViews = {
      version: 1,
      defaultView: 'v_one',
      views: [
        {
          id: 'v_one',
          name: 'One',
          templates: ['t_api'],
          tables: { t_api: { columns: ['f_title'], widths: { f_title: 160 } } }
        },
        {
          id: 'v_late',
          name: 'Late',
          templates: ['t_api'],
          tables: {}
        }
      ]
    }
    vault.setExternalFile('DirA/_config/views.json', JSON.stringify(twoViews, null, 2))
    const patched = await patchDirectoryViewLayout(
      io,
      'DirA',
      'v_one',
      { kind: 'split', templateId: 't_api' },
      { kind: 'set-column-width', columnId: 'f_title', expectedWidth: 160, nextWidth: 260 }
    )
    expect(patched.views.views.map((v) => v.id)).toEqual(['v_one', 'v_late'])
    expect(patched.views.views[0]?.tables.t_api?.widths?.f_title).toBe(260)

    await expect(
      patchDirectoryViewLayout(
        io,
        'DirA',
        'v_one',
        { kind: 'split', templateId: 't_api' },
        { kind: 'set-column-width', columnId: 'f_title', expectedWidth: 160, nextWidth: 300 }
      )
    ).rejects.toThrow(DirectoryViewsConflictError)

    await expect(
      patchDirectoryViewLayout(
        io,
        'DirA',
        'v_deleted',
        { kind: 'split', templateId: 't_api' },
        { kind: 'set-column-width', columnId: 'f_title', expectedWidth: undefined, nextWidth: 200 }
      )
    ).rejects.toThrow(DirectoryViewsConflictError)
  })

  it('preserves top-level big integers and nested unknown JSON extensions across config saves without resurrecting deleted entries', async () => {
    const vault = createInMemoryVault()
    const storage = createStubSecretStorage()
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const initA = await initializeDataDirectory(io, 'DirA', storage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })

    // Construct raw schema.json with big-int 9007199254740993 (never passed through Number) and nested extras
    const schemaWithExtras = {
      ...SAMPLE_SCHEMA,
      fields: {
        ...SAMPLE_SCHEMA.fields,
        f_title: { ...SAMPLE_SCHEMA.fields.f_title!, extra: { a: 1 } }
      },
      templates: {
        t_api: {
          ...SAMPLE_SCHEMA.templates.t_api!,
          fields: [
            SAMPLE_SCHEMA.templates.t_api!.fields[0]!,
            { ...SAMPLE_SCHEMA.templates.t_api!.fields[1]!, extra: true }
          ]
        }
      }
    }
    const rawSchema = JSON.stringify(schemaWithExtras, null, 2).replace(
      '{',
      '{\n  "future": 9007199254740993,'
    )
    vault.setExternalFile('DirA/_config/schema.json', rawSchema)

    // Rename only the template name
    const renamed: SchemaConfig = {
      ...SAMPLE_SCHEMA,
      templates: {
        t_api: {
          ...SAMPLE_SCHEMA.templates.t_api!,
          name: 'Renamed API'
        }
      }
    }
    const savedSchemaRaw = await saveDirectorySchema(io, 'DirA', renamed, rawSchema)
    expect(savedSchemaRaw).toContain('"future": 9007199254740993')
    expect(savedSchemaRaw).not.toContain('9007199254740992')
    expect(vault.getFileText('DirA/_config/schema.json')).toBe(savedSchemaRaw)
    expect(savedSchemaRaw).toContain('"extra": {\n        "a": 1\n      }')
    expect(savedSchemaRaw).toContain('"extra": true')
    expect(savedSchemaRaw).toContain('"Renamed API"')

    // settings.json big-int & unknown keys preserved
    const rawSettings = initA.inspection.settingsRaw.replace(
      '{',
      '{\n  "futureSetting": 9007199254740993,\n  "customObj": { "keep": true },'
    )
    vault.setExternalFile('DirA/_config/settings.json', rawSettings)
    const savedSettingsRaw = await saveDirectorySettings(
      io,
      'DirA',
      { version: 1, language: 'zh-CN', requireSystemAuth: false },
      rawSettings
    )
    expect(savedSettingsRaw).toContain('"futureSetting": 9007199254740993')
    expect(savedSettingsRaw).toContain('"keep": true')

    // views.json nested unknown keys preserved while deleted view/table are genuinely removed
    const rawViews = `{
  "version": 1,
  "defaultView": "v_keep",
  "viewsMeta": 9007199254740993,
  "views": [
    {
      "id": "v_keep",
      "name": "Keep",
      "viewExtra": 9007199254740993,
      "templates": ["t_api"],
      "tables": {
        "t_api": {
          "columns": ["f_title"],
          "tableExtra": "stay",
          "widths": { "f_title": 160 },
          "sort": [{ "field": "f_title", "direction": "asc", "sortExtra": true }]
        },
        "t_drop": { "columns": ["f_title"] }
      },
      "merged": { "columns": ["f_title"], "mergedExtra": true }
    },
    {
      "id": "v_drop",
      "name": "Drop",
      "templates": ["t_api"],
      "tables": {}
    }
  ]
}
`
    vault.setExternalFile('DirA/_config/views.json', rawViews)
    const patchedViews = await patchDirectoryViewLayout(
      io,
      'DirA',
      'v_keep',
      { kind: 'split', templateId: 't_api' },
      { kind: 'set-column-width', columnId: 'f_title', expectedWidth: 160, nextWidth: 240 }
    )
    expect(patchedViews.viewsRaw).toContain('"viewsMeta": 9007199254740993')
    expect(patchedViews.viewsRaw).toContain('"viewExtra": 9007199254740993')
    expect(patchedViews.viewsRaw).toContain('"tableExtra": "stay"')
    expect(patchedViews.viewsRaw).toContain('"sortExtra": true')
    expect(patchedViews.viewsRaw).toContain('"mergedExtra": true')
    expect(patchedViews.viewsRaw).toContain('"f_title": 240')

    const nextViews = {
      version: 1,
      defaultView: 'v_keep',
      views: [
        {
          id: 'v_keep',
          name: 'Keep',
          templates: ['t_api'],
          tables: {
            t_api: {
              columns: ['f_title'],
              widths: { f_title: 240 },
              sort: [{ field: 'f_title', direction: 'asc' as const }]
            }
          },
          merged: { columns: ['f_title'] }
        }
      ]
    }
    const savedViewsRaw = await saveDirectoryViews(io, 'DirA', nextViews, patchedViews.viewsRaw)
    expect(savedViewsRaw).toContain('"viewsMeta": 9007199254740993')
    expect(savedViewsRaw).toContain('"viewExtra": 9007199254740993')
    expect(savedViewsRaw).toContain('"tableExtra": "stay"')
    expect(savedViewsRaw).not.toContain('"v_drop"')
    expect(savedViewsRaw).not.toContain('"t_drop"')
  })
})

async function setupDirectoryRace() {
  const vault = createInMemoryVault()
  const storage = createStubSecretStorage()
  const app = createMockApp({ vault, secretStorage: storage })
  const io = createObsidianVaultIO(asObsidianVault(vault))
  const queue = createWriteQueue()
  const keys: Record<string, string> = {}
  await Promise.all(
    ['DirA', 'DirB'].map(async (dir) => {
      const init = await initializeDataDirectory(io, dir, storage, {
        language: 'en',
        kdfIterations: TEST_KDF_ITERATIONS
      })
      keys[dir] = init.inspection.vaultKey.keyId
      await saveDirectorySchema(io, dir, SAMPLE_SCHEMA, init.inspection.schemaRaw)
    })
  )
  await Promise.all(
    ['Alpha', 'Beta'].map((title) =>
      createRecordInDirectory(io, queue, queue.getEpoch(), 'DirA', {
        schema: SAMPLE_SCHEMA,
        templateId: 't_api',
        values: { f_title: title }
      })
    )
  )
  app.initialData = { activeDirectory: 'DirA', knownVaultKeys: keys }
  const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
  plugin.onload()
  await waitUntil(() => plugin.store.getState().deviceAuthorized)
  const state = plugin.store.getState
  const snapshot = (title: string) =>
    Object.values(state().snapshotsByPath).find((s) => s.rawContent.includes(title))!
  const alpha = snapshot('Alpha')
  const beta = snapshot('Beta')
  const entered = createDeferred<void>()
  const release = createDeferred<void>()
  const pause = (path: string) => {
    vault.onProcess = async (p, run) => {
      if (p === path) {
        entered.resolve()
        await release.promise
      }
      return run()
    }
  }
  function cleanup() {
    release.resolve()
    vault.onRead = vault.onProcess = null
    vi.restoreAllMocks()
    plugin.unload()
  }
  return {
    vault,
    io,
    plugin,
    state,
    alpha,
    beta,
    keys,
    entered,
    release,
    pause,
    cleanup,
    actions: plugin.createWorkbenchActions(),
    controller: plugin['createSettingsController']()
  }
}
const settings = (requireSystemAuth: boolean) =>
  JSON.stringify({ version: 1, language: 'en', requireSystemAuth })

describe('Directory changes and concurrent writes', () => {
  const schemaPath = 'DirA/_config/schema.json'
  it('cancels a pending disable when the user locks before the settings write', async () => {
    const { plugin, controller, vault, state, entered, release, pause, cleanup } =
      await setupDirectoryRace()
    const path = 'DirA/_config/settings.json'
    try {
      vi.spyOn(plugin.systemAuth, 'getCapability').mockResolvedValue({
        supported: true,
        platform: 'darwin',
        reason: 'available'
      })
      vi.spyOn(plugin.systemAuth, 'authenticate').mockResolvedValue({ ok: true })
      expect((await controller.toggleRequireSystemAuth(true)).ok).toBe(true)
      const original = vault.getFileText(path)
      pause(path)
      const pending = controller.toggleRequireSystemAuth(false)
      await entered.promise
      plugin.lockViewingSession()
      release.resolve()
      expect((await pending).ok).toBe(false)
      expect(vault.getFileText(path)).toBe(original)
      expect(state().settings?.requireSystemAuth).toBe(true)
      expect(plugin.protection.getState().requireSystemAuth).toBe(true)
      await controller.confirmDirectory('DirB')
      expect(plugin.protection.getState().requireSystemAuth).toBe(false)
      await controller.confirmDirectory('DirA')
      expect(plugin.protection.getState().requireSystemAuth).toBe(true)
    } finally {
      cleanup()
    }
  })

  it('tracks settings and schema changes during target preflight before loading', async () => {
    const { plugin, controller, vault, state, entered, release, cleanup } =
      await setupDirectoryRace()
    try {
      const settingsRead = createDeferred<void>()
      vault.onRead = async (path, run) => {
        const content = await run()
        if (path === 'DirB/_config/settings.json') settingsRead.resolve()
        if (path === 'DirB/_config/views.json') {
          entered.resolve()
          await release.promise
        }
        return content
      }
      const pending = controller.confirmDirectory('DirB')
      await Promise.all([entered.promise, settingsRead.promise])
      expect(state().directoryPath).toBe('DirA')
      vault.setExternalFile('DirB/_config/settings.json', settings(true))
      vault.setExternalFile(
        'DirB/_config/schema.json',
        JSON.stringify({ ...SAMPLE_SCHEMA, templates: {} })
      )
      release.resolve()
      expect(await pending).toMatchObject({
        kind: 'cabinet-valid',
        settings: { requireSystemAuth: true },
        schema: { templates: {} }
      })
      expect(state().settings?.requireSystemAuth).toBe(true)
      expect(plugin.protection.getState().requireSystemAuth).toBe(true)
      expect(state().schema?.templates).toEqual({})
      const auth = vi
        .spyOn(plugin.systemAuth, 'authenticate')
        .mockResolvedValue({ ok: false, reason: 'cancelled' })
      expect((await controller.revealRecoveryCredential()).ok).toBe(false)
      expect(auth).toHaveBeenCalledOnce()
      await controller.confirmDirectory('DirA')
      expect(state().settings?.requireSystemAuth).toBe(false)
    } finally {
      cleanup()
    }
  })

  it.each([true, false])(
    'blocks access until settings are readable again, new policy = %s',
    async (enabled) => {
      const { plugin, controller, vault, state, alpha, cleanup } = await setupDirectoryRace()
      const path = 'DirA/_config/settings.json'
      try {
        const auth = vi
          .spyOn(plugin.systemAuth, 'authenticate')
          .mockResolvedValue({ ok: false, reason: 'cancelled' })

        vault.onRead = async (p, run) => {
          if (p === path) throw new Error('SettingsNotReadable')
          return run()
        }
        vault.setExternalFile(path, settings(enabled))
        await waitUntil(() => state().syncError !== null)
        expect((await controller.revealRecoveryCredential()).ok).toBe(false)
        vault.setExternalFile(alpha.path, alpha.rawContent.replace('Alpha', String(enabled)))
        await waitUntil(
          () => state().snapshotsByPath[alpha.path]?.rawContent.includes(String(enabled)) === true
        )
        expect(state().syncError).toContain('settings.json')
        expect((await controller.revealRecoveryCredential()).ok).toBe(false)
        vault.onRead = null
        await plugin.createWorkbenchActions().recheckDirectory?.()
        await waitUntil(
          () =>
            state().status === 'ready' &&
            state().syncError === null &&
            state().settings?.requireSystemAuth === enabled
        )
        expect((await controller.revealRecoveryCredential()).ok).toBe(!enabled)
        expect(auth).toHaveBeenCalledTimes(enabled ? 1 : 0)
      } finally {
        cleanup()
      }
    }
  )

  it('rejects an edit after policy tightens inside Vault.process', async () => {
    const { actions, vault, state, alpha, entered, release, pause, cleanup } =
      await setupDirectoryRace()
    try {
      pause(alpha.path)
      const pending = actions.updateRecord(alpha.path, alpha, {
        mode: 'edit',
        hasChanges: true,
        publicFieldOps: { f_title: { op: 'set', value: 'ChangedWhileWaiting' } },
        pendingEncryptFieldOps: [],
        publicLocalOps: [
          { op: 'upsert', entry: { id: 'x9', name: 'Memo', kind: 'text', value: 'Note' } }
        ],
        pendingEncryptLocalOps: []
      })
      await entered.promise
      const template = SAMPLE_SCHEMA.templates.t_api!
      vault.setExternalFile(
        schemaPath,
        JSON.stringify({
          ...SAMPLE_SCHEMA,
          templates: {
            t_api: {
              ...template,
              fields: template.fields.map((f) => Object.assign({}, f, { protection: 'encrypted' }))
            }
          }
        })
      )
      await waitUntil(() => state().schema?.templates.t_api?.fields[0]?.protection === 'encrypted')
      release.resolve()
      expect((await pending).ok).toBe(false)
      expect(vault.getFileText(alpha.path)).toBe(alpha.rawContent)
      expect(JSON.stringify(state().derivedByPath)).not.toContain('ChangedWhileWaiting')
    } finally {
      cleanup()
    }
  })

  it('cancels a prepared encrypted write on same-directory key mismatch during exists', async () => {
    const { actions, io, vault, state, beta, keys, entered, release, cleanup } =
      await setupDirectoryRace()
    try {
      const exists = vault.adapter.exists.bind(vault.adapter)
      vi.spyOn(vault.adapter, 'exists').mockImplementation(async (p) => {
        if (p.startsWith('DirA/records/') && p.endsWith('.md')) {
          entered.resolve()
          await release.promise
        }
        return exists(p)
      })
      const pending = actions.createRecord({
        mode: 'create',
        templateId: 't_api',
        publicValues: { f_title: 'AfterLock' },
        pendingEncryptFields: [{ fieldId: 'f_secret', kind: 'text', value: 'demo' }],
        publicLocalFields: [],
        pendingEncryptLocalFields: [{ id: 'x9', kind: 'password', name: 'Test', value: 'example' }]
      })
      await entered.promise
      const mismatch = beta.rawContent.replace(
        '---\n',
        '---\nrecord_enc_f_secret: "cb1:' + keys.DirB + ':AAAA:BBBB"\n'
      )
      vault.setExternalFile(beta.path, mismatch)
      await waitUntil(() => state().keyMismatchPaths.length > 0 && !state().deviceAuthorized)
      release.resolve()
      expect((await pending).ok).toBe(false)
      expect((await io.list('DirA/records')).files).toHaveLength(2)
      expect(vault.getFileText(beta.path)).toBe(mismatch)
    } finally {
      cleanup()
    }
  })

  it('refuses deletion when the template disappears during read', async () => {
    const { actions, vault, state, alpha, entered, release, cleanup } = await setupDirectoryRace()
    try {
      vault.onRead = async (p, run) => {
        if (p === alpha.path) {
          entered.resolve()
          await release.promise
        }
        return run()
      }
      const pending = actions.deleteRecord(alpha.path, alpha, 'DirA')
      await entered.promise
      vault.setExternalFile(schemaPath, JSON.stringify({ ...SAMPLE_SCHEMA, templates: {} }))
      await waitUntil(
        () =>
          state().recordsByPath[alpha.path]?.issues.some((i) => i.kind === 'missing-template') ===
          true
      )
      release.resolve()
      expect((await pending).ok).toBe(false)
      expect(vault.getFileText(alpha.path)).toBe(alpha.rawContent)
      expect(vault.writes).not.toContain('adapter.remove(' + alpha.path + ')')
      vault.setExternalFile(schemaPath, JSON.stringify(SAMPLE_SCHEMA))
      await waitUntil(() => !!state().schema?.templates.t_api)
      expect(
        (await actions.deleteRecord(alpha.path, state().snapshotsByPath[alpha.path]!, 'DirA')).ok
      ).toBe(true)
    } finally {
      cleanup()
    }
  })

  it.each(['rename', 'identity', 'content', 'switch'])(
    'blocks removal on %s after reading the old snapshot',
    async (change) => {
      const { controller, actions, vault, alpha, entered, release, cleanup } =
        await setupDirectoryRace()
      try {
        vault.onRead = async (p, run) => {
          const value = await run()
          if (p === alpha.path) {
            entered.resolve()
            await release.promise
          }
          return value
        }
        const pending = actions.deleteRecord(alpha.path, alpha, 'DirA')
        await entered.promise
        const target = change === 'rename' ? 'DirA/records/moved.md' : alpha.path
        let expected = alpha.rawContent
        if (change === 'rename') await vault.adapter.rename(alpha.path, target)
        else if (change === 'switch') await controller.confirmDirectory('DirB')
        else {
          expected =
            change === 'content'
              ? expected + '\nnew text\n'
              : expected.replace(alpha.recordId, 'a'.repeat(32))
          vault.setExternalFile(target, expected)
        }
        release.resolve()
        expect((await pending).ok).toBe(false)
        expect(vault.writes).not.toContain('adapter.remove(' + alpha.path + ')')
        expect(vault.getFileText(target)).toBe(expected)
      } finally {
        cleanup()
      }
    }
  )

  it.each(['field', 'template'])(
    'invalidates %s deletion on record events after scanning',
    async (kind) => {
      const { actions, vault, state, alpha, entered, release, pause, cleanup } =
        await setupDirectoryRace()
      try {
        const raw = JSON.stringify({
          ...SAMPLE_SCHEMA,
          fields: {
            ...SAMPLE_SCHEMA.fields,
            f_bool: { name: 'Flag', property: 'flag', kind: 'boolean' }
          },
          templates: {
            ...SAMPLE_SCHEMA.templates,
            t_free: { name: 'Free', enabled: true, fields: [] }
          }
        })
        vault.setExternalFile(schemaPath, raw)
        await waitUntil(() => state().schemaRaw === raw)
        pause(schemaPath)
        const pending =
          kind === 'field'
            ? actions.deleteSharedField!('f_bool')
            : actions.deleteTemplate!('t_free')
        await entered.promise
        const changed =
          kind === 'field'
            ? alpha.rawContent.replace('---\n', '---\nflag: "false"\n')
            : alpha.rawContent.replace('t_api', 't_free')
        vault.setExternalFile(alpha.path, changed)
        if (kind === 'field')
          await waitUntil(() => state().recordsByPath[alpha.path]?.fields.f_bool?.value === 'false')
        release.resolve()
        expect((await pending).ok).toBe(false)
        expect(vault.getFileText(schemaPath)).toBe(raw)
        expect(vault.getFileText(alpha.path)).toBe(changed)
      } finally {
        cleanup()
      }
    }
  )

  it('preserves draft insertion positions when merging an external description', async () => {
    const { actions, vault, state, cleanup } = await setupDirectoryRace()
    try {
      const baseSchemaRaw = state().schemaRaw!
      const t = SAMPLE_SCHEMA.templates.t_api!
      vault.setExternalFile(
        schemaPath,
        JSON.stringify({
          ...SAMPLE_SCHEMA,
          templates: { t_api: { ...t, description: 'External change' } }
        })
      )
      await waitUntil(() => state().schemaRaw !== baseSchemaRaw)
      const draft: SchemaConfig = {
        ...SAMPLE_SCHEMA,
        fields: {
          ...SAMPLE_SCHEMA.fields,
          f_new: { name: 'New', kind: 'text', property: 'middle_value' }
        },
        templates: { t_api: { ...t, fields: [t.fields[0]!, { id: 'f_new' }, t.fields[1]!] } }
      }
      const result = await actions.saveSchema(draft, {
        baseSchemaRaw,
        baseSchema: SAMPLE_SCHEMA,
        templateEditId: 't_api'
      })
      expect(result.ok).toBe(true)
      const template = state().schema?.templates.t_api
      expect(template?.description).toBe('External change')
      expect(template?.fields.map((f) => f.id)).toEqual(['f_title', 'f_new', 'f_secret'])
      expect(state().schemaRaw).toBe(vault.getFileText(schemaPath))
    } finally {
      cleanup()
    }
  })
})

it.each(['edit', 'manual'])(
  'invalidates prepared %s encryption even if authorization is restored before commit',
  async (operation) => {
    const { plugin, actions, vault, state, alpha, beta, keys, entered, release, pause, cleanup } =
      await setupDirectoryRace()
    try {
      const plain = alpha.rawContent.replace('---\n', '---\napi_secret: example\n')
      vault.setExternalFile(alpha.path, plain)
      await waitUntil(() => state().snapshotsByPath[alpha.path]?.rawContent === plain)
      const snapshot = state().snapshotsByPath[alpha.path]!
      pause(alpha.path)
      const pending =
        operation === 'manual'
          ? actions.encryptPendingField(
              {
                recordPath: alpha.path,
                fieldId: 'f_secret',
                snapshot,
                expectedDirectoryPath: 'DirA',
                expectedTemplateId: 't_api',
                expectedValue: 'example',
                expectedSchemaRaw: state().schemaRaw!
              },
              () => true
            )
          : actions.updateRecord(alpha.path, snapshot, {
              mode: 'edit',
              hasChanges: true,
              publicFieldOps: {},
              publicLocalOps: [],
              pendingEncryptFieldOps: [{ fieldId: 'f_secret', kind: 'text', value: 'demo' }],
              pendingEncryptLocalOps: [
                { id: 'x9', name: 'Local', kind: 'password', value: 'example' }
              ]
            })
      await entered.promise
      vault.setExternalFile(
        beta.path,
        beta.rawContent.replace(
          '---\n',
          '---\nrecord_enc_f_secret: "cb1:' + keys.DirB + ':AAAA:BBBB"\n'
        )
      )
      await waitUntil(() => !state().deviceAuthorized)
      vault.setExternalFile(beta.path, beta.rawContent)
      await waitUntil(() => state().keyMismatchPaths.length === 0)
      const prot = plugin.protection.getState()
      await plugin.protection.configureDirectory({
        directoryPath: 'DirA',
        vaultKey: prot.vaultKey!,
        requireSystemAuth: false,
        deviceAuth: plugin['resolveDeviceAuthStorage']()
      })
      expect(state().deviceAuthorized).toBe(true)
      release.resolve()
      expect((await pending).ok).toBe(false)
      expect(vault.getFileText(alpha.path) === plain).toBe(true)
      const fresh = await actions.encryptPendingField(
        {
          recordPath: alpha.path,
          fieldId: 'f_secret',
          snapshot,
          expectedDirectoryPath: 'DirA',
          expectedTemplateId: 't_api',
          expectedValue: 'example',
          expectedSchemaRaw: state().schemaRaw!
        },
        () => true
      )
      expect(fresh.ok).toBe(true)
      expect(
        state().recordsByPath[alpha.path]?.fields.f_secret?.encrypted?.startsWith(
          'cb1:' + keys.DirA + ':'
        )
      ).toBe(true)
    } finally {
      cleanup()
    }
  }
)

it.each(['rename', 'create'])(
  'blocks deletion on %s before record parsing and permits a fresh scan after removal',
  async (change) => {
    const { actions, vault, state, alpha, entered, release, pause, cleanup } =
      await setupDirectoryRace()
    const schemaPath = 'DirA/_config/schema.json'
    const newPath = 'DirA/records/new.md'
    const readGate = createDeferred<void>()
    try {
      const schemaRaw = JSON.stringify({
        ...SAMPLE_SCHEMA,
        fields: {
          ...SAMPLE_SCHEMA.fields,
          extra: { name: 'Extra', kind: 'number', property: 'extra' }
        }
      })
      vault.setExternalFile(schemaPath, schemaRaw)
      await waitUntil(() => state().schemaRaw === schemaRaw)
      vault.setExternalFile(
        'DirA/extra.md',
        alpha.rawContent.replace(alpha.recordId, '9'.repeat(32)).replace('---\n', '---\nextra: 0\n')
      )
      pause(schemaPath)
      const pending = actions.deleteSharedField!('extra')
      await entered.promise
      vault.onRead = async (path, run) => {
        if (path === newPath) await readGate.promise
        return run()
      }
      if (change === 'rename') await vault.adapter.rename('DirA/extra.md', newPath)
      else vault.setExternalFile(newPath, vault.getFileText('DirA/extra.md')!)
      release.resolve()
      expect((await pending).ok).toBe(false)
      expect(vault.getFileText(schemaPath)).toBe(schemaRaw)
      readGate.resolve()
      await waitUntil(() => state().recordsByPath[newPath]?.fields.extra?.value === 0)
      expect((await actions.deleteSharedField!('extra')).ok).toBe(false)
      vault.deleteExternalFile(newPath)
      expect((await actions.deleteSharedField!('extra')).ok).toBe(true)
      expect(state().schema?.fields.extra).toBeUndefined()
    } finally {
      readGate.resolve()
      cleanup()
    }
  }
)

it('discards a superseded preflight and checks the latest target key', async () => {
  const { plugin, controller, vault, state, entered, release, cleanup, keys } =
    await setupDirectoryRace()
  try {
    vault.onRead = async (path, run) => {
      const data = await run()
      if (path === 'DirB/_config/views.json') {
        entered.resolve()
        await release.promise
      }
      return data
    }
    const stale = controller.confirmDirectory('DirB')
    await entered.promise
    vault.setExternalFile(
      'DirB/_config/vault-key.md',
      vault.getFileText('DirA/_config/vault-key.md')!
    )
    await controller.confirmDirectory('DirA')
    release.resolve()
    expect((await stale).kind).not.toBe('cabinet-valid')
    expect(state().directoryPath).toBe('DirA')
    expect(plugin.protection.getState().keyId).toBe(keys.DirA)
    await controller.confirmDirectory('DirB')
    expect(plugin.protection.getState().keyId).not.toBe(keys.DirB)
  } finally {
    cleanup()
  }
})

describe('Cabinet public data format v1', () => {
  const futureViews = '{"version":2,"defaultView":"all","views":[],"untouched":9007199254740993}'
  const futureSchema = JSON.stringify({ ...SAMPLE_SCHEMA, version: 2 })

  it('pins the public directory, key, recovery and record markers independently of plugin versions', async () => {
    const vault = createInMemoryVault()
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const init = await initializeDataDirectory(io, 'Data', createStubSecretStorage(), {
      kdfIterations: TEST_KDF_ITERATIONS
    })
    expect(init.inspection.schema).toMatchObject({ format: 'template-records', version: 1 })
    expect(init.inspection.views.version).toBe(1)
    expect(init.inspection.settings.version).toBe(1)
    expect(init.inspection.vaultKey).toMatchObject({ format: 'cabinet-key', version: 1 })
    expect(init.recoveryCredential.startsWith('CAB1-')).toBe(true)
    await saveDirectorySchema(io, 'Data', SAMPLE_SCHEMA)
    const queue = createWriteQueue()
    const created = await createRecordInDirectory(io, queue, queue.getEpoch(), 'Data', {
      schema: SAMPLE_SCHEMA,
      templateId: 't_api',
      values: { f_title: 'Example' }
    })
    expect(created.content).toContain('record_type: record')
    expect(created.content).toContain('record_version: 1')
    const before = vault.getFiles()
    vault.clearWriteLog()
    const inspected = await inspectDataDirectory(io, 'Data')
    expect(inspected.kind).toBe('cabinet-valid')
    expect(vault.getFiles()).toEqual(before)
    expect(vault.writes).toEqual([])
  })

  it.each([
    ['schema.json', futureSchema, 'version 2'],
    ['schema.json', JSON.stringify({ ...SAMPLE_SCHEMA, format: 'future-type' }), 'format'],
    ['settings.json', '{"version":0,"language":"auto","requireSystemAuth":false}', 'version 0'],
    ['views.json', futureViews, 'version 2'],
    ['views.json', '{"defaultView":"all","views":[]}', 'version'],
    ['views.json', '{"version":2,"version":1,"defaultView":"all","views":[]}', 'header'],
    ['views.json', '{"version":1.00000000000000001,"defaultView":"all","views":[]}', 'version'],
    ['vault-key.md', '---\nformat: cabinet-key\nversion: 2\nfuture: []\n---\n', 'version 2'],
    ['vault-key.md', '---\nformat: future-type\nversion: 1\n---\n', 'format']
  ])('refuses unsupported %s (%s) before mounting or initializing', async (file, raw, marker) => {
    const { io, vault, state, controller, cleanup } = await setupDirectoryRace()
    try {
      const path = 'DirB/_config/' + file
      vault.setExternalFile(path, raw)
      const before = vault.getFiles()
      vault.clearWriteLog()
      const result = await inspectDataDirectory(io, 'DirB', { allowCorruptViewsFallback: true })
      expect(result).toMatchObject({
        kind: 'corrupt-or-partial',
        reason: 'unsupported-version',
        detail: expect.stringContaining(file)
      })
      expect(result).toMatchObject({ detail: expect.stringContaining(marker) })
      expect(await controller.confirmDirectory('DirB')).toMatchObject({
        reason: 'unsupported-version'
      })
      expect((await controller.initializeDirectory('DirB')).ok).toBe(false)
      expect(state().directoryPath).toBe('DirA')
      expect(state().deviceAuthorized).toBe(true)
      expect(vault.getFiles()).toEqual(before)
      expect(vault.writes).toEqual([])
    } finally {
      cleanup()
    }
  })

  it('does not overwrite a configuration synced in after the empty directory check', async () => {
    const vault = createInMemoryVault()
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const other = 'New/_config/views.json'
    const mkdir = io.mkdir.bind(io)
    io.mkdir = async (path) => {
      await mkdir(path)
      if (path === 'New/records') vault.setExternalFile(other, futureViews)
    }
    await expect(
      initializeDataDirectory(io, 'New', createStubSecretStorage(), {
        kdfIterations: TEST_KDF_ITERATIONS
      })
    ).rejects.toBeInstanceOf(DirectoryInitError)
    expect(vault.getFiles()).toEqual({ [other]: futureViews })
  })

  it('refuses direct saves and merges even when callers supply the future bytes as their baseline', async () => {
    const { io, vault, cleanup } = await setupDirectoryRace()
    try {
      const futureSettings = '{"version":2,"language":"en","requireSystemAuth":true}'
      vault.setExternalFile('DirB/_config/settings.json', futureSettings)
      vault.setExternalFile('DirB/_config/schema.json', futureSchema)
      vault.setExternalFile('DirB/_config/views.json', futureViews)
      const before = vault.getFiles()
      vault.clearWriteLog()
      await expect(
        saveDirectorySchema(io, 'DirB', SAMPLE_SCHEMA, futureSchema)
      ).rejects.toBeInstanceOf(DirectorySchemaConflictError)
      await expect(saveDirectorySchemaWithMerge(io, 'DirB', SAMPLE_SCHEMA)).rejects.toBeInstanceOf(
        DirectorySchemaConflictError
      )
      await expect(
        saveDirectoryViews(io, 'DirB', { version: 1, defaultView: 'all', views: [] }, futureViews)
      ).rejects.toBeInstanceOf(DirectoryViewsConflictError)
      await expect(
        saveDirectorySettings(
          io,
          'DirB',
          { version: 1, language: 'en', requireSystemAuth: false },
          futureSettings
        )
      ).rejects.toBeInstanceOf(DirectorySettingsConflictError)
      expect(vault.getFiles()).toEqual(before)
      expect(vault.writes).toEqual([])
    } finally {
      cleanup()
    }
  })

  it.each([
    ['record_type', (s: string) => s.replace('record_type: record', 'record_type: future')],
    ['record_version', (s: string) => s.replace('record_version: 1', 'record_version: 2')],
    ['cb2:', (s: string) => s.replace('\n---\n', '\nrecord_enc_unknown: "cb2:opaque"\n---\n')],
    [
      'cb3:',
      (s: string) =>
        s +
        '\n```record-data\n{"local":[{"id":"x","name":"X","kind":"text","encrypted":"cb3:opaque"}]}\n```\n'
    ]
  ] as const)(
    'rejects %s on load and live refresh without indexing, rewriting or deleting the record',
    async (marker, upgrade) => {
      const { io, plugin, state, vault, controller, actions, alpha, keys, cleanup } =
        await setupDirectoryRace()
      try {
        const path = 'DirB/records/future.md'
        const newer = upgrade(alpha.rawContent)
        vault.setExternalFile(path, newer)
        vault.clearWriteLog()
        expect(await controller.confirmDirectory('DirB')).toMatchObject({
          reason: 'unsupported-version',
          detail: expect.stringContaining(marker)
        })
        expect(state().directoryError?.detail).toContain(path)
        expect(state().derivedByPath).toEqual({})
        expect(plugin.protection.getState().directoryPath).toBeNull()
        expect(await plugin.loadData()).toMatchObject({ activeDirectory: 'DirA' })
        const scanned = await loadDirectoryRecords(io, 'DirB', SAMPLE_SCHEMA, keys.DirB!)
        const snapshot = scanned.snapshotsByPath[path]!
        const queue = createWriteQueue()
        await expect(
          deleteRecordInDirectory(io, queue, queue.getEpoch(), snapshot, SAMPLE_SCHEMA)
        ).rejects.toBeInstanceOf(RecordCorruptError)
        await expect(
          applyRecordPatchInDirectory(io, queue, queue.getEpoch(), snapshot, SAMPLE_SCHEMA, {
            fields: { f_title: { op: 'set', value: 'blocked' } }
          })
        ).rejects.toBeInstanceOf(RecordCorruptError)
        await controller.confirmDirectory('DirA')
        expect(state().status).toBe('ready')
        vault.setExternalFile(alpha.path, newer)
        await waitUntil(() => state().directoryError?.code === 'unsupported-version')
        expect(state().recordsByPath).toEqual({})
        expect(state().deviceAuthorized).toBe(false)
        expect((await actions.deleteRecord(alpha.path, alpha, 'DirA')).ok).toBe(false)
        expect(vault.getFileText(alpha.path)).toBe(newer)
        expect(vault.getFileText(path)).toBe(newer)
        expect(vault.writes).toEqual([])
      } finally {
        cleanup()
      }
    }
  )

  it.each([
    ['schema.json', futureSchema],
    ['views.json', futureViews],
    ['settings.json', '{"version":2,"language":"en","requireSystemAuth":false}'],
    ['vault-key.md', '---\nformat: cabinet-key\nversion: 2\n---\n']
  ])(
    'stops pending and queued writes on a %s upgrade and rechecks after restore',
    async (file, raw) => {
      const { plugin, state, vault, actions, alpha, beta, pause, entered, release, cleanup } =
        await setupDirectoryRace()
      try {
        const path = 'DirA/_config/' + file
        const original = vault.getFileText(path)!
        vault.clearWriteLog()
        pause(alpha.path)
        const pending = actions.updateRecord(alpha.path, alpha, {
          mode: 'edit',
          hasChanges: true,
          publicFieldOps: { f_title: { op: 'set', value: 'Stale' } },
          publicLocalOps: [],
          pendingEncryptFieldOps: [],
          pendingEncryptLocalOps: []
        })
        await entered.promise
        const queued = actions.deleteRecord(beta.path, beta, 'DirA')
        vault.setExternalFile(path, raw)
        await waitUntil(() => state().directoryError?.code === 'unsupported-version')
        expect(state().directoryError?.detail).toContain(file)
        expect(state().status).toBe('error')
        expect(plugin.protection.getState().directoryPath).toBeNull()
        release.resolve()
        expect((await pending).ok).toBe(false)
        expect((await queued).ok).toBe(false)
        expect(vault.getFileText(path)).toBe(raw)
        expect(vault.getFileText(alpha.path)).toBe(alpha.rawContent)
        expect(vault.getFileText(beta.path)).toBe(beta.rawContent)
        vault.setExternalFile(path, original)
        await actions.recheckDirectory?.()
        expect(state().status).toBe('ready')
        expect(state().deviceAuthorized).toBe(true)
        expect(state().directoryError).toBeNull()
        expect(vault.writes).toEqual([])
      } finally {
        cleanup()
      }
    }
  )

  it('rejects future views delivered while reading records instead of applying the corrupt-views fallback', async () => {
    const { plugin, actions, vault, state, alpha, entered, release, cleanup } =
      await setupDirectoryRace()
    try {
      vault.clearWriteLog()
      vault.onRead = async (path, run) => {
        if (path === alpha.path) {
          entered.resolve()
          await release.promise
        }
        return run()
      }
      const opening = actions.recheckDirectory?.()
      await entered.promise
      vault.setExternalFile('DirA/_config/views.json', futureViews)
      release.resolve()
      await opening
      expect(state().directoryError?.code).toBe('unsupported-version')
      expect(state().views).toBeNull()
      expect(plugin.protection.getState().directoryPath).toBeNull()
      expect(vault.writes).toEqual([])
    } finally {
      cleanup()
    }
  })

  it('checks on-disk versions before a write even when the watcher missed the change', async () => {
    const { actions, vault, state, alpha, cleanup } = await setupDirectoryRace()
    try {
      vault.clearWriteLog()
      vault.onRead = (path, run) =>
        path === 'DirA/_config/views.json' ? Promise.resolve(futureViews) : run()
      expect((await actions.deleteRecord(alpha.path, alpha, 'DirA')).ok).toBe(false)
      expect(state().directoryError).toMatchObject({
        code: 'unsupported-version',
        detail: expect.stringContaining('views.json')
      })
      expect(vault.getFileText(alpha.path)).toBe(alpha.rawContent)
      expect(vault.writes).toEqual([])
    } finally {
      cleanup()
    }
  })
})
