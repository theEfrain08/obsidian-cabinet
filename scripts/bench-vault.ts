import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { performance } from 'node:perf_hooks'
import { isDeepStrictEqual } from 'node:util'

import type { VaultIO } from '../src/directory.ts'
import type { ParsedRecord, SchemaConfig, ViewsConfig } from '../src/records.ts'

// obsidian only ships type definitions and src uses extensionless relative imports.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'obsidian') {
      return { url: 'data:text/javascript,export class TFile {}', shortCircuit: true }
    }
    try {
      return nextResolve(specifier, context)
    } catch (err) {
      if (specifier.startsWith('.') && !/\.[cm]?[jt]s$/.test(specifier)) {
        return nextResolve(`${specifier}.ts`, context)
      }
      throw err
    }
  }
})

const {
  applyRecordPatchInDirectory,
  createWriteQueue,
  directoryPaths,
  inspectDirectoryConfigs,
  finalizeLoadedRecords,
  inspectDataDirectory,
  loadDirectoryRecords,
  saveDirectoryViews
} = await import('../src/directory.ts')
const { createRecordMarkdown, parseRecordMarkdown } = await import('../src/markdown.ts')
const { buildStarterPresetConfigs } = await import('../src/presets.ts')
const { createVaultKeyBundle, wipeBytes } = await import('../src/protection.ts')
const {
  buildSearchIndexEntry,
  matchesSearchQuery,
  resolveTemplateFields,
  SCHEMA_FORMAT,
  SCHEMA_VERSION
} = await import('../src/records.ts')
const { createCabinetStore } = await import('../src/store.ts')
const {
  compareRecordsByField,
  resolveActiveTableModel,
  sortRecordsBySpecs,
  updateViewTableLayout
} = await import('../src/views.ts')

const LOGIN_COUNT = 2000
const EMAIL_COUNT = 1050
const ACCESS_KEY_COUNT = 2000
const TOTAL_RECORDS = LOGIN_COUNT + EMAIL_COUNT + ACCESS_KEY_COUNT
const PLATFORMS = ['Aliyun', 'Tencent Cloud', 'AWS', 'Cloudflare', 'GitHub', 'OpenAI'] as const
const ENVS = ['Production', 'Staging', 'Development'] as const
const BENCH_KEY_ITERATIONS = 100_000

function createLcg(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (1_664_525 * state + 1_013_904_223) >>> 0
    return state / 0x1_0000_0000
  }
}

function deterministicBytes(rng: () => number, len: number): Uint8Array {
  const out = new Uint8Array(len)
  for (let i = 0; i < len; i += 1) {
    out[i] = Math.floor(rng() * 256)
  }
  return out
}

interface BenchMemoryVault {
  readonly io: VaultIO
  readonly counters: { reads: number; stats: number; lists: number; writes: number }
  resetCounters: () => void
  seedText: (path: string, content: string) => void
  removeExternal: (path: string) => void
}

function createBenchVault(): BenchMemoryVault {
  const files = new Map<string, { content: string; mtime: number }>()
  const folders = new Set<string>([
    '',
    'Cabinet',
    'Cabinet/_config',
    'Cabinet/_config/icons',
    'Cabinet/records'
  ])
  const counters = { reads: 0, stats: 0, lists: 0, writes: 0 }
  let clock = 1_700_000_000_000

  const io: VaultIO = {
    exists: (p) => Promise.resolve(files.has(p) || folders.has(p)),
    list: (dir) => {
      counters.lists += 1
      const prefix = dir.length > 0 ? `${dir}/` : ''
      const childFiles: string[] = []
      const childFolders = new Set<string>()
      for (const filePath of files.keys()) {
        if (!filePath.startsWith(prefix)) continue
        const rest = filePath.slice(prefix.length)
        if (!rest.includes('/')) childFiles.push(filePath)
      }
      for (const folderPath of folders) {
        if (folderPath === dir || !folderPath.startsWith(prefix)) continue
        const rest = folderPath.slice(prefix.length)
        if (!rest.includes('/')) childFolders.add(folderPath)
      }
      return Promise.resolve({ files: childFiles, folders: [...childFolders] })
    },
    read: (p) => {
      counters.reads += 1
      const entry = files.get(p)
      if (!entry) return Promise.reject(new Error(`ENOENT: ${p}`))
      return Promise.resolve(entry.content)
    },
    readBinary: () => Promise.reject(new Error('No binary assets in benchmark')),
    stat: (p) => {
      counters.stats += 1
      const entry = files.get(p)
      if (entry) {
        return Promise.resolve({
          type: 'file',
          ctime: entry.mtime,
          mtime: entry.mtime,
          size: Buffer.byteLength(entry.content, 'utf8')
        })
      }
      if (folders.has(p)) {
        return Promise.resolve({ type: 'folder', ctime: clock, mtime: clock, size: 0 })
      }
      return Promise.resolve(null)
    },
    create: (p, content) => {
      if (files.has(p)) return Promise.reject(new Error(`EEXIST: ${p}`))
      counters.writes += 1
      clock += 1
      files.set(p, { content, mtime: clock })
      return Promise.resolve()
    },
    writeBinary: () => {
      counters.writes += 1
      return Promise.reject(new Error('No binary assets in benchmark'))
    },
    process: (p, fn) => {
      counters.reads += 1
      const entry = files.get(p)
      if (!entry) return Promise.reject(new Error(`ENOENT: ${p}`))
      const next = fn(entry.content)
      counters.writes += 1
      clock += 1
      files.set(p, { content: next, mtime: clock })
      return Promise.resolve(next)
    },
    mkdir: (p) => {
      counters.writes += 1
      folders.add(p)
      return Promise.resolve()
    },
    remove: (p) => {
      counters.writes += 1
      files.delete(p)
      return Promise.resolve()
    }
  }

  return {
    io,
    counters,
    resetCounters: () => {
      counters.reads = 0
      counters.stats = 0
      counters.lists = 0
      counters.writes = 0
    },
    seedText: (p, content) => {
      clock += 1
      files.set(p, { content, mtime: clock })
    },
    removeExternal: (p) => {
      files.delete(p)
    }
  }
}

function percentile(samples: readonly number[], p: number): number {
  const sorted = samples.toSorted((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
  return sorted[idx] ?? 0
}

function formatStats(samples: readonly number[]): string {
  const min = Math.min(...samples)
  const median = percentile(samples, 50)
  const p95 = percentile(samples, 95)
  const max = Math.max(...samples)
  return `n=${samples.length} min=${min.toFixed(2)}ms median=${median.toFixed(2)}ms p95=${p95.toFixed(2)}ms max=${max.toFixed(2)}ms`
}

async function seedVault(bench: BenchMemoryVault): Promise<{
  readonly schema: SchemaConfig
  readonly views: ViewsConfig
  readonly sampleRecordPath: string
  readonly keyId: string
}> {
  const starter = buildStarterPresetConfigs('en')
  const schema: SchemaConfig = {
    ...starter.schema,
    format: SCHEMA_FORMAT,
    version: SCHEMA_VERSION
  }
  const views: ViewsConfig = starter.views
  const bundle = await createVaultKeyBundle({ kdfIterations: BENCH_KEY_ITERATIONS })
  const keyId = bundle.config.keyId
  wipeBytes(bundle.dekBytes)
  bench.seedText('Cabinet/_config/schema.json', `${JSON.stringify(schema, null, 2)}\n`)
  bench.seedText('Cabinet/_config/views.json', `${JSON.stringify(views, null, 2)}\n`)
  bench.seedText(
    'Cabinet/_config/settings.json',
    `${JSON.stringify({ version: 1, language: 'en', requireSystemAuth: false }, null, 2)}\n`
  )
  bench.seedText('Cabinet/_config/vault-key.md', bundle.markdown)

  const rng = createLcg(2026_12_25)
  const existingShortIds = new Set<string>()
  let sampleRecordPath = ''

  const addBatch = (count: number, templateId: string, indexOffset: number) => {
    for (let i = 0; i < count; i += 1) {
      const idx = indexOffset + i
      const platform = PLATFORMS[idx % PLATFORMS.length] ?? 'Aliyun'
      const env = ENVS[idx % ENVS.length] ?? 'Production'
      const withLocal = idx % 4 === 0
      const withEnc = templateId === 't_access_key' || idx % 4 === 0
      const created = createRecordMarkdown({
        schema,
        templateId,
        existingShortIds,
        randomBytes: (len) => deterministicBytes(rng, len),
        pathForShortId: (shortId) => `Cabinet/records/${shortId}.md`,
        values:
          templateId === 't_login_account'
            ? {
                f_platform: platform,
                f_name: `Account ${idx}`,
                f_username: `user_${idx}`,
                f_memo: `memo ${idx}`
              }
            : templateId === 't_email_account'
              ? {
                  f_platform: platform,
                  f_name: `Email ${idx}`,
                  f_email: `user${idx}@example.test`,
                  f_memo: `mail memo ${idx}`
                }
              : {
                  f_platform: platform,
                  f_access_id: `AK-${idx}`,
                  f_environment: [env],
                  f_due_date: `2027-${String((idx % 12) + 1).padStart(2, '0')}-15`,
                  f_memo: `key memo ${idx}`
                },
        ...(withEnc
          ? {
              encryptedValues: {
                [templateId === 't_access_key' ? 'f_secret_key' : 'f_password']:
                  `cb1:${keyId}:iv:ct${idx}`
              }
            }
          : {}),
        ...(withLocal
          ? {
              localFields: [
                {
                  id: `x_${String(idx).padStart(6, '0')}`,
                  name: 'Ticket ID',
                  kind: 'text',
                  value: `OPS-${idx}`
                }
              ]
            }
          : {})
      })
      existingShortIds.add(created.record.path.slice('Cabinet/records/'.length, -3))
      bench.seedText(created.record.path, created.content)
      if (templateId === 't_access_key' && i === 0) {
        sampleRecordPath = created.record.path
      }
    }
  }

  addBatch(LOGIN_COUNT, 't_login_account', 0)
  addBatch(EMAIL_COUNT, 't_email_account', LOGIN_COUNT)
  addBatch(ACCESS_KEY_COUNT, 't_access_key', LOGIN_COUNT + EMAIL_COUNT)

  return { schema, views, sampleRecordPath, keyId }
}

async function main(): Promise<void> {
  const bench = createBenchVault()
  const { schema, sampleRecordPath, keyId } = await seedVault(bench)

  console.info(
    `[cabinet-bench] synthetic dataset: ${TOTAL_RECORDS} records (login=${LOGIN_COUNT}, email=${EMAIL_COUNT}, accessKey=${ACCESS_KEY_COUNT})`
  )

  // 1. Startup open (single-pass inspection + load + store derivedByPath build)
  const store = createCabinetStore()
  const openSamples: number[] = []
  let openCounts = { reads: 0, stats: 0, lists: 0, writes: 0 }
  let loadedRecords: Readonly<Record<string, ParsedRecord>> = {}
  let loadedSnapshots: Awaited<ReturnType<typeof loadDirectoryRecords>>['snapshotsByPath'] = {}
  let loadedViews: ViewsConfig | undefined
  let loadedViewsRaw = ''
  let indexEntries: ReturnType<typeof buildSearchIndexEntry>[] = []
  let heapBeforeDerivedMb = 0
  let heapAfterDerivedMb = 0

  for (let run = 0; run < 5; run += 1) {
    bench.resetCounters()
    const t0 = performance.now()
    // oxlint-disable-next-line eslint/no-await-in-loop
    const inspection = await inspectDataDirectory(bench.io, 'Cabinet', {
      knownKeyId: keyId,
      minIterations: BENCH_KEY_ITERATIONS
    })
    if (inspection.kind !== 'cabinet-valid') {
      throw new Error(`Unexpected inspection result: ${inspection.kind}`)
    }
    // oxlint-disable-next-line eslint/no-await-in-loop
    const loaded = await loadDirectoryRecords(
      bench.io,
      'Cabinet',
      inspection.schema,
      inspection.vaultKey.keyId
    )
    if (run === 0) {
      heapBeforeDerivedMb = process.memoryUsage().heapUsed / (1024 * 1024)
    }
    store.getState().setDirectoryLoaded({
      directoryPath: 'Cabinet',
      schema: inspection.schema,
      schemaRaw: inspection.schemaRaw,
      views: inspection.views,
      viewsRaw: inspection.viewsRaw,
      settings: inspection.settings,
      settingsRaw: inspection.settingsRaw,
      vaultKeyMeta: { keyId: inspection.vaultKey.keyId, mtime: inspection.vaultKeyMtime },
      recordsByPath: loaded.recordsByPath,
      snapshotsByPath: loaded.snapshotsByPath,
      hasEncryptedData: loaded.hasEncryptedData
    })
    if (run === 0) {
      heapAfterDerivedMb = process.memoryUsage().heapUsed / (1024 * 1024)
    }
    indexEntries = Object.values(store.getState().derivedByPath).map((d) => d.searchEntry)
    openSamples.push(performance.now() - t0)
    assert.equal(bench.counters.writes, 0, 'Opening the directory must not write to the vault')
    assert.equal(indexEntries.length, TOTAL_RECORDS, 'Expected all records to be indexed')
    openCounts = { ...bench.counters }
    loadedRecords = loaded.recordsByPath
    loadedSnapshots = loaded.snapshotsByPath
    loadedViews = inspection.views
    loadedViewsRaw = inspection.viewsRaw ?? ''
  }
  const derivedDeltaMb = Math.max(0, heapAfterDerivedMb - heapBeforeDerivedMb)
  console.info(
    `  1. Startup open + index: ${formatStats(openSamples)} | reads=${openCounts.reads} stats=${openCounts.stats} lists=${openCounts.lists} writes=${openCounts.writes} | heap=${heapAfterDerivedMb.toFixed(1)} MB (derivedDelta≈${derivedDeltaMb.toFixed(1)} MB)`
  )

  // 2. Settings confirmDirectory equivalent (single-pass preflight reuse)
  const confirmSamples: number[] = []
  let confirmCounts = { reads: 0, stats: 0, lists: 0, writes: 0 }
  for (let run = 0; run < 5; run += 1) {
    bench.resetCounters()
    const t0 = performance.now()
    // oxlint-disable-next-line eslint/no-await-in-loop
    const preflight = await inspectDataDirectory(bench.io, 'Cabinet', {
      knownKeyId: keyId,
      minIterations: BENCH_KEY_ITERATIONS
    })
    if (preflight.kind !== 'cabinet-valid') {
      throw new Error(`Unexpected confirm preflight: ${preflight.kind}`)
    }
    // Reuses preflight inspection directly (matches main.ts confirmDirectory -> openConfiguredDirectory)
    // oxlint-disable-next-line eslint/no-await-in-loop
    const loaded = await loadDirectoryRecords(
      bench.io,
      'Cabinet',
      preflight.schema,
      preflight.vaultKey.keyId
    )
    if (loaded.versionError || loaded.unreadablePaths.length > 0) {
      throw new Error('Benchmark records must be readable in the current Cabinet format.')
    }
    confirmSamples.push(performance.now() - t0)
    assert.equal(
      bench.counters.writes,
      0,
      'Confirming an existing directory must not write to the vault'
    )
    assert.equal(Object.keys(loaded.recordsByPath).length, TOTAL_RECORDS)
    confirmCounts = { ...bench.counters }
  }
  console.info(
    `  2. Confirm existing dir (single-pass): ${formatStats(confirmSamples)} | reads=${confirmCounts.reads} stats=${confirmCounts.stats} lists=${confirmCounts.lists} writes=${confirmCounts.writes}`
  )

  // 3. Cross-field search (public + local OPS-xxxx, pre-lowercased index)
  const searchSamples: number[] = []
  let searchHits = 0
  for (let run = 0; run < 15; run += 1) {
    const t0 = performance.now()
    searchHits = indexEntries.filter((entry) => matchesSearchQuery(entry, 'Aliyun ops-')).length
    searchSamples.push(performance.now() - t0)
  }
  console.info(
    `  3. Cross-field search ("Aliyun ops-"): ${formatStats(searchSamples)} | hits=${searchHits}`
  )

  // 4. Merged Cloud table model + Schwartzian sort (4,000 rows) + exact parity check
  const cloudRecords = Object.values(loadedRecords).filter(
    (rec) => rec.templateId === 't_login_account' || rec.templateId === 't_access_key'
  )
  const refSortedAsc = cloudRecords
    .toSorted((a, b) => {
      const cmp = compareRecordsByField(schema, a, b, 'f_platform', 'asc')
      if (cmp !== 0) return cmp
      return a.path.localeCompare(b.path)
    })
    .map((r) => r.recordId)
  const fastSortedAsc = sortRecordsBySpecs(schema, cloudRecords, [
    { field: 'f_platform', direction: 'asc' }
  ]).map((r) => r.recordId)
  if (
    refSortedAsc.length !== fastSortedAsc.length ||
    refSortedAsc.some((id, idx) => id !== fastSortedAsc[idx])
  ) {
    // Compare using the exact shortId tie-breaker when paths differ
    const refByShortId = cloudRecords
      .toSorted((a, b) => {
        const cmp = compareRecordsByField(schema, a, b, 'f_platform', 'asc')
        if (cmp !== 0) return cmp
        return compareRecordsByField(schema, a, b, '__id', 'asc')
      })
      .map((r) => r.recordId)
    if (refByShortId.some((id, idx) => id !== fastSortedAsc[idx])) {
      throw new Error('Schwartzian sort order mismatch against reference pairwise comparator!')
    }
  }
  const mergeSamples: number[] = []
  for (let run = 0; run < 15; run += 1) {
    const t0 = performance.now()
    const model = resolveActiveTableModel(
      schema,
      ['t_login_account', 't_access_key'],
      true,
      loadedViews?.views.find((v) => v.id === 'v_cloud')?.merged
    )
    const sorted = sortRecordsBySpecs(schema, cloudRecords, [
      { field: 'f_platform', direction: run % 2 === 0 ? 'asc' : 'desc' }
    ])
    if (sorted.length !== cloudRecords.length || model.availableColumns.length === 0) {
      throw new Error('Unexpected merged sort output')
    }
    mergeSamples.push(performance.now() - t0)
  }
  // Confirm compiled template cache returns identical array reference in O(1)
  const tplCacheHit =
    resolveTemplateFields(schema, 't_access_key') === resolveTemplateFields(schema, 't_access_key')
  console.info(
    `  4. Merged table (${cloudRecords.length} rows) + sort: ${formatStats(mergeSamples)} | parity=ok cacheHit=${tplCacheHit}`
  )

  // 5. Single-record partial memo update + store incremental derivedByPath rebuild
  const paths = directoryPaths('Cabinet')
  const queue = createWriteQueue(async () => {
    const inspected = await inspectDirectoryConfigs(bench.io, paths)
    if (inspected.kind !== 'cabinet-valid') throw new Error('Invalid benchmark directory')
  })
  const patchSamples: number[] = []
  const storePatchSamples: number[] = []
  let currentSnap = loadedSnapshots[sampleRecordPath]
  if (!currentSnap) throw new Error('Expected sample access key snapshot')
  let patchCounts = { reads: 0, stats: 0, lists: 0, writes: 0 }
  let unchangedRefs = 0
  let rebuiltRefs = 0
  let latestMemo = ''
  for (let run = 0; run < 15; run += 1) {
    bench.resetCounters()
    const prevDerived = store.getState().derivedByPath
    latestMemo = `updated memo run ${run}`
    const t0 = performance.now()
    // oxlint-disable-next-line eslint/no-await-in-loop
    const patched = await applyRecordPatchInDirectory(
      bench.io,
      queue,
      queue.getEpoch(),
      currentSnap,
      schema,
      {
        fields: {
          f_memo: { op: 'set', value: latestMemo }
        }
      }
    )
    const tPatch = performance.now() - t0
    patchSamples.push(tPatch)
    const tStore0 = performance.now()
    store.getState().updateRecord(patched.record, patched.snapshot)
    storePatchSamples.push(tPatch + (performance.now() - tStore0))
    const nextDerived = store.getState().derivedByPath
    const rebuilt = Object.keys(prevDerived).filter((p) => prevDerived[p] !== nextDerived[p])
    assert.deepEqual(rebuilt, [sampleRecordPath], 'Only the edited record should be reindexed')
    assert.equal(Object.keys(nextDerived).length, TOTAL_RECORDS)
    assert.equal(patched.record.fields.f_memo?.value, latestMemo)
    assert.equal(bench.counters.writes, 1, 'Expected one record write')
    rebuiltRefs = rebuilt.length
    unchangedRefs = TOTAL_RECORDS - rebuiltRefs
    patchCounts = { ...bench.counters }
    currentSnap = patched.snapshot
  }
  console.info(
    `  5. Single-record memo update (including version check): ${formatStats(patchSamples)} | patch+store: ${formatStats(storePatchSamples)} | reads=${patchCounts.reads} stats=${patchCounts.stats} writes=${patchCounts.writes} | rebuilt=${rebuiltRefs} reused=${unchangedRefs}`
  )

  // 6. views.json column width save
  if (!loadedViews) throw new Error('Expected loaded views')
  const widthSamples: number[] = []
  let widthCounts = { reads: 0, stats: 0, lists: 0, writes: 0 }
  let activeViews = loadedViews
  let activeViewsRaw = loadedViewsRaw
  for (let run = 0; run < 15; run += 1) {
    bench.resetCounters()
    const nextWidth = 160 + (run % 10) * 16
    const nextViews = updateViewTableLayout(
      activeViews,
      'v_cloud',
      { kind: 'split', templateId: 't_access_key' },
      (prev) => ({
        columns: prev?.columns ?? ['f_platform', 'f_access_id', 'f_environment', 'f_due_date'],
        widths: { ...prev?.widths, f_platform: nextWidth }
      })
    )
    const t0 = performance.now()
    // oxlint-disable-next-line eslint/no-await-in-loop
    activeViewsRaw = await queue.enqueue(queue.getEpoch(), () =>
      saveDirectoryViews(bench.io, 'Cabinet', nextViews, activeViewsRaw)
    )
    widthSamples.push(performance.now() - t0)
    assert.equal(bench.counters.writes, 1, 'Expected one views.json write')
    widthCounts = { ...bench.counters }
    activeViews = nextViews
  }
  console.info(
    `  6. views.json column width save (including version check): ${formatStats(widthSamples)} | reads=${widthCounts.reads} stats=${widthCounts.stats} writes=${widthCounts.writes}`
  )

  // 7. Mount + external change reconciliation (1 modified + 1 created + 1 deleted during load) vs full scan parity
  const extModifyPath = sampleRecordPath
  const allLoadedPaths = Object.keys(loadedRecords).toSorted()
  const extDeletePath = allLoadedPaths.findLast((p) => p !== extModifyPath)
  if (!extDeletePath) throw new Error('Expected at least one loaded record for delete')
  const extCreatePath = 'Cabinet/records/bench-ext-created.md'
  const origModifyRaw = currentSnap.rawContent
  const origModifyId = currentSnap.recordId
  const origDeleteRaw = loadedSnapshots[extDeletePath]?.rawContent
  if (!origModifyRaw || !origModifyId || !origDeleteRaw) {
    throw new Error('Expected snapshots for external change bench')
  }
  const extCreateId = 'deadbeefdeadbeefdeadbeefdeadbeef'
  const extModifyRaw = origModifyRaw.replace(latestMemo, 'ext-load-updated')
  const extCreateRaw = origModifyRaw
    .replace(origModifyId, extCreateId)
    .replace(latestMemo, 'created during load')
  const reconcileSamples: number[] = []
  let reconcileCounts = { reads: 0, stats: 0, lists: 0, writes: 0 }

  const runReconcilePass = async (run: number): Promise<void> => {
    if (run >= 5) return
    bench.seedText(extModifyPath, origModifyRaw)
    bench.seedText(extDeletePath, origDeleteRaw)
    bench.removeExternal(extCreatePath)
    bench.resetCounters()
    const t0 = performance.now()
    const inspection = await inspectDataDirectory(bench.io, 'Cabinet', {
      knownKeyId: keyId,
      minIterations: BENCH_KEY_ITERATIONS
    })
    if (inspection.kind !== 'cabinet-valid') {
      throw new Error(`Unexpected inspection: ${inspection.kind}`)
    }
    const loaded = await loadDirectoryRecords(
      bench.io,
      'Cabinet',
      inspection.schema,
      inspection.vaultKey.keyId
    )
    // Simulate external modify + create + delete occurring during loading
    bench.seedText(extModifyPath, extModifyRaw)
    bench.seedText(extCreatePath, extCreateRaw)
    bench.removeExternal(extDeletePath)
    const dirtyPaths = [extModifyPath, extCreatePath, extDeletePath]
    const working: Record<string, ParsedRecord> = { ...loaded.recordsByPath }
    await Promise.all(
      dirtyPaths.map(async (dirtyPath) => {
        if (!(await bench.io.exists(dirtyPath))) {
          delete working[dirtyPath]
          return
        }
        const [content, stat] = await Promise.all([
          bench.io.read(dirtyPath),
          bench.io.stat(dirtyPath)
        ])
        working[dirtyPath] = parseRecordMarkdown(content, inspection.schema, {
          path: dirtyPath,
          ...(stat !== null ? { mtime: stat.mtime } : {})
        }).record
      })
    )
    const finalized = finalizeLoadedRecords(working, inspection.vaultKey.keyId)
    reconcileSamples.push(performance.now() - t0)
    reconcileCounts = { ...bench.counters }
    assert.equal(reconcileCounts.writes, 0, 'Reconciliation must not write to the vault')
    assert.equal(loaded.recordsByPath[extModifyPath]?.fields.f_memo?.value, latestMemo)
    assert.equal(finalized.recordsByPath[extModifyPath]?.fields.f_memo?.value, 'ext-load-updated')
    assert.equal(finalized.recordsByPath[extCreatePath]?.recordId, extCreateId)
    assert.equal(
      finalized.recordsByPath[extCreatePath]?.fields.f_memo?.value,
      'created during load'
    )
    assert.ok(loaded.recordsByPath[extDeletePath])
    assert.equal(finalized.recordsByPath[extDeletePath], undefined)

    // The reference scan is outside the timed section and its I/O counters.
    const full = await loadDirectoryRecords(
      bench.io,
      'Cabinet',
      inspection.schema,
      inspection.vaultKey.keyId
    )
    assert.equal(full.unreadablePaths.length, 0)
    assert.equal(full.versionError, undefined)
    assert.ok(
      isDeepStrictEqual(finalized.recordsByPath, full.recordsByPath),
      'Reconciled records differ from full scan'
    )
    assert.equal(finalized.hasEncryptedData, full.hasEncryptedData)
    assert.deepEqual(finalized.mismatchedKeyPaths, full.mismatchedKeyPaths)
    assert.equal(finalized.versionError, full.versionError)
    await runReconcilePass(run + 1)
  }
  await runReconcilePass(0)
  console.info(
    `  7. Startup open + external change (mod/add/del): ${formatStats(reconcileSamples)} | reads=${reconcileCounts.reads} stats=${reconcileCounts.stats} lists=${reconcileCounts.lists} writes=${reconcileCounts.writes} | parity=true`
  )
}

await main()
