// @vitest-environment happy-dom
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

import { waitFor } from '@testing-library/react'
import { Window } from 'happy-dom'
import { build } from 'vite'
import { aroundAll, describe, expect, it, vi } from 'vitest'

import { createObsidianVaultIO, initializeDataDirectory } from '@/directory'
import zhCNLocale from '@/locales/zh-CN.json'

import { verifyRuntimeSource } from '../../scripts/verify-release.ts'
import * as obsidianStub from '../fixtures/obsidian-stub'
import { asObsidianVault, TEST_KDF_ITERATIONS } from '../fixtures/plugin'

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
let bundleDir: string

function bundleFile(name: string): string {
  return path.join(bundleDir, name)
}

const requireFromTest = createRequire(import.meta.url)

function customRequire(request: string): unknown {
  if (request === 'obsidian') return obsidianStub
  return requireFromTest(request)
}

interface PluginStoreStateLike {
  readonly status: string
  readonly deviceAuthorized: boolean
  readonly viewVerified: boolean
  readonly blurCounter: number
}

interface PluginInstanceLike {
  onload: () => Promise<void> | void
  onunload: () => void
  unload: () => void
  getOpenWorkbenchCount: () => number
  updateDirectoryLanguage: (lang: 'auto' | 'zh-CN' | 'en') => Promise<{
    readonly ok: boolean
    readonly language?: string
    readonly reason?: string
  }>
  refreshHostLanguage: () => void
  store: {
    getState: () => PluginStoreStateLike
  }
  protection: {
    ensureViewAccess: (
      systemAuth: {
        getCapability: () => Promise<{
          supported: boolean
          platform: string
          reason: 'available'
          biometryType: 'touch-id'
        }>
        authenticate: () => Promise<{ ok: true }>
      },
      reasonKey: 'view-secret'
    ) => Promise<{ ok: boolean }>
    getState: () => {
      readonly deviceAuthorized: boolean
      readonly viewVerified: boolean
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPluginInstance(value: unknown): value is PluginInstanceLike {
  return (
    isRecord(value) &&
    typeof value.onload === 'function' &&
    typeof value.onunload === 'function' &&
    typeof value.unload === 'function' &&
    typeof value.getOpenWorkbenchCount === 'function' &&
    typeof value.updateDirectoryLanguage === 'function' &&
    typeof value.refreshHostLanguage === 'function' &&
    isRecord(value.store) &&
    typeof value.store.getState === 'function' &&
    isRecord(value.protection) &&
    typeof value.protection.ensureViewAccess === 'function' &&
    typeof value.protection.getState === 'function'
  )
}

function readJsonRecord(filePath: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  if (!isRecord(parsed)) {
    throw new Error(`Expected JSON object in ${filePath}`)
  }
  return parsed
}

function readStringField(record: Record<string, unknown>, key: string, fileLabel: string): string {
  const value = record[key]
  if (typeof value !== 'string') {
    throw new Error(`Expected string "${key}" in ${fileLabel}`)
  }
  return value
}

function stripCssComments(css: string): string {
  return css.replaceAll(/\/\*[\s\S]*?\*\//g, '')
}

function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = []
  let current = ''
  let parenDepth = 0
  let bracketDepth = 0
  let escaped = false
  for (const ch of input) {
    if (escaped) {
      current += ch
      escaped = false
      continue
    }
    if (ch === '\\') {
      current += ch
      escaped = true
      continue
    }
    if (ch === '(') parenDepth += 1
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1)
    else if (ch === '[') bracketDepth += 1
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1)

    if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      parts.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  const tail = current.trim()
  if (tail.length > 0) parts.push(tail)
  return parts
}

function findUnscopedGlobalSelectors(css: string): string[] {
  const clean = stripCssComments(css)
  const offenders: string[] = []
  const stack: Array<{ isIgnoredAtRule: boolean; isScoped: boolean }> = []
  let buffer = ''
  let quote: '"' | "'" | null = null
  let escaped = false

  for (const ch of clean) {
    if (escaped) {
      buffer += ch
      escaped = false
      continue
    }

    if (ch === '\\') {
      buffer += ch
      escaped = true
      continue
    }

    if (quote) {
      buffer += ch
      if (ch === quote) quote = null
      continue
    }

    if (ch === '"' || ch === "'") {
      quote = ch
      buffer += ch
      continue
    }

    if (ch === '{') {
      const prelude = buffer.trim()
      buffer = ''
      const parent = stack.at(-1)
      const parentIgnored = parent?.isIgnoredAtRule ?? false
      const parentScoped = parent?.isScoped ?? false
      const isAtRule = prelude.startsWith('@')
      const lowerPrelude = prelude.toLowerCase()
      const isIgnoredAtRule =
        parentIgnored ||
        lowerPrelude.startsWith('@property') ||
        lowerPrelude.startsWith('@font-face') ||
        /^@(?:-[a-z]+-)?keyframes\b/.test(lowerPrelude)

      const parts =
        !isAtRule && !parentIgnored && prelude.length > 0 ? splitTopLevelCommas(prelude) : []
      let allScoped = parentScoped
      if (parts.length > 0) {
        allScoped = parentScoped || parts.every((selector) => selector.includes('.cb-root'))
        if (!parentScoped) {
          for (const selector of parts) {
            if (selector.includes('.cb-root')) continue
            if (/^(?:(?:html|body)\b|\*)/.test(selector)) {
              offenders.push(selector)
            }
          }
        }
      }
      stack.push({ isIgnoredAtRule, isScoped: allScoped })
    } else if (ch === '}') {
      buffer = ''
      stack.pop()
    } else if (ch === ';') {
      buffer = ''
    } else {
      buffer += ch
    }
  }

  return offenders
}

function loadCompiledPlugin(
  app: obsidianStub.MockApp,
  manifest: Record<string, unknown>
): PluginInstanceLike {
  const mainPath = bundleFile('main.js')
  const code = fs.readFileSync(mainPath, 'utf8')
  const moduleObj: { exports: unknown } = { exports: {} }

  const wrapped: unknown = vm.runInThisContext(
    `(function (exports, require, module, __filename, __dirname) { ${code}\n})`,
    { filename: mainPath }
  )
  if (typeof wrapped !== 'function') {
    throw new Error('Expected CommonJS wrapper function for dist/main.js')
  }
  Reflect.apply(wrapped, moduleObj.exports, [
    moduleObj.exports,
    customRequire,
    moduleObj,
    mainPath,
    bundleDir
  ])

  const exported = moduleObj.exports
  const candidate =
    typeof exported === 'function'
      ? exported
      : isRecord(exported) && typeof exported.default === 'function'
        ? exported.default
        : null

  if (!candidate) {
    throw new Error('Expected dist/main.js to export a CabinetPlugin constructor')
  }

  const instance: unknown = Reflect.construct(candidate, [app, manifest])
  if (!isPluginInstance(instance)) {
    throw new Error('CabinetPlugin instance is missing expected lifecycle methods')
  }

  return instance
}

describe('Offline release bundle', () => {
  aroundAll(async (runSuite) => {
    using output = fs.mkdtempDisposableSync(path.join(os.tmpdir(), 'cabinet-bundle-'))
    bundleDir = output.path
    // Match the production JSX transform used by the release CLI, even under Vitest.
    vi.stubEnv('NODE_ENV', 'production')
    try {
      await build({
        root: ROOT_DIR,
        mode: 'release',
        logLevel: 'silent',
        build: { outDir: bundleDir }
      })
    } finally {
      vi.unstubAllEnvs()
    }
    await runSuite()
  })

  it('emits exactly main.js, manifest.json, and styles.css with valid manifest metadata', () => {
    expect(fs.existsSync(bundleDir)).toBe(true)
    const distEntries = fs.readdirSync(bundleDir).toSorted()
    expect(distEntries).toEqual(['main.js', 'manifest.json', 'styles.css'])

    const manifest = readJsonRecord(bundleFile('manifest.json'))
    expect(manifest.id).toBe('cabinet')
    expect(manifest.isDesktopOnly).toBe(true)
    expect(readStringField(manifest, 'version', 'dist/manifest.json').length).toBeGreaterThan(0)
    expect(readStringField(manifest, 'minAppVersion', 'dist/manifest.json').length).toBeGreaterThan(
      0
    )
  })

  it('scopes Cabinet styles and Tailwind variables without global resets', () => {
    const css = fs.readFileSync(bundleFile('styles.css'), 'utf8')
    expect(css.length).toBeGreaterThan(0)
    expect(css).toContain('.cb-root')
    expect(css).toContain('.cb-view-content')
    expect(css).toContain('#111114')
    expect(css).toContain('#19191e')

    expect(css).not.toMatch(/(?<![\w-])--tw-/)
    const hasTailwindVars = /--(?:cb-)?tw-/.test(css)
    expect(!hasTailwindVars || css.includes('--cb-tw-')).toBe(true)

    expect(findUnscopedGlobalSelectors(css)).toEqual([])
    expect(findUnscopedGlobalSelectors(`${css}\nbody{color:red}`)).toEqual(['body'])

    const cleanCss = stripCssComments(css)
    const buttonResetIndex = cleanCss.indexOf('.cb-root button')
    const inputResetIndex = cleanCss.indexOf('.cb-root input')
    const firstUtilityIndex = cleanCss.search(/:is\(\.cb-root,\s*\.cb-root \*\)/)
    expect(buttonResetIndex).toBeGreaterThanOrEqual(0)
    expect(inputResetIndex).toBeGreaterThanOrEqual(0)
    expect(firstUtilityIndex).toBeGreaterThan(buttonResetIndex)
    expect(firstUtilityIndex).toBeGreaterThan(inputResetIndex)

    expect(cleanCss).not.toMatch(/@layer\s+utilities\b/)
  })

  it('bundles both locales without development files or remote dependencies', () => {
    const code = fs.readFileSync(bundleFile('main.js'), 'utf8')
    expect(code.length).toBeGreaterThan(0)
    verifyRuntimeSource(code)
    expect(code).toContain(zhCNLocale.workbench.directoryCard.title)
    expect(code).toContain('Storage directory status')
    expect(code).not.toContain('import("node:child_process")')
    expect(code).not.toContain("import('node:child_process')")
    expect(code).toMatch(/require\(["']node:child_process["']\)/)
  })

  it.each([
    'require("../tests/fixtures/obsidian-stub")',
    'require("./docs/example.js")',
    'https://cdn.example.com/runtime.js'
  ])('rejects development or remote code in the release bundle (%s)', (source) => {
    expect(() => verifyRuntimeSource(source)).toThrow('dist/main.js')
  })

  it('opens, moves and closes unconfigured panes without reading or writing vault files', async () => {
    document.body.replaceChildren()
    obsidianStub.setStubLanguage('en')
    const manifest = readJsonRecord(bundleFile('manifest.json'))
    obsidianStub.registeredIcons.clear()
    const app = obsidianStub.createMockApp()
    const offref = vi.spyOn(app.vault, 'offref')
    const reads = [
      vi.spyOn(app.vault, 'getAbstractFileByPath'),
      vi.spyOn(app.vault, 'read'),
      vi.spyOn(app.vault.adapter, 'exists'),
      vi.spyOn(app.vault.adapter, 'list'),
      vi.spyOn(app.vault.adapter, 'stat'),
      vi.spyOn(app.vault.adapter, 'read'),
      vi.spyOn(app.vault.adapter, 'readBinary')
    ]
    const plugin = loadCompiledPlugin(app, manifest)
    const popoutWindow = new Window()

    try {
      await plugin.onload()
      expect(app.ribbons).toHaveLength(1)
      expect(app.settingTabs).toHaveLength(1)
      expect(app.settingTabs[0]?.icon).toBe('cabinet')
      const ribbon = app.ribbons[0]
      if (!ribbon) throw new Error('Expected ribbon icon registration')

      expect(ribbon.icon).toBe('cabinet')
      expect(obsidianStub.registeredIcons.get(ribbon.icon)).toContain('<path')

      ribbon.el.click()
      await waitFor(() => {
        expect(plugin.getOpenWorkbenchCount()).toBe(1)
      })

      const command = app.commands.get('open-workbench')
      expect(command).toBeDefined()
      command?.callback?.()
      await waitFor(() => {
        expect(plugin.getOpenWorkbenchCount()).toBe(1)
      })

      const firstLeaf = app.workspace.getLeavesOfType('cabinet-workbench')[0]
      if (!firstLeaf) throw new Error('Expected first workbench leaf')

      const secondLeaf = app.workspace.getLeaf('tab')
      await secondLeaf.setViewState({ type: 'cabinet-workbench', active: true })
      expect(plugin.getOpenWorkbenchCount()).toBe(2)
      expect(document.body.querySelectorAll('.cb-portal-root')).toHaveLength(2)

      const firstView = firstLeaf.view
      if (!firstView) throw new Error('Expected first leaf view')
      expect(firstView.contentEl.classList.contains('cb-view-content')).toBe(true)

      const secondView = secondLeaf.view
      if (!secondView) throw new Error('Expected second leaf view')
      expect(secondView.contentEl.classList.contains('cb-view-content')).toBe(true)

      await waitFor(() => {
        expect(firstView.contentEl.textContent).toContain('Storage directory status')
        expect(firstView.contentEl.textContent).toContain('New directory')
      })

      firstView.contentEl.triggerWindowMigrated(popoutWindow)

      expect(plugin.getOpenWorkbenchCount()).toBe(2)
      expect(firstView.contentEl.classList.contains('cb-view-content')).toBe(true)
      expect(popoutWindow.document.body.querySelectorAll('.cb-portal-root')).toHaveLength(1)
      expect(document.body.querySelectorAll('.cb-portal-root')).toHaveLength(1)

      await waitFor(() => {
        expect(firstView.contentEl.textContent).toContain('Cabinet')
        expect(firstView.contentEl.textContent).not.toContain('Pop-out window')
      })

      await firstLeaf.detach()
      expect(plugin.getOpenWorkbenchCount()).toBe(1)
      expect(firstView.contentEl.classList.contains('cb-view-content')).toBe(false)
      expect(secondView.contentEl.classList.contains('cb-view-content')).toBe(true)
      expect(popoutWindow.document.body.querySelectorAll('.cb-portal-root')).toHaveLength(0)
      expect(document.body.querySelectorAll('.cb-portal-root')).toHaveLength(1)

      await secondLeaf.detach()
      expect(plugin.getOpenWorkbenchCount()).toBe(0)
      expect(secondView.contentEl.classList.contains('cb-view-content')).toBe(false)
      expect(document.body.querySelectorAll('.cb-portal-root')).toHaveLength(0)

      const thirdLeaf = app.workspace.getLeaf('tab')
      await thirdLeaf.setViewState({ type: 'cabinet-workbench', active: true })
      const thirdView = thirdLeaf.view
      if (!thirdView) throw new Error('Expected third leaf view')
      expect(thirdView.contentEl.classList.contains('cb-view-content')).toBe(true)

      // Check Cabinet's own cleanup before the host detaches the remaining leaf.
      plugin.onunload()
      expect(thirdView.contentEl.classList.contains('cb-view-content')).toBe(false)
      expect(plugin.getOpenWorkbenchCount()).toBe(0)
      expect(document.body.querySelectorAll('.cb-portal-root')).toHaveLength(0)
      plugin.unload()
      expect(app.workspace.getLeavesOfType('cabinet-workbench')).toHaveLength(0)
      expect(app.workspace.getRegisteredViewTypes()).toEqual([])
      expect(app.commands.size).toBe(0)
      expect(app.ribbons).toHaveLength(0)
      expect(app.settingTabs).toHaveLength(0)
      expect(offref.mock.calls.map(([ref]) => ref.event).toSorted()).toEqual([
        'create',
        'delete',
        'modify',
        'rename'
      ])
      for (const read of reads) expect(read).not.toHaveBeenCalled()
      expect(app.vaultWrites).toEqual([])
    } finally {
      offref.mockRestore()
      for (const read of reads) read.mockRestore()
      plugin.unload()
      obsidianStub.resetStubLanguage()
      await popoutWindow.happyDOM.close()
      document.body.replaceChildren()
    }
  })

  it('switches compiled bundle command name and ribbon aria-label cleanly between zh and en without leaking duplicates', async () => {
    document.body.replaceChildren()
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    obsidianStub.setStubLanguage('zh')
    const manifest = readJsonRecord(bundleFile('manifest.json'))
    const app = obsidianStub.createInMemoryApp({
      initialData: { activeDirectory: 'Cabinet', knownVaultKeys: {} }
    })
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      kdfIterations: TEST_KDF_ITERATIONS
    })
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }
    const plugin = loadCompiledPlugin(app, manifest)

    try {
      await plugin.onload()
      await waitFor(() => {
        expect(plugin.store.getState().status).toBe('ready')
      })

      expect(app.commands.size).toBe(1)
      expect(app.ribbons).toHaveLength(1)
      expect(app.commands.get('open-workbench')?.name).toBe(zhCNLocale.commands.openWorkbench)
      expect(app.ribbons[0]?.el.getAttribute('aria-label')).toBe(zhCNLocale.commands.openWorkbench)

      const switchResult = await plugin.updateDirectoryLanguage('en')
      expect(switchResult).toEqual({ ok: true, language: 'en' })
      await waitFor(() => {
        expect(app.commands.get('open-workbench')?.name).toBe('Open Cabinet')
        expect(app.ribbons[0]?.el.getAttribute('aria-label')).toBe('Open Cabinet')
      })
      expect(app.commands.size).toBe(1)
      expect(app.ribbons).toHaveLength(1)
      expect(consoleErrorSpy).not.toHaveBeenCalled()
    } finally {
      plugin.unload()
      obsidianStub.resetStubLanguage()
      consoleErrorSpy.mockRestore()
      document.body.replaceChildren()
    }
  })

  it('preserves viewVerified on popout migration while bumping blurCounter, and invalidates viewVerified on last-workbench close', async () => {
    document.body.replaceChildren()
    const manifest = readJsonRecord(bundleFile('manifest.json'))
    const app = obsidianStub.createInMemoryApp({
      initialData: { activeDirectory: 'Cabinet', knownVaultKeys: {} }
    })
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    await io.process(
      'Cabinet/_config/settings.json',
      () => `${JSON.stringify({ version: 1, language: 'en', requireSystemAuth: true }, null, 2)}\n`
    )
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const plugin = loadCompiledPlugin(app, manifest)
    const popoutWindow = new Window()

    try {
      await plugin.onload()
      await waitFor(() => {
        expect(plugin.store.getState().status).toBe('ready')
        expect(plugin.store.getState().deviceAuthorized).toBe(true)
      })

      const access = await plugin.protection.ensureViewAccess(
        {
          getCapability: () =>
            Promise.resolve({
              supported: true,
              platform: 'darwin',
              reason: 'available',
              biometryType: 'touch-id'
            }),
          authenticate: () => Promise.resolve({ ok: true })
        },
        'view-secret'
      )
      expect(access).toEqual({ ok: true })
      expect(plugin.store.getState().viewVerified).toBe(true)

      const firstLeaf = app.workspace.getLeaf('tab')
      const secondLeaf = app.workspace.getLeaf('tab')
      await firstLeaf.setViewState({ type: 'cabinet-workbench', active: true })
      await secondLeaf.setViewState({ type: 'cabinet-workbench', active: true })
      expect(plugin.getOpenWorkbenchCount()).toBe(2)

      const firstView = firstLeaf.view
      if (!firstView) throw new Error('Expected first leaf view')
      const blurBefore = plugin.store.getState().blurCounter

      // Migrating pane to popout preserves viewVerified and bumps blurCounter
      firstView.contentEl.triggerWindowMigrated(popoutWindow)
      expect(plugin.store.getState().viewVerified).toBe(true)
      expect(plugin.store.getState().deviceAuthorized).toBe(true)
      expect(plugin.store.getState().blurCounter).toBeGreaterThan(blurBefore)

      // Closing one of two panes keeps viewVerified
      await firstLeaf.detach()
      expect(plugin.getOpenWorkbenchCount()).toBe(1)
      expect(plugin.store.getState().viewVerified).toBe(true)
      expect(plugin.store.getState().deviceAuthorized).toBe(true)

      // Closing the last pane invalidates viewVerified while keeping deviceAuthorized
      await secondLeaf.detach()
      expect(plugin.getOpenWorkbenchCount()).toBe(0)
      expect(plugin.store.getState().viewVerified).toBe(false)
      expect(plugin.store.getState().deviceAuthorized).toBe(true)
    } finally {
      plugin.unload()
      await popoutWindow.happyDOM.close()
      document.body.replaceChildren()
    }
  })

  it('keeps the component registry out of the offline runtime', () => {
    const componentsJson = readJsonRecord(path.join(ROOT_DIR, 'components.json'))
    const registries = componentsJson.registries
    if (!isRecord(registries)) throw new Error('Expected registries in components.json')
    expect(registries['@animate-ui']).toBe('https://animate-ui.com/r/{name}.json')
    expect(fs.readFileSync(bundleFile('main.js'), 'utf8')).not.toContain('animate-ui.com/r/')
  })
})
