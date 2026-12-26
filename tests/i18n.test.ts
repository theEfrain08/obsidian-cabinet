// @vitest-environment happy-dom
import { act, fireEvent, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  applyRecordPatchInDirectory,
  createObsidianVaultIO,
  createRecordInDirectory,
  createWriteQueue,
  initializeDataDirectory,
  inspectDataDirectory,
  loadDirectoryRecords
} from '@/directory'
import {
  CABINET_I18N_NAMESPACE,
  createCabinetI18n,
  formatDisplayDate,
  formatDisplayFieldValue,
  formatDisplayNumber,
  formatValidationError,
  normalizeHostLanguage,
  resolveDisplayLanguage
} from '@/i18n'
import enLocale from '@/locales/en.json'
import zhCNLocale from '@/locales/zh-CN.json'
import CabinetPlugin from '@/main'
import { createProtectionSession } from '@/protection'
import { buildSearchIndexEntry, matchesSearchQuery } from '@/records'
import type { SchemaConfig } from '@/records'

import {
  createInMemoryApp,
  createInMemoryVault,
  createStubSecretStorage,
  resetStubLanguage,
  setStubLanguage
} from './fixtures/obsidian-stub'
import {
  asObsidianApp,
  asObsidianVault,
  TEST_KDF_ITERATIONS,
  TEST_MANIFEST
} from './fixtures/plugin'
import { chooseOption } from './fixtures/select'

const PLURAL_SUFFIX_RE = /_(?:zero|one|two|few|many|other)$/
const PLACEHOLDER_RE = /\{\{\s*([^}\s]+)\s*\}\}/g

function flattenLeaves(obj: unknown, prefix = ''): Map<string, string> {
  const result = new Map<string, string>()
  if (typeof obj === 'string') {
    result.set(prefix, obj)
    return result
  }
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
    throw new Error(`Expected string or object at locale key "${prefix}"`)
  }
  for (const [key, value] of Object.entries(obj)) {
    const next = prefix.length > 0 ? `${prefix}.${key}` : key
    for (const [leafKey, leafValue] of flattenLeaves(value, next)) {
      result.set(leafKey, leafValue)
    }
  }
  return result
}

function extractPlaceholders(value: string): string[] {
  const names = new Set<string>()
  for (const match of value.matchAll(PLACEHOLDER_RE)) {
    const name = match[1]
    if (name !== undefined) names.add(name)
  }
  return [...names].toSorted()
}

function groupByLogicalKey(leaves: ReadonlyMap<string, string>): Map<string, Map<string, string>> {
  const groups = new Map<string, Map<string, string>>()
  for (const [key, value] of leaves) {
    const match = PLURAL_SUFFIX_RE.exec(key)
    const logicalKey = match ? key.slice(0, match.index) : key
    const category = match ? key.slice(match.index + 1) : 'exact'
    let entry = groups.get(logicalKey)
    if (!entry) {
      entry = new Map<string, string>()
      groups.set(logicalKey, entry)
    }
    entry.set(category, value)
  }
  return groups
}

function stripGrouping(value: string): string {
  return value.replaceAll(/[\s,\u00a0\u202f]/g, '')
}

afterEach(() => {
  resetStubLanguage()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

describe('Language selection at startup and across directories', () => {
  it('normalizes host language codes and resolves directory preference correctly', () => {
    const cases: ReadonlyArray<readonly [string | undefined, 'zh-CN' | 'en']> = [
      ['zh', 'zh-CN'],
      ['zh-TW', 'zh-CN'],
      ['zh-HK', 'zh-CN'],
      ['en', 'en'],
      ['ja', 'en'],
      ['fr', 'en'],
      ['', 'en'],
      [undefined, 'en']
    ]

    for (const [raw, expected] of cases) {
      expect(normalizeHostLanguage(raw), `normalizeHostLanguage(${String(raw)})`).toBe(expected)
      expect(resolveDisplayLanguage(null, raw)).toBe(expected)
      expect(resolveDisplayLanguage('auto', raw)).toBe(expected)
      expect(resolveDisplayLanguage('en', raw)).toBe('en')
      expect(resolveDisplayLanguage('zh-CN', raw)).toBe('zh-CN')
    }
  })

  it('isolates auto, en, and zh-CN directories across switches, reload, and host language changes', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    setStubLanguage('en')

    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const autoInit = await initializeDataDirectory(io, 'AutoDir', app.secretStorage, {
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const enInit = await initializeDataDirectory(io, 'EnDir', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const zhInit = await initializeDataDirectory(io, 'ZhDir', app.secretStorage, {
      language: 'zh-CN',
      kdfIterations: TEST_KDF_ITERATIONS
    })

    expect(autoInit.inspection.settings.language).toBe('auto')
    expect(JSON.parse(app.vault.getFiles()['AutoDir/_config/settings.json'] ?? '{}')).toMatchObject(
      { language: 'auto' }
    )

    app.initialData = {
      activeDirectory: 'AutoDir',
      knownVaultKeys: {
        AutoDir: autoInit.inspection.vaultKey.keyId,
        EnDir: enInit.inspection.vaultKey.keyId,
        ZhDir: zhInit.inspection.vaultKey.keyId
      }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => {
        expect(plugin.store.getState().status).toBe('ready')
        expect(plugin.store.getState().directoryPath).toBe('AutoDir')
      })
      expect(plugin.i18n.resolvedLanguage).toBe('en')

      // Host changes en -> zh-TW while active dir is 'auto': follows host
      setStubLanguage('zh-TW')
      plugin.refreshHostLanguage()
      await waitFor(() => {
        expect(plugin.i18n.resolvedLanguage).toBe('zh-CN')
      })

      const tab = app.settingTabs[0]
      if (!tab) throw new Error('Expected setting tab')
      document.body.appendChild(tab.containerEl)
      tab.display()

      // Switch to EnDir (explicit 'en')
      const dirInput = await waitFor(() => {
        const el = tab.containerEl.querySelector('input[type="text"], input:not([type])')
        if (!(el instanceof HTMLInputElement)) throw new Error('Expected directory input')
        return el
      })
      fireEvent.change(dirInput, { target: { value: 'EnDir' } })
      fireEvent.click(
        within(tab.containerEl).getByRole('button', {
          name: zhCNLocale.settings.directory.confirmButton
        })
      )
      await waitFor(() => {
        expect(plugin.store.getState().status).toBe('ready')
        expect(plugin.store.getState().directoryPath).toBe('EnDir')
        expect(plugin.i18n.resolvedLanguage).toBe('en')
      })

      // Host changes to zh-CN while active dir is explicit 'en': must NOT override
      setStubLanguage('zh-CN')
      plugin.refreshHostLanguage()
      expect(plugin.i18n.resolvedLanguage).toBe('en')

      // Switch to ZhDir (explicit 'zh-CN')
      fireEvent.change(dirInput, { target: { value: 'ZhDir' } })
      const useDirBtn = await waitFor(() =>
        within(tab.containerEl).getByRole('button', { name: /Use this directory/ })
      )
      fireEvent.click(useDirBtn)
      await waitFor(() => {
        expect(plugin.store.getState().status).toBe('ready')
        expect(plugin.store.getState().directoryPath).toBe('ZhDir')
        expect(plugin.i18n.resolvedLanguage).toBe('zh-CN')
      })

      // Switch back to AutoDir under host 'zh-CN', then switch host to 'en'
      const confirmZhBtn = await waitFor(() =>
        within(tab.containerEl).getByRole('button', {
          name: zhCNLocale.settings.directory.confirmButton
        })
      )
      fireEvent.change(dirInput, { target: { value: 'AutoDir' } })
      fireEvent.click(confirmZhBtn)
      await waitFor(() => {
        expect(plugin.store.getState().status).toBe('ready')
        expect(plugin.store.getState().directoryPath).toBe('AutoDir')
        expect(plugin.i18n.resolvedLanguage).toBe('zh-CN')
      })
      setStubLanguage('en')
      plugin.refreshHostLanguage()
      await waitFor(() => {
        expect(plugin.i18n.resolvedLanguage).toBe('en')
      })

      // Explicit settings remain persisted on disk without bleeding
      expect(JSON.parse(app.vault.getFiles()['EnDir/_config/settings.json'] ?? '{}')).toMatchObject(
        { language: 'en' }
      )
      expect(JSON.parse(app.vault.getFiles()['ZhDir/_config/settings.json'] ?? '{}')).toMatchObject(
        { language: 'zh-CN' }
      )
      expect(
        JSON.parse(app.vault.getFiles()['AutoDir/_config/settings.json'] ?? '{}')
      ).toMatchObject({ language: 'auto' })

      plugin.unload()
      expect(tab.containerEl.isConnected).toBe(false)
      expect(tab.containerEl.childElementCount).toBe(0)

      // Reload a fresh plugin instance pointing at ZhDir while host is 'en'
      app.initialData = {
        activeDirectory: 'ZhDir',
        knownVaultKeys: {
          AutoDir: autoInit.inspection.vaultKey.keyId,
          EnDir: enInit.inspection.vaultKey.keyId,
          ZhDir: zhInit.inspection.vaultKey.keyId
        }
      }
      const reloaded = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
      try {
        reloaded.onload()
        expect(app.ribbons).toHaveLength(1)
        expect(app.settingTabs).toHaveLength(1)
        expect(app.settingTabs[0]?.plugin).toBe(reloaded)
        await waitFor(() => {
          expect(reloaded.store.getState().status).toBe('ready')
          expect(reloaded.store.getState().directoryPath).toBe('ZhDir')
          expect(reloaded.i18n.resolvedLanguage).toBe('zh-CN')
        })
      } finally {
        reloaded.unload()
      }
      expect(consoleErrorSpy).not.toHaveBeenCalled()
    } finally {
      plugin.unload()
    }
  })
})

describe('Dictionary integrity, plurals and fallback', () => {
  it('maintains exact logical key parity, CLDR plural completeness, matching placeholders, and non-empty strings', () => {
    const enLeaves = flattenLeaves(enLocale)
    const zhLeaves = flattenLeaves(zhCNLocale)

    for (const [key, value] of enLeaves) {
      expect(value.trim().length, `Empty en value for "${key}"`).toBeGreaterThan(0)
    }
    for (const [key, value] of zhLeaves) {
      expect(value.trim().length, `Empty zh-CN value for "${key}"`).toBeGreaterThan(0)
    }

    const enGroups = groupByLogicalKey(enLeaves)
    const zhGroups = groupByLogicalKey(zhLeaves)
    expect([...enGroups.keys()].toSorted()).toEqual([...zhGroups.keys()].toSorted())

    const enRequiredPlurals = new Intl.PluralRules('en').resolvedOptions().pluralCategories
    const zhRequiredPlurals = new Intl.PluralRules('zh-CN').resolvedOptions().pluralCategories

    const missingPlurals: string[] = []
    for (const [logicalKey, enVariants] of enGroups) {
      const zhVariants = zhGroups.get(logicalKey)
      if (!zhVariants) throw new Error(`Missing zh-CN logical key "${logicalKey}"`)

      const isPluralized = !enVariants.has('exact') || !zhVariants.has('exact')
      if (isPluralized) {
        for (const cat of enRequiredPlurals) {
          if (!enVariants.has(cat)) missingPlurals.push(`en:${logicalKey}_${cat}`)
        }
        for (const cat of zhRequiredPlurals) {
          if (!zhVariants.has(cat)) missingPlurals.push(`zh-CN:${logicalKey}_${cat}`)
        }
      }

      const enPlaceholderSet = new Set(
        [...enVariants.values()].flatMap((value) => extractPlaceholders(value))
      )
      const zhPlaceholderSet = new Set(
        [...zhVariants.values()].flatMap((value) => extractPlaceholders(value))
      )
      expect([...zhPlaceholderSet].toSorted(), `Placeholders mismatch for "${logicalKey}"`).toEqual(
        [...enPlaceholderSet].toSorted()
      )
    }
    expect(missingPlurals).toEqual([])
  })

  it('formats records.count plurals, falls back to English for missing keys, and interpolates user field labels safely', () => {
    const enI18n = createCabinetI18n('en')
    const zhI18n = createCabinetI18n('zh-CN')

    expect(enI18n.t('records.count', { count: 0 })).toBe('0 records')
    expect(enI18n.t('records.count', { count: 1 })).toBe('1 record')
    expect(enI18n.t('records.count', { count: 2 })).toBe('2 records')

    for (const count of [0, 1, 2]) {
      expect(zhI18n.t('records.count', { count })).toBe(
        zhCNLocale.records.count_other.replace('{{count}}', String(count))
      )
    }

    // Missing key in cloned zh-CN bundle falls back to English
    const zhClone = structuredClone(zhCNLocale)
    const mutableCommands = zhClone.commands as Record<string, string>
    delete mutableCommands.openWorkbench
    const fallbackI18n = zhI18n.cloneInstance({ forkResourceStore: true })
    fallbackI18n.removeResourceBundle('zh-CN', CABINET_I18N_NAMESPACE)
    fallbackI18n.addResourceBundle('zh-CN', CABINET_I18N_NAMESPACE, zhClone)
    expect(fallbackI18n.t('commands.openWorkbench')).toBe('Open Cabinet')
    expect(zhI18n.t('commands.openWorkbench')).toBe(zhCNLocale.commands.openWorkbench)

    expect(formatValidationError(zhI18n.t, { kind: 'required', fieldLabel: 'AccessKeyId' })).toBe(
      zhCNLocale.validation.required.replace('{{field}}', 'AccessKeyId')
    )
    expect(formatValidationError(enI18n.t, { kind: 'required', fieldLabel: 'AccessKeyId' })).toBe(
      'Enter AccessKeyId'
    )
  })
})

describe('Live language changes in the workbench and settings', () => {
  it('updates Workbench, Settings, error banner, command, and ribbon live without remounting focused input or losing drafts/session', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    setStubLanguage('zh-CN')

    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'zh-CN',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    await io.process(
      'Cabinet/_config/settings.json',
      () =>
        `${JSON.stringify({ version: 1, language: 'zh-CN', requireSystemAuth: true }, null, 2)}\n`
    )
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    vi.spyOn(plugin.systemAuth, 'getCapability').mockResolvedValue({
      supported: true,
      platform: 'darwin',
      reason: 'available',
      biometryType: 'touch-id'
    })
    vi.spyOn(plugin.systemAuth, 'authenticate').mockResolvedValue({ ok: true })

    try {
      plugin.onload()
      await waitFor(() => {
        expect(plugin.store.getState().status).toBe('ready')
        expect(plugin.store.getState().deviceAuthorized).toBe(true)
      })

      const access = await plugin.protection.ensureViewAccess(plugin.systemAuth, 'view-secret')
      expect(access).toEqual({ ok: true })
      expect(plugin.store.getState().viewVerified).toBe(true)

      // Root 1: Workbench view
      const leaf = app.workspace.getLeaf('tab')
      await leaf.setViewState({ type: 'cabinet-workbench', active: true })
      const view = leaf.view
      if (!view) throw new Error('Expected workbench view')
      document.body.appendChild(view.contentEl)

      // Root 2: Settings tab
      const tab = app.settingTabs[0]
      if (!tab) throw new Error('Expected setting tab')
      document.body.appendChild(tab.containerEl)
      tab.display()

      const recordsRefBefore = plugin.store.getState().recordsByPath
      const dirInput = await waitFor(() => {
        const el = tab.containerEl.querySelector('input[type="text"], input:not([type])')
        if (!(el instanceof HTMLInputElement)) throw new Error('Expected directory input')
        return el
      })
      const langSelect = await waitFor(() => {
        const el = tab.containerEl.querySelector('[role=combobox]')
        if (!(el instanceof HTMLButtonElement)) throw new Error('Expected language select')
        return el
      })

      // Trigger invalid-path error banner while keeping focus on the directory input
      dirInput.focus()
      fireEvent.change(dirInput, { target: { value: '../bad' } })
      fireEvent.click(
        within(tab.containerEl).getByRole('button', {
          name: zhCNLocale.settings.directory.confirmButton
        })
      )
      await waitFor(() => {
        expect(tab.containerEl.textContent).toContain(zhCNLocale.errors.invalidPath)
      })
      dirInput.focus()
      expect(document.activeElement).toBe(dirInput)

      // Switch zh-CN -> en live
      await chooseOption(langSelect, 'en')
      await waitFor(() => {
        expect(view.contentEl.textContent).toContain('All records')
        expect(view.contentEl.textContent).toContain('Verified · Lock')
        expect(tab.containerEl.textContent).toContain('Backup & migration')
        expect(tab.containerEl.textContent).toContain('Enter a valid vault-relative directory path')
        expect(app.commands.get('open-workbench')?.name).toBe('Open Cabinet')
        expect(app.ribbons[0]?.el.getAttribute('aria-label')).toBe('Open Cabinet')
      })

      expect(tab.containerEl.contains(dirInput)).toBe(true)
      expect(dirInput.value).toBe('../bad')
      expect(plugin.store.getState().viewVerified).toBe(true)
      expect(plugin.store.getState().recordsByPath).toBe(recordsRefBefore)
      expect(app.commands.size).toBe(1)
      expect(app.ribbons).toHaveLength(1)

      // Enter fresh uncommitted draft and switch en -> zh-CN live
      fireEvent.change(dirInput, { target: { value: 'DraftDir' } })
      dirInput.focus()
      // A language change from another view must preserve the editor focus.
      await act(async () => {
        await plugin.updateDirectoryLanguage('zh-CN')
      })
      await waitFor(() => {
        expect(view.contentEl.textContent).toContain(zhCNLocale.workbench.views.allRecords)
        expect(view.contentEl.textContent).toContain(zhCNLocale.workbench.badges.verifiedLock)
        expect(tab.containerEl.textContent).toContain(zhCNLocale.settings.header.title)
        expect(app.commands.get('open-workbench')?.name).toBe(zhCNLocale.commands.openWorkbench)
        expect(app.ribbons[0]?.el.getAttribute('aria-label')).toBe(
          zhCNLocale.commands.openWorkbench
        )
      })

      expect(tab.containerEl.contains(dirInput)).toBe(true)
      expect(document.activeElement).toBe(dirInput)
      expect(dirInput.value).toBe('DraftDir')
      expect(plugin.store.getState().viewVerified).toBe(true)
      expect(plugin.store.getState().recordsByPath).toBe(recordsRefBefore)
      expect(app.commands.size).toBe(1)
      expect(app.ribbons).toHaveLength(1)

      tab.hide()
      await leaf.detach()
      expect(consoleErrorSpy).not.toHaveBeenCalled()
    } finally {
      plugin.unload()
    }
  })
})

describe('Preserving records and configuration during language changes', () => {
  it('modifies only settings.json language while keeping schema, views, vault-key, records, unknown props, body, and search intact', async () => {
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const queue = createWriteQueue()
    const init = await initializeDataDirectory(io, 'History', app.secretStorage, {
      language: 'zh-CN',
      kdfIterations: TEST_KDF_ITERATIONS
    })

    const customSchema: SchemaConfig = {
      format: 'template-records',
      version: 1,
      options: {
        env_prod: { value: 'Production' }
      },
      lists: {
        l_env: {
          name: 'Environment',
          kind: 'choice',
          items: [{ id: 'env_prod', label: 'Production' }]
        }
      },
      fields: {
        f_cloud: { name: 'Cloud Platform', kind: 'text', property: 'cloud_platform' },
        f_env: { name: 'Environment', kind: 'choice', property: 'environment', list: 'l_env' },
        f_secret: { name: 'Secret', kind: 'password', property: 'api_secret' }
      },
      templates: {
        t_ak: {
          name: 'Access Key',
          enabled: true,
          fields: [
            { id: 'f_cloud', required: true, protection: 'public' },
            { id: 'f_env', required: false, protection: 'public' },
            { id: 'f_secret', required: false, protection: 'encrypted' }
          ]
        }
      }
    }
    const customViews = {
      version: 1,
      defaultView: 'v_cloud',
      views: [{ id: 'v_cloud', name: 'Cloud Services', templates: ['t_ak'], tables: {} }]
    }
    await io.process(
      'History/_config/schema.json',
      () => `${JSON.stringify(customSchema, null, 2)}\n`
    )
    await io.process(
      'History/_config/views.json',
      () => `${JSON.stringify(customViews, null, 2)}\n`
    )

    const session = createProtectionSession()
    await session.configureDirectory({
      directoryPath: 'History',
      vaultKey: init.inspection.vaultKey,
      requireSystemAuth: false,
      deviceAuth: app.secretStorage
    })
    const created = await createRecordInDirectory(io, queue, queue.getEpoch(), 'History', {
      schema: customSchema,
      templateId: 't_ak',
      values: { f_cloud: 'Aliyun', f_env: ['Production'] }
    })
    const ciphertext = await session.encryptField(
      'demo-secret-token-123',
      {
        recordId: created.record.recordId,
        scope: 'field',
        targetId: 'f_secret'
      },
      'password'
    )
    const patched = await applyRecordPatchInDirectory(
      io,
      queue,
      queue.getEpoch(),
      created.snapshot,
      customSchema,
      { fields: { f_secret: { op: 'set-encrypted', ciphertext } } }
    )
    app.vault.setExternalFile(
      patched.record.path,
      `${patched.content.replace('\n---', '\nlegacy_note: keep-me\n---')}\nKeep the original body text\n`
    )

    const beforeFiles = app.vault.getFiles()
    const beforeSchema = beforeFiles['History/_config/schema.json']
    const beforeViews = beforeFiles['History/_config/views.json']
    const beforeKey = beforeFiles['History/_config/vault-key.md']
    const beforeRecord = beforeFiles[patched.record.path]
    expect(beforeRecord).toContain('cb1:')
    expect(beforeRecord).toContain('legacy_note: keep-me')

    app.initialData = {
      activeDirectory: 'History',
      knownVaultKeys: { History: init.inspection.vaultKey.keyId }
    }
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => {
        expect(plugin.store.getState().status).toBe('ready')
        expect(plugin.store.getState().directoryPath).toBe('History')
      })

      const res = await plugin.updateDirectoryLanguage('en')
      expect(res).toEqual({ ok: true, language: 'en' })

      const afterFiles = app.vault.getFiles()
      expect(afterFiles['History/_config/schema.json']).toBe(beforeSchema)
      expect(afterFiles['History/_config/views.json']).toBe(beforeViews)
      expect(afterFiles['History/_config/vault-key.md']).toBe(beforeKey)
      expect(afterFiles[patched.record.path]).toBe(beforeRecord)
      expect(JSON.parse(afterFiles['History/_config/settings.json'] ?? '{}')).toEqual({
        version: 1,
        language: 'en',
        requireSystemAuth: false
      })

      const loaded = await loadDirectoryRecords(
        io,
        'History',
        customSchema,
        init.inspection.vaultKey.keyId
      )
      const reloadedRecord = loaded.recordsByPath[patched.record.path]
      if (!reloadedRecord) throw new Error('Expected record after language switch')
      const entry = buildSearchIndexEntry(customSchema, reloadedRecord)
      expect(matchesSearchQuery(entry, 'Production')).toBe(true)
    } finally {
      plugin.unload()
    }
  })

  it('preserves unknown extension properties in settings.json when switching display language', async () => {
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'zh-CN',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    app.vault.setExternalFile(
      'Cabinet/_config/settings.json',
      `${JSON.stringify({ version: 1, language: 'zh-CN', requireSystemAuth: false, future: 42 }, null, 2)}\n`
    )
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => {
        expect(plugin.store.getState().status).toBe('ready')
      })
      const res = await plugin.updateDirectoryLanguage('en')
      expect(res).toEqual({ ok: true, language: 'en' })
      expect(
        JSON.parse(app.vault.getFiles()['Cabinet/_config/settings.json'] ?? '{}')
      ).toMatchObject({ language: 'en', future: 42 })
    } finally {
      plugin.unload()
    }
  })
})

describe('Concurrent changes to the directory language', () => {
  it('returns conflict on external settings.json modification without clobbering disk or store', async () => {
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'zh-CN',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => {
        expect(plugin.store.getState().status).toBe('ready')
        expect(plugin.store.getState().directoryPath).toBe('Cabinet')
      })

      app.vault.setExternalFile(
        'Cabinet/_config/settings.json',
        `${JSON.stringify({ version: 1, language: 'zh-CN', requireSystemAuth: true }, null, 2)}\n`
      )

      const result = await plugin.updateDirectoryLanguage('en')
      expect(result).toEqual({ ok: false, reason: 'conflict' })

      expect(
        JSON.parse(app.vault.getFiles()['Cabinet/_config/settings.json'] ?? '{}')
      ).toMatchObject({ requireSystemAuth: true, language: 'zh-CN' })
      expect(plugin.store.getState().settings?.language).toBe('zh-CN')
      expect(plugin.i18n.resolvedLanguage).toBe('zh-CN')
    } finally {
      plugin.unload()
    }
  })

  it('returns stale when directory switches mid-write and never overwrites the new directory language', async () => {
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const initA = await initializeDataDirectory(io, 'DirA', app.secretStorage, {
      language: 'zh-CN',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const initB = await initializeDataDirectory(io, 'DirB', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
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
      await waitFor(() => {
        expect(plugin.store.getState().status).toBe('ready')
        expect(plugin.store.getState().directoryPath).toBe('DirA')
      })

      let markWriteStarted: (() => void) | undefined
      const writeStarted = new Promise<void>((resolve) => {
        markWriteStarted = resolve
      })
      let releaseWrite: (() => void) | undefined
      const writeGate = new Promise<void>((resolve) => {
        releaseWrite = resolve
      })

      const originalProcess = app.vault.process.bind(app.vault)
      vi.spyOn(app.vault, 'process').mockImplementation(async (file, fn) => {
        if (file.path === 'DirA/_config/settings.json') {
          markWriteStarted?.()
          await writeGate
        }
        return originalProcess(file, fn)
      })

      const inflight = plugin.updateDirectoryLanguage('en')
      await writeStarted

      const tab = app.settingTabs[0]
      if (!tab) throw new Error('Expected setting tab')
      document.body.appendChild(tab.containerEl)
      tab.display()
      const dirInput = await waitFor(() => {
        const el = tab.containerEl.querySelector('input[type="text"], input:not([type])')
        if (!(el instanceof HTMLInputElement)) throw new Error('Expected directory input')
        return el
      })
      fireEvent.change(dirInput, { target: { value: 'DirB' } })
      fireEvent.click(
        within(tab.containerEl).getByRole('button', {
          name: zhCNLocale.settings.directory.confirmButton
        })
      )
      await waitFor(() => {
        expect(plugin.store.getState().status).toBe('ready')
        expect(plugin.store.getState().directoryPath).toBe('DirB')
      })

      releaseWrite?.()
      await expect(inflight).resolves.toEqual({ ok: false, reason: 'stale' })
      expect(plugin.store.getState().directoryPath).toBe('DirB')
      expect(plugin.store.getState().settings?.language).toBe('en')
      expect(plugin.i18n.resolvedLanguage).toBe('en')
      expect(JSON.parse(app.vault.getFiles()['DirB/_config/settings.json'] ?? '{}')).toMatchObject({
        language: 'en'
      })
      tab.hide()
    } finally {
      plugin.unload()
    }
  })
})

describe('Locale-aware formatting', () => {
  it('formats dates, exact numbers, decimals, and leading-zero text losslessly across locales', () => {
    const enDate = formatDisplayDate('2027-06-01', 'en')
    const zhDate = formatDisplayDate('2027-06-01', 'zh-CN')
    expect(enDate).toContain('2027')
    expect(enDate).toContain('Jun')
    expect(enDate).toContain('1')
    expect(enDate).not.toContain('May')
    expect(zhDate).toContain('2027')
    expect(zhDate).toContain('6')
    expect(zhDate).toContain('1')
    expect(zhDate).toBe(
      new Date('2027-06-01T00:00:00Z').toLocaleDateString('zh-CN', {
        dateStyle: 'medium',
        timeZone: 'UTC'
      })
    )

    const enOffset = formatDisplayDate('2027-06-01T09:30:00+08:00', 'en')
    const zhOffset = formatDisplayDate('2027-06-01T09:30:00+08:00', 'zh-CN')
    expect(enOffset).toContain('09:30')
    expect(enOffset).toContain('+08:00')
    expect(zhOffset).toContain('09:30')
    expect(zhOffset).toContain('+08:00')

    expect(
      stripGrouping(formatDisplayNumber({ kind: 'exact-number', raw: '9007199254740993' }, 'en'))
    ).toBe('9007199254740993')
    expect(
      stripGrouping(formatDisplayNumber({ kind: 'exact-number', raw: '9007199254740993' }, 'zh-CN'))
    ).toBe('9007199254740993')

    expect(
      formatDisplayNumber({ kind: 'exact-number', raw: '0.123456789012345678901' }, 'en')
    ).toBe('0.123456789012345678901')
    expect(
      formatDisplayNumber({ kind: 'exact-number', raw: '0.123456789012345678901' }, 'zh-CN')
    ).toBe('0.123456789012345678901')
    expect(formatDisplayNumber({ kind: 'exact-number', raw: '1.2300' }, 'en')).toBe('1.2300')
    expect(formatDisplayNumber({ kind: 'exact-number', raw: '1.2300' }, 'zh-CN')).toBe('1.2300')

    expect(formatDisplayFieldValue('text', '00123', 'en')).toBe('00123')
    expect(formatDisplayFieldValue('text', '00123', 'zh-CN')).toBe('00123')
  })
})

describe('Protecting recovery credentials during language changes', () => {
  it('never leaks raw recovery credentials in UI banners, state, or console logs across language switches', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const secretStorage = createStubSecretStorage()
    const vault = createInMemoryVault()
    const io = createObsidianVaultIO(asObsidianVault(vault))
    const init = await initializeDataDirectory(io, 'Secured', secretStorage, {
      language: 'zh-CN',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    await io.process(
      'Secured/_config/settings.json',
      () =>
        `${JSON.stringify({ version: 1, language: 'zh-CN', requireSystemAuth: true }, null, 2)}\n`
    )

    // Mount on fresh app WITHOUT SecretStorage entry so recovery UI renders
    const app = createInMemoryApp({
      files: vault.getFiles(),
      initialData: {
        activeDirectory: 'Secured',
        knownVaultKeys: { Secured: init.inspection.vaultKey.keyId }
      }
    })
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => {
        expect(plugin.store.getState().status).toBe('ready')
        expect(plugin.store.getState().deviceAuthorized).toBe(false)
      })

      const tab = app.settingTabs[0]
      if (!tab) throw new Error('Expected setting tab')
      document.body.appendChild(tab.containerEl)
      tab.display()

      const recoveryInput = await waitFor(() => {
        const el = tab.containerEl.querySelector('input[type="password"]')
        if (!(el instanceof HTMLInputElement)) throw new Error('Expected password recovery input')
        return el
      })
      const badCredentialSentinel = 'CAB1-DEAD-BEEF-SECRET-SENTINEL-DO-NOT-LEAK'
      fireEvent.change(recoveryInput, { target: { value: badCredentialSentinel } })
      const recoveryRow = recoveryInput.parentElement
      if (!recoveryRow) throw new Error('Expected recovery submit row')
      fireEvent.click(
        within(recoveryRow).getByRole('button', {
          name: zhCNLocale.settings.recovery.recoverButton
        })
      )
      await waitFor(() => {
        expect(tab.containerEl.textContent).toContain(
          zhCNLocale.errors.recover['invalid-credential']
        )
      })

      const langSelect = tab.containerEl.querySelector('[role=combobox]')
      if (!(langSelect instanceof HTMLButtonElement)) throw new Error('Expected language select')
      await chooseOption(langSelect, 'en')
      await waitFor(() => {
        expect(tab.containerEl.textContent).toContain('Invalid recovery credential')
      })

      expect(tab.containerEl.textContent).not.toContain(badCredentialSentinel)
      expect(tab.containerEl.textContent).not.toContain(init.recoveryCredential)
      expect(JSON.stringify(plugin.store.getState())).not.toContain(badCredentialSentinel)
      expect(JSON.stringify(plugin.store.getState())).not.toContain(init.recoveryCredential)

      const inspectRes = await inspectDataDirectory(
        createObsidianVaultIO(asObsidianVault(app.vault)),
        'Secured'
      )
      expect(inspectRes.kind).toBe('cabinet-valid')
      expect(consoleErrorSpy).not.toHaveBeenCalled()
      expect(consoleWarnSpy).not.toHaveBeenCalled()
      tab.hide()
    } finally {
      plugin.unload()
    }
  })
})
