export const registeredIcons = new Map<string, string>()

export function addIcon(iconId: string, svgContent: string): void {
  registeredIcons.set(iconId, svgContent)
}

function normalizeKeyPath(raw: string): string {
  const cleaned = raw
    .replaceAll('\\', '/')
    .replaceAll(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '')
  return cleaned === '.' ? '' : cleaned
}

function parentDirOf(filePath: string): string {
  const idx = filePath.lastIndexOf('/')
  return idx === -1 ? '' : filePath.slice(0, idx)
}

function basenameOf(filePath: string): string {
  const idx = filePath.lastIndexOf('/')
  return idx === -1 ? filePath : filePath.slice(idx + 1)
}

export interface FileStats {
  ctime: number
  mtime: number
  size: number
}

export abstract class TAbstractFile {
  path: string
  name: string
  parent: TFolder | null = null

  constructor(path: string) {
    this.path = normalizeKeyPath(path)
    this.name = basenameOf(this.path)
  }
}

export class TFile extends TAbstractFile {
  stat: FileStats
  basename: string
  extension: string

  constructor(path: string, stat?: Partial<FileStats>) {
    super(path)
    const dot = this.name.lastIndexOf('.')
    this.basename = dot > 0 ? this.name.slice(0, dot) : this.name
    this.extension = dot > 0 ? this.name.slice(dot + 1) : ''
    const now = Date.now()
    this.stat = {
      ctime: stat?.ctime ?? now,
      mtime: stat?.mtime ?? now,
      size: stat?.size ?? 0
    }
  }
}

export class TFolder extends TAbstractFile {
  children: TAbstractFile[] = []

  isRoot(): boolean {
    return this.path.length === 0
  }
}

export interface EventRef {
  readonly event: string
  readonly callback: (...args: unknown[]) => unknown
}

class Events {
  private readonly listeners = new Map<string, Set<EventRef>>()

  on(name: string, callback: (...args: unknown[]) => unknown): EventRef {
    const ref: EventRef = { event: name, callback }
    let set = this.listeners.get(name)
    if (!set) {
      set = new Set()
      this.listeners.set(name, set)
    }
    set.add(ref)
    return ref
  }

  offref(ref: EventRef): void {
    this.listeners.get(ref.event)?.delete(ref)
  }

  trigger(name: string, ...args: unknown[]): void {
    const set = this.listeners.get(name)
    if (!set) return
    for (const ref of Array.from(set)) {
      Reflect.apply(ref.callback, undefined, args)
    }
  }
}

const SECRET_ID_PATTERN = /^[a-z0-9-]+$/

export class SecretStorage extends Events {
  private readonly secrets = new Map<string, string>()

  setSecret(id: string, secret: string): void {
    if (!SECRET_ID_PATTERN.test(id)) {
      throw new Error(`Invalid SecretStorage id "${id}": expected /^[a-z0-9-]+$/`)
    }
    this.secrets.set(id, secret)
    this.trigger('secret-changed', id)
  }

  getSecret(id: string): string | null {
    return this.secrets.get(id) ?? null
  }

  listSecrets(): string[] {
    return [...this.secrets.keys()]
  }
}

export function createStubSecretStorage(): SecretStorage {
  return new SecretStorage()
}

export interface StubViewState {
  type: string
  active?: boolean
}

interface StubWindowLike {
  readonly document: {
    readonly adoptNode?: unknown
  }
}

type StubWindowMigratedCallback = (win: Window) => void

export interface StubContentEl extends HTMLDivElement {
  empty: () => void
  addClass: (...classes: string[]) => void
  removeClass: (...classes: string[]) => void
  onWindowMigrated: (callback: StubWindowMigratedCallback) => () => void
  triggerWindowMigrated: (win: StubWindowLike) => void
  getMigratedListenerCount: () => number
}

export interface StubCommand {
  id: string
  name: string
  callback?: () => unknown
}

interface StubRibbonEntry {
  icon: string
  title: string
  el: HTMLDivElement
  callback: (evt: MouseEvent) => unknown
}

export interface StubKeymapHandler {
  readonly modifiers: readonly string[] | null
  readonly key: string | null
  readonly func: (evt: KeyboardEvent, ctx: unknown) => unknown
  readonly scope: Scope
}

export class Scope {
  readonly parent?: Scope
  readonly keys: StubKeymapHandler[] = []

  constructor(parent?: Scope) {
    this.parent = parent
  }

  register(
    modifiers: readonly string[] | null,
    key: string | null,
    func: (evt: KeyboardEvent, ctx: unknown) => unknown
  ): StubKeymapHandler {
    const entry: StubKeymapHandler = {
      modifiers,
      key,
      func,
      scope: this
    }
    this.keys.push(entry)
    return entry
  }

  unregister(handler: StubKeymapHandler): void {
    const index = this.keys.indexOf(handler)
    if (index !== -1) this.keys.splice(index, 1)
  }
}

let stubHostLanguage = 'en'

export function getLanguage(): string {
  return stubHostLanguage
}

export function setStubLanguage(lang: string): void {
  stubHostLanguage = lang
}

export function resetStubLanguage(): void {
  stubHostLanguage = 'en'
}

export function setTooltip(el: HTMLElement, tooltip: string): void {
  el.setAttribute('aria-label', tooltip)
}

function createStubContentEl(ownerDoc: Document = document): StubContentEl {
  const base = ownerDoc.createElement('div')
  const listeners = new Set<StubWindowMigratedCallback>()

  return Object.assign(base, {
    empty(): void {
      base.replaceChildren()
    },
    addClass(...classes: string[]): void {
      for (const cls of classes) {
        if (cls.length > 0) base.classList.add(cls)
      }
    },
    removeClass(...classes: string[]): void {
      for (const cls of classes) {
        if (cls.length > 0) base.classList.remove(cls)
      }
    },
    onWindowMigrated(callback: StubWindowMigratedCallback): () => void {
      listeners.add(callback)
      return () => {
        listeners.delete(callback)
      }
    },
    triggerWindowMigrated(win: StubWindowLike): void {
      if (win.document !== base.ownerDocument && typeof win.document.adoptNode === 'function') {
        Reflect.apply(win.document.adoptNode, win.document, [base])
      }
      for (const listener of listeners) {
        Reflect.apply(listener, undefined, [win])
      }
    },
    getMigratedListenerCount(): number {
      return listeners.size
    }
  })
}

export class ItemView {
  readonly leaf: WorkspaceLeaf
  readonly app: MockApp
  readonly containerEl: HTMLDivElement
  readonly contentEl: StubContentEl

  constructor(leaf: WorkspaceLeaf) {
    this.leaf = leaf
    this.app = leaf.app
    this.containerEl = document.createElement('div')
    this.contentEl = createStubContentEl(document)
    this.containerEl.append(document.createElement('div'), this.contentEl)
  }

  getViewType(): string {
    return ''
  }

  getDisplayText(): string {
    return ''
  }

  getIcon(): string {
    return ''
  }

  onOpen(): Promise<void> {
    return Promise.resolve()
  }

  onClose(): Promise<void> {
    return Promise.resolve()
  }
}

export type ViewFactory = (leaf: WorkspaceLeaf) => ItemView

export class WorkspaceLeaf {
  readonly app: MockApp
  view: ItemView | null = null
  viewState: StubViewState | null = null

  constructor(app: MockApp) {
    this.app = app
  }

  async setViewState(state: StubViewState): Promise<void> {
    const factory = this.app.workspace.getViewFactory(state.type)
    if (!factory) {
      throw new Error(`No registered view factory for type "${state.type}"`)
    }
    if (this.view) {
      await this.view.onClose()
      this.view = null
    }
    const nextView = factory(this)
    this.view = nextView
    this.viewState = state
    this.app.workspace.trackLeaf(this)
    await nextView.onOpen()
  }

  async detach(): Promise<void> {
    const currentView = this.view
    this.view = null
    this.viewState = null
    this.app.workspace.untrackLeaf(this)
    if (currentView) {
      await currentView.onClose()
    }
  }

  openFile(file: TFile): Promise<void> {
    this.app.workspace.openedFiles.push(file)
    return Promise.resolve()
  }
}

class MockWorkspace {
  private readonly app: MockApp
  private readonly factories = new Map<string, ViewFactory>()
  private readonly leaves: WorkspaceLeaf[] = []
  readonly revealedLeaves: WorkspaceLeaf[] = []
  readonly openedFiles: TFile[] = []
  readonly openedLinks: string[] = []

  constructor(app: MockApp) {
    this.app = app
  }

  registerView(viewType: string, factory: ViewFactory): () => void {
    this.factories.set(viewType, factory)
    return () => {
      if (this.factories.get(viewType) !== factory) return
      this.factories.delete(viewType)
      for (const leaf of this.getLeavesOfType(viewType)) void leaf.detach()
    }
  }

  getViewFactory(viewType: string): ViewFactory | undefined {
    return this.factories.get(viewType)
  }

  getRegisteredViewTypes(): string[] {
    return [...this.factories.keys()]
  }

  trackLeaf(leaf: WorkspaceLeaf): void {
    if (!this.leaves.includes(leaf)) this.leaves.push(leaf)
  }

  untrackLeaf(leaf: WorkspaceLeaf): void {
    const index = this.leaves.indexOf(leaf)
    if (index !== -1) this.leaves.splice(index, 1)
  }

  getLeavesOfType(viewType: string): WorkspaceLeaf[] {
    return this.leaves.filter((leaf) => leaf.view?.getViewType() === viewType)
  }

  getLeaf(_newLeaf?: boolean | 'tab' | 'split' | 'window'): WorkspaceLeaf {
    const leaf = new WorkspaceLeaf(this.app)
    this.trackLeaf(leaf)
    return leaf
  }

  revealLeaf(leaf: WorkspaceLeaf): Promise<void> {
    this.revealedLeaves.push(leaf)
    return Promise.resolve()
  }

  openLinkText(linktext: string): Promise<void> {
    this.openedLinks.push(linktext)
    return Promise.resolve()
  }
}

interface StubSettingApi {
  open: () => void
  openTabById: (id: string) => void
}

export interface MockVaultAdapter {
  exists: (normalizedPath: string) => Promise<boolean>
  list: (normalizedPath: string) => Promise<{ files: string[]; folders: string[] }>
  read: (normalizedPath: string) => Promise<string>
  readBinary: (normalizedPath: string) => Promise<ArrayBuffer>
  stat: (
    normalizedPath: string
  ) => Promise<{ type: 'file' | 'folder'; ctime: number; mtime: number; size: number } | null>
  write: (normalizedPath: string, data: string) => Promise<void>
  writeBinary: (normalizedPath: string, data: ArrayBuffer) => Promise<void>
  process: (normalizedPath: string, fn: (data: string) => string) => Promise<string>
  mkdir: (normalizedPath: string) => Promise<void>
  remove: (normalizedPath: string) => Promise<void>
  rename: (normalizedPath: string, newPath: string) => Promise<void>
}

interface StubVault {
  getAbstractFileByPath: (path: string) => TAbstractFile | null
  read: (file: TFile) => Promise<string>
  create: (path: string, data: string) => Promise<TFile>
  modify: (file: TFile, data: string) => Promise<void>
  process: (file: TFile, fn: (data: string) => string) => Promise<string>
  delete: (file: TAbstractFile) => Promise<void>
  rename: (file: TAbstractFile, newPath: string) => Promise<void>
  createFolder: (path: string) => Promise<TFolder>
  on: (name: string, callback: (...args: unknown[]) => unknown) => EventRef
  offref: (ref: EventRef) => void
  adapter: MockVaultAdapter
}

interface MockVault extends StubVault {
  create: (path: string, data: string) => Promise<never>
  modify: (file: TFile, data: string) => Promise<never>
  process: (file: TFile, fn: (data: string) => string) => Promise<never>
  delete: (file: TAbstractFile) => Promise<never>
  rename: (file: TAbstractFile, newPath: string) => Promise<never>
  createFolder: (path: string) => Promise<never>
  adapter: MockVaultAdapter & {
    write: (normalizedPath: string, data: string) => Promise<never>
    writeBinary: (normalizedPath: string, data: ArrayBuffer) => Promise<never>
    process: (normalizedPath: string, fn: (data: string) => string) => Promise<never>
    mkdir: (normalizedPath: string) => Promise<never>
    remove: (normalizedPath: string) => Promise<never>
    rename: (normalizedPath: string, newPath: string) => Promise<never>
  }
}

interface StubKeymap {
  readonly scopes: Scope[]
  pushScope: (scope: Scope) => void
  popScope: (scope: Scope) => void
}

function createStubKeymap(): StubKeymap {
  const scopes: Scope[] = []
  return {
    scopes,
    pushScope(scope: Scope): void {
      scopes.push(scope)
    },
    popScope(scope: Scope): void {
      const idx = scopes.lastIndexOf(scope)
      if (idx !== -1) scopes.splice(idx, 1)
    }
  }
}

export interface MockApp {
  readonly scope: Scope
  readonly keymap?: StubKeymap
  readonly workspace: MockWorkspace
  readonly vault: StubVault
  readonly vaultWrites: string[]
  readonly commands: Map<string, StubCommand>
  readonly ribbons: StubRibbonEntry[]
  readonly settingTabs: PluginSettingTab[]
  readonly contentEl: StubContentEl
  readonly secretStorage?: SecretStorage
  readonly setting?: StubSettingApi
  initialData: unknown
}

export interface MockAppOptions {
  readonly vault?: InMemoryVault
  readonly secretStorage?: SecretStorage
  readonly setting?: StubSettingApi
  readonly initialData?: unknown
}

interface StoredFileEntry {
  content: string
  ctime: number
  mtime: number
}

interface StoredBinaryEntry {
  bytes: Uint8Array
  ctime: number
  mtime: number
}

export class InMemoryVault extends Events implements StubVault {
  private readonly files = new Map<string, StoredFileEntry>()
  private readonly binaryFiles = new Map<string, StoredBinaryEntry>()
  private readonly folders = new Set<string>()
  private readonly fileObjects = new Map<string, TFile>()
  private readonly folderObjects = new Map<string, TFolder>()
  private clock = 1_700_000_000_000
  readonly writes: string[] = []
  readonly reads: string[] = []
  onRead: ((path: string, run: () => Promise<string>) => Promise<string>) | null = null
  onProcess: ((path: string, run: () => Promise<string>) => Promise<string>) | null = null
  readonly adapter: MockVaultAdapter

  constructor(initialFiles?: Readonly<Record<string, string>>, initialFolders?: readonly string[]) {
    super()
    this.folders.add('')
    this.folderObjects.set('', new TFolder(''))

    if (initialFolders) {
      for (const folder of initialFolders) {
        this.ensureFolderTree(normalizeKeyPath(folder))
      }
    }
    if (initialFiles) {
      for (const [rawPath, content] of Object.entries(initialFiles)) {
        this.setExternalFile(rawPath, content)
      }
    }

    this.adapter = {
      exists: (normalizedPath: string): Promise<boolean> => {
        const key = normalizeKeyPath(normalizedPath)
        return Promise.resolve(
          this.files.has(key) || this.binaryFiles.has(key) || this.folders.has(key)
        )
      },
      list: (normalizedPath: string): Promise<{ files: string[]; folders: string[] }> => {
        const dir = normalizeKeyPath(normalizedPath)
        if (!this.folders.has(dir)) {
          return Promise.reject(new Error(`ENOENT: directory not found "${dir}"`))
        }
        const prefix = dir.length > 0 ? `${dir}/` : ''
        const childFiles: string[] = []
        const childFolders = new Set<string>()

        for (const filePath of [...this.files.keys(), ...this.binaryFiles.keys()]) {
          if (!filePath.startsWith(prefix)) continue
          const rest = filePath.slice(prefix.length)
          if (rest.length === 0) continue
          const slash = rest.indexOf('/')
          if (slash === -1) {
            if (!childFiles.includes(filePath)) childFiles.push(filePath)
          } else {
            childFolders.add(`${prefix}${rest.slice(0, slash)}`)
          }
        }
        for (const folderPath of this.folders) {
          if (folderPath.length === 0 || folderPath === dir) continue
          if (!folderPath.startsWith(prefix)) continue
          const rest = folderPath.slice(prefix.length)
          const slash = rest.indexOf('/')
          if (slash === -1) {
            childFolders.add(folderPath)
          } else {
            childFolders.add(`${prefix}${rest.slice(0, slash)}`)
          }
        }

        return Promise.resolve({
          files: childFiles.toSorted(),
          folders: [...childFolders].toSorted()
        })
      },
      read: (normalizedPath: string): Promise<string> => {
        const key = normalizeKeyPath(normalizedPath)
        this.reads.push(key)
        const run = (): Promise<string> => {
          const entry = this.files.get(key)
          if (!entry) {
            return Promise.reject(new Error(`ENOENT: file not found "${key}"`))
          }
          return Promise.resolve(entry.content)
        }
        return this.onRead ? this.onRead(key, run) : run()
      },
      readBinary: (normalizedPath: string): Promise<ArrayBuffer> => {
        const key = normalizeKeyPath(normalizedPath)
        this.reads.push(key)
        const entry = this.binaryFiles.get(key)
        if (!entry) {
          return Promise.reject(new Error(`ENOENT: binary file not found "${key}"`))
        }
        const copy = new Uint8Array(entry.bytes.byteLength)
        copy.set(entry.bytes)
        return Promise.resolve(copy.buffer)
      },
      stat: (
        normalizedPath: string
      ): Promise<{
        type: 'file' | 'folder'
        ctime: number
        mtime: number
        size: number
      } | null> => {
        const key = normalizeKeyPath(normalizedPath)
        const fileEntry = this.files.get(key)
        if (fileEntry) {
          return Promise.resolve({
            type: 'file',
            ctime: fileEntry.ctime,
            mtime: fileEntry.mtime,
            size: new TextEncoder().encode(fileEntry.content).byteLength
          })
        }
        const binEntry = this.binaryFiles.get(key)
        if (binEntry) {
          return Promise.resolve({
            type: 'file',
            ctime: binEntry.ctime,
            mtime: binEntry.mtime,
            size: binEntry.bytes.byteLength
          })
        }
        if (this.folders.has(key)) {
          return Promise.resolve({ type: 'folder', ctime: this.clock, mtime: this.clock, size: 0 })
        }
        return Promise.resolve(null)
      },
      write: (normalizedPath: string, data: string): Promise<void> => {
        const key = normalizeKeyPath(normalizedPath)
        const existed = this.files.has(key)
        this.writes.push(`adapter.write(${key})`)
        const file = this.putFile(key, data)
        this.emit(existed ? 'modify' : 'create', file)
        return Promise.resolve()
      },
      writeBinary: (normalizedPath: string, data: ArrayBuffer): Promise<void> => {
        const key = normalizeKeyPath(normalizedPath)
        const existed = this.binaryFiles.has(key)
        this.writes.push(`adapter.writeBinary(${key})`)
        this.ensureFolderTree(parentDirOf(key))
        const now = this.nextTimestamp()
        const prev = this.binaryFiles.get(key)
        const copy = new Uint8Array(data.byteLength)
        copy.set(new Uint8Array(data))
        this.binaryFiles.set(key, { bytes: copy, ctime: prev?.ctime ?? now, mtime: now })
        const file =
          this.fileObjects.get(key) ??
          new TFile(key, { ctime: now, mtime: now, size: copy.byteLength })
        this.emit(existed ? 'modify' : 'create', file)
        return Promise.resolve()
      },
      process: (normalizedPath: string, fn: (data: string) => string): Promise<string> => {
        const key = normalizeKeyPath(normalizedPath)
        const entry = this.files.get(key)
        if (!entry) {
          return Promise.reject(new Error(`ENOENT: file not found "${key}"`))
        }
        this.reads.push(key)
        const next = fn(entry.content)
        this.writes.push(`adapter.process(${key})`)
        const updated = this.putFile(key, next)
        this.emit('modify', updated)
        return Promise.resolve(next)
      },
      mkdir: (normalizedPath: string): Promise<void> => {
        const key = normalizeKeyPath(normalizedPath)
        this.writes.push(`adapter.mkdir(${key})`)
        this.ensureFolderTree(key)
        return Promise.resolve()
      },
      remove: (normalizedPath: string): Promise<void> => {
        const key = normalizeKeyPath(normalizedPath)
        this.writes.push(`adapter.remove(${key})`)
        const existing = this.fileObjects.get(key)
        this.files.delete(key)
        this.binaryFiles.delete(key)
        this.fileObjects.delete(key)
        this.detachFromParent(existing)
        if (existing) this.emit('delete', existing)
        return Promise.resolve()
      },
      rename: (normalizedPath: string, newPath: string): Promise<void> => {
        const from = normalizeKeyPath(normalizedPath)
        const to = normalizeKeyPath(newPath)
        this.writes.push(`adapter.rename(${from}->${to})`)
        const entry = this.files.get(from)
        if (!entry) {
          return Promise.reject(new Error(`ENOENT: cannot rename missing "${from}"`))
        }
        const oldFile = this.fileObjects.get(from)
        this.files.delete(from)
        this.fileObjects.delete(from)
        this.detachFromParent(oldFile)
        const newFile = this.putFile(to, entry.content)
        this.emit('rename', newFile, from)
        return Promise.resolve()
      }
    }
  }

  private nextTimestamp(): number {
    this.clock += 10
    return this.clock
  }

  private ensureFolderTree(folderPath: string): TFolder {
    if (folderPath.length === 0) {
      return this.folderObjects.get('') ?? new TFolder('')
    }
    const existing = this.folderObjects.get(folderPath)
    if (existing) return existing

    const parent = this.ensureFolderTree(parentDirOf(folderPath))
    const folder = new TFolder(folderPath)
    folder.parent = parent
    parent.children.push(folder)
    this.folders.add(folderPath)
    this.folderObjects.set(folderPath, folder)
    return folder
  }

  private detachFromParent(item: TAbstractFile | undefined): void {
    if (!item?.parent) return
    const idx = item.parent.children.indexOf(item)
    if (idx !== -1) item.parent.children.splice(idx, 1)
    item.parent = null
  }

  private putFile(key: string, content: string, explicitMtime?: number): TFile {
    const parent = this.ensureFolderTree(parentDirOf(key))
    const now = explicitMtime ?? this.nextTimestamp()
    const prev = this.files.get(key)
    const size = new TextEncoder().encode(content).byteLength
    const ctime = prev?.ctime ?? now
    this.files.set(key, { content, ctime, mtime: now })

    let file = this.fileObjects.get(key)
    if (!file) {
      file = new TFile(key, { ctime, mtime: now, size })
      file.parent = parent
      parent.children.push(file)
      this.fileObjects.set(key, file)
    } else {
      file.stat = { ctime, mtime: now, size }
    }
    return file
  }

  getAbstractFileByPath(rawPath: string): TAbstractFile | null {
    const key = normalizeKeyPath(rawPath)
    return this.fileObjects.get(key) ?? this.folderObjects.get(key) ?? null
  }

  read(file: TFile): Promise<string> {
    return this.adapter.read(file.path)
  }

  create(path: string, data: string): Promise<TFile> {
    const key = normalizeKeyPath(path)
    if (this.files.has(key)) {
      return Promise.reject(new Error(`File already exists: "${key}"`))
    }
    this.writes.push(`vault.create(${key})`)
    const file = this.putFile(key, data)
    this.emit('create', file)
    return Promise.resolve(file)
  }

  modify(file: TFile, data: string): Promise<void> {
    const key = normalizeKeyPath(file.path)
    if (!this.files.has(key)) {
      return Promise.reject(new Error(`ENOENT: file not found "${key}"`))
    }
    this.writes.push(`vault.modify(${key})`)
    const updated = this.putFile(key, data)
    this.emit('modify', updated)
    return Promise.resolve()
  }

  process(file: TFile, fn: (data: string) => string): Promise<string> {
    const key = normalizeKeyPath(file.path)
    const run = (): Promise<string> => {
      const entry = this.files.get(key)
      if (!entry) {
        return Promise.reject(new Error(`ENOENT: file not found "${key}"`))
      }
      this.reads.push(key)
      const next = fn(entry.content)
      this.writes.push(`vault.process(${key})`)
      const updated = this.putFile(key, next)
      this.emit('modify', updated)
      return Promise.resolve(next)
    }
    return this.onProcess ? this.onProcess(key, run) : run()
  }

  delete(file: TAbstractFile): Promise<void> {
    return this.adapter.remove(file.path)
  }

  rename(file: TAbstractFile, newPath: string): Promise<void> {
    return this.adapter.rename(file.path, newPath)
  }

  createFolder(path: string): Promise<TFolder> {
    const key = normalizeKeyPath(path)
    this.writes.push(`vault.createFolder(${key})`)
    const folder = this.ensureFolderTree(key)
    this.emit('create', folder)
    return Promise.resolve(folder)
  }

  setExternalFile(rawPath: string, content: string, explicitMtime?: number): TFile {
    const key = normalizeKeyPath(rawPath)
    const existed = this.files.has(key)
    const file = this.putFile(key, content, explicitMtime)
    this.emit(existed ? 'modify' : 'create', file)
    return file
  }

  deleteExternalFile(rawPath: string): void {
    const key = normalizeKeyPath(rawPath)
    const existing = this.fileObjects.get(key)
    this.files.delete(key)
    this.fileObjects.delete(key)
    this.detachFromParent(existing)
    if (existing) this.emit('delete', existing)
  }

  emit(
    name: 'create' | 'modify' | 'delete' | 'rename',
    fileOrPath: TAbstractFile | string,
    oldPath?: string
  ): void {
    const target =
      typeof fileOrPath === 'string'
        ? (this.getAbstractFileByPath(fileOrPath) ?? new TFile(fileOrPath))
        : fileOrPath
    if (name === 'rename') {
      this.trigger(name, target, oldPath ?? '')
    } else {
      this.trigger(name, target)
    }
  }

  getFileText(rawPath: string): string | null {
    return this.files.get(normalizeKeyPath(rawPath))?.content ?? null
  }

  getFiles(): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [key, entry] of this.files.entries()) {
      out[key] = entry.content
    }
    return out
  }

  getBinaryFiles(): Record<string, Uint8Array> {
    const out: Record<string, Uint8Array> = {}
    for (const [key, entry] of this.binaryFiles.entries()) {
      out[key] = Uint8Array.from(entry.bytes)
    }
    return out
  }

  setExternalBinary(rawPath: string, data: Uint8Array): void {
    const key = normalizeKeyPath(rawPath)
    this.ensureFolderTree(parentDirOf(key))
    const now = this.nextTimestamp()
    this.binaryFiles.set(key, { bytes: Uint8Array.from(data), ctime: now, mtime: now })
  }

  listAllPaths(): string[] {
    return [...new Set([...this.files.keys(), ...this.binaryFiles.keys()])].toSorted()
  }

  clearWriteLog(): void {
    this.writes.length = 0
  }
}

export function createInMemoryVault(
  initialFiles?: Readonly<Record<string, string>>,
  initialFolders?: readonly string[]
): InMemoryVault {
  return new InMemoryVault(initialFiles, initialFolders)
}

function recordForbiddenWrite(vaultWrites: string[], method: string, args: readonly unknown[]) {
  const target = typeof args[0] === 'string' ? args[0] : ''
  const entry = target.length > 0 ? `${method}(${target})` : method
  vaultWrites.push(entry)
  throw new Error(`Unexpected write to a read-only vault: ${entry}`)
}

function createReadOnlyVault(vaultWrites: string[]): MockVault {
  const vaultEvents = new Events()
  return {
    getAbstractFileByPath: () => null,
    read: (file: TFile) => Promise.reject(new Error(`ENOENT: unexpected read "${file.path}"`)),
    create: (path: string) => {
      return Promise.reject(recordForbiddenWrite(vaultWrites, 'vault.create', [path]))
    },
    modify: (file: TFile) => {
      return Promise.reject(recordForbiddenWrite(vaultWrites, 'vault.modify', [file.path]))
    },
    process: (file: TFile) => {
      return Promise.reject(recordForbiddenWrite(vaultWrites, 'vault.process', [file.path]))
    },
    delete: (file: TAbstractFile) => {
      return Promise.reject(recordForbiddenWrite(vaultWrites, 'vault.delete', [file.path]))
    },
    rename: (file: TAbstractFile, newPath: string) => {
      return Promise.reject(recordForbiddenWrite(vaultWrites, 'vault.rename', [file.path, newPath]))
    },
    createFolder: (path: string) => {
      return Promise.reject(recordForbiddenWrite(vaultWrites, 'vault.createFolder', [path]))
    },
    on: (name, callback) => vaultEvents.on(name, callback),
    offref: (ref) => {
      vaultEvents.offref(ref)
    },
    adapter: {
      exists: () => Promise.resolve(false),
      list: () => Promise.resolve({ files: [], folders: [] }),
      read: (normalizedPath: string) =>
        Promise.reject(new Error(`ENOENT: unexpected read "${normalizedPath}"`)),
      readBinary: (normalizedPath: string) =>
        Promise.reject(new Error(`ENOENT: unexpected binary read "${normalizedPath}"`)),
      stat: () => Promise.resolve(null),
      write: (normalizedPath: string) => {
        return Promise.reject(
          recordForbiddenWrite(vaultWrites, 'vault.adapter.write', [normalizedPath])
        )
      },
      writeBinary: (normalizedPath: string) => {
        return Promise.reject(
          recordForbiddenWrite(vaultWrites, 'vault.adapter.writeBinary', [normalizedPath])
        )
      },
      process: (normalizedPath: string) => {
        return Promise.reject(
          recordForbiddenWrite(vaultWrites, 'vault.adapter.process', [normalizedPath])
        )
      },
      mkdir: (normalizedPath: string) => {
        return Promise.reject(
          recordForbiddenWrite(vaultWrites, 'vault.adapter.mkdir', [normalizedPath])
        )
      },
      remove: (normalizedPath: string) => {
        return Promise.reject(
          recordForbiddenWrite(vaultWrites, 'vault.adapter.remove', [normalizedPath])
        )
      },
      rename: (normalizedPath: string, newPath: string) => {
        return Promise.reject(
          recordForbiddenWrite(vaultWrites, 'vault.adapter.rename', [normalizedPath, newPath])
        )
      }
    }
  }
}

export function createMockApp(options: MockAppOptions & { vault: InMemoryVault }): MockApp & {
  readonly vault: InMemoryVault
}
export function createMockApp(options?: MockAppOptions): MockApp
export function createMockApp(options: MockAppOptions = {}): MockApp {
  const vaultWrites = options.vault?.writes ?? []
  let workspace: MockWorkspace | undefined
  const app: MockApp = {
    scope: new Scope(),
    keymap: createStubKeymap(),
    get workspace(): MockWorkspace {
      if (!workspace) throw new Error('MockApp workspace not initialized')
      return workspace
    },
    vaultWrites,
    commands: new Map(),
    ribbons: [],
    settingTabs: [],
    contentEl: createStubContentEl(document),
    secretStorage: options.secretStorage,
    setting: options.setting,
    initialData: options.initialData,
    vault: options.vault ?? createReadOnlyVault(vaultWrites)
  }

  workspace = new MockWorkspace(app)
  return app
}

export interface InMemoryApp extends MockApp {
  readonly vault: InMemoryVault
  readonly secretStorage: SecretStorage
  readonly setting: StubSettingApi
  readonly openedSettingTabIds: string[]
}

export function createInMemoryApp(options?: {
  readonly files?: Readonly<Record<string, string>>
  readonly folders?: readonly string[]
  readonly secretStorage?: SecretStorage
  readonly initialData?: unknown
}): InMemoryApp {
  const vault = createInMemoryVault(options?.files, options?.folders)
  const secretStorage = options?.secretStorage ?? createStubSecretStorage()
  const openedSettingTabIds: string[] = []
  const settingTabs: PluginSettingTab[] = []
  const commands = new Map<string, StubCommand>()
  const ribbons: StubRibbonEntry[] = []
  const setting: StubSettingApi = {
    open: () => {},
    openTabById: (id: string) => {
      openedSettingTabIds.push(id)
    }
  }

  let workspace: MockWorkspace | undefined
  const app: InMemoryApp = {
    scope: new Scope(),
    keymap: createStubKeymap(),
    get workspace(): MockWorkspace {
      if (!workspace) throw new Error('InMemoryApp workspace not initialized')
      return workspace
    },
    vault,
    get vaultWrites(): string[] {
      return vault.writes
    },
    commands,
    ribbons,
    settingTabs,
    openedSettingTabIds,
    contentEl: createStubContentEl(document),
    secretStorage,
    setting,
    initialData: options?.initialData
  }

  workspace = new MockWorkspace(app)
  return app
}

abstract class SettingTab {
  app: MockApp
  containerEl: StubContentEl
  icon = ''

  constructor(app: MockApp) {
    this.app = app
    this.containerEl = createStubContentEl(document)
  }

  abstract display(): void

  hide(): void {}
}

export abstract class PluginSettingTab extends SettingTab {
  plugin: Plugin

  constructor(app: MockApp, plugin: Plugin) {
    super(app)
    this.plugin = plugin
  }
}

export class Plugin {
  readonly app: MockApp
  readonly manifest: Record<string, unknown>
  private readonly disposers: (() => void)[] = []
  private unloaded = false
  private storedData: unknown

  constructor(app: MockApp, manifest: Record<string, unknown>) {
    this.app = app
    this.manifest = manifest
    this.storedData = app.initialData === undefined ? null : structuredClone(app.initialData)
  }

  register(dispose: () => void): void {
    this.disposers.push(dispose)
  }

  registerEvent(ref: EventRef): void {
    this.register(() => {
      this.app.vault.offref(ref)
    })
  }

  registerView(viewType: string, factory: ViewFactory): void {
    this.register(this.app.workspace.registerView(viewType, factory))
  }

  addSettingTab(tab: PluginSettingTab): void {
    this.app.settingTabs.push(tab)
    this.register(() => {
      const index = this.app.settingTabs.indexOf(tab)
      if (index !== -1) this.app.settingTabs.splice(index, 1)
      tab.hide()
      tab.containerEl.remove()
    })
  }

  loadData(): Promise<unknown> {
    return Promise.resolve(this.storedData === null ? null : structuredClone(this.storedData))
  }

  saveData(data: unknown): Promise<void> {
    this.storedData = data === null || data === undefined ? null : structuredClone(data)
    this.app.initialData = this.storedData
    return Promise.resolve()
  }

  addRibbonIcon(icon: string, title: string, callback: (evt: MouseEvent) => unknown): HTMLElement {
    const el = document.createElement('div')
    el.setAttribute('aria-label', title)
    el.addEventListener('click', callback)
    const entry = { icon, title, el, callback }
    this.app.ribbons.push(entry)
    this.register(() => {
      el.removeEventListener('click', callback)
      el.remove()
      const index = this.app.ribbons.indexOf(entry)
      if (index !== -1) this.app.ribbons.splice(index, 1)
    })
    return el
  }

  addCommand(command: StubCommand): StubCommand {
    this.app.commands.set(command.id, command)
    this.register(() => {
      if (this.app.commands.get(command.id) === command) this.removeCommand(command.id)
    })
    return command
  }

  removeCommand(commandId: string): void {
    this.app.commands.delete(commandId)
  }

  onunload(): void {}

  unload(): void {
    if (this.unloaded) return
    this.unloaded = true
    try {
      this.onunload()
    } finally {
      for (const dispose of this.disposers.splice(0)) dispose()
    }
  }
}
