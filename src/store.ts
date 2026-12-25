import { createStore } from 'zustand/vanilla'

import type { DirectoryInspectionFailureReason, DirectorySettings } from './directory.ts'
import { parseCipherEnvelopeHeader } from './protection.ts'
import {
  buildRecordPublicSummary,
  buildSearchIndexEntry,
  deriveRecordShortId,
  getCompiledSchema
} from './records.ts'
import type {
  ParsedRecord,
  RecordIssue,
  RecordSnapshot,
  SchemaConfig,
  SearchIndexEntry,
  ViewsConfig
} from './records.ts'

export interface PublicDerivedRecord {
  readonly record: ParsedRecord
  readonly shortId: string
  readonly templateName: string
  readonly searchEntry: SearchIndexEntry
  readonly summary: readonly string[]
}

export function buildPublicDerivedRecord(
  schema: SchemaConfig,
  record: ParsedRecord
): PublicDerivedRecord {
  const templateName =
    getCompiledSchema(schema).templateNames.get(record.templateId) ?? record.templateId
  return {
    record,
    shortId: deriveRecordShortId(record),
    templateName,
    searchEntry: buildSearchIndexEntry(schema, record),
    summary: buildRecordPublicSummary(schema, record, 3)
  }
}

export type CabinetDirectoryStatus = 'unconfigured' | 'loading' | 'ready' | 'error'

export interface VaultKeyMeta {
  readonly keyId: string
  readonly mtime: number
}

export interface DirectoryLoadedPayload {
  readonly directoryPath: string
  readonly schema: SchemaConfig
  readonly schemaRaw?: string
  readonly views: ViewsConfig
  readonly viewsRaw?: string | null
  readonly viewsCorruptDetail?: string | null
  readonly settings: DirectorySettings
  readonly settingsRaw: string
  readonly vaultKeyMeta: VaultKeyMeta
  readonly recordsByPath: Readonly<Record<string, ParsedRecord>>
  readonly snapshotsByPath: Readonly<Record<string, RecordSnapshot>>
  readonly iconAssetsById?: Readonly<Record<string, string>>
  readonly hasEncryptedData: boolean
  readonly keyMismatchPaths?: readonly string[]
  readonly unreadableRecordPaths?: readonly string[]
  readonly syncError?: string | null
  readonly deviceAuthorized?: boolean
  readonly viewVerified?: boolean
  readonly needsRecoveryPrompt?: boolean
  readonly unsupportedOsRecoveryEligible?: boolean
  readonly protectionEpoch?: number
}

export type DirectoryErrorCode =
  | DirectoryInspectionFailureReason
  | 'empty-directory'
  | 'inspect-failed'
  | 'load-records-failed'

export interface CabinetDirectoryError {
  readonly code: DirectoryErrorCode
  readonly detail?: string
}

export interface DirectoryErrorPayload {
  readonly directoryPath: string | null
  readonly error: CabinetDirectoryError
}

export interface ProtectionFlagsPatch {
  readonly deviceAuthorized?: boolean
  readonly viewVerified?: boolean
  readonly needsRecoveryPrompt?: boolean
  readonly unsupportedOsRecoveryEligible?: boolean
  readonly protectionEpoch?: number
}

export interface CabinetStoreState {
  readonly directoryPath: string | null
  readonly directoryGeneration: number
  readonly protectionEpoch: number
  readonly status: CabinetDirectoryStatus
  readonly directoryError: CabinetDirectoryError | null
  readonly schema: SchemaConfig | null
  readonly schemaRaw: string | null
  readonly views: ViewsConfig | null
  readonly viewsRaw: string | null
  readonly settings: DirectorySettings | null
  readonly settingsRaw: string | null
  readonly vaultKeyMeta: VaultKeyMeta | null
  readonly recordsByPath: Readonly<Record<string, ParsedRecord>>
  readonly snapshotsByPath: Readonly<Record<string, RecordSnapshot>>
  readonly derivedByPath: Readonly<Record<string, PublicDerivedRecord>>
  readonly orderedRecordPaths: readonly string[]
  readonly iconAssetsById: Readonly<Record<string, string>>
  readonly hasEncryptedData: boolean
  readonly keyMismatchPaths: readonly string[]
  readonly unreadableRecordPaths: readonly string[]
  readonly viewsCorruptDetail: string | null
  readonly syncError: string | null
  readonly deviceAuthorized: boolean
  readonly viewVerified: boolean
  readonly needsRecoveryPrompt: boolean
  readonly unsupportedOsRecoveryEligible: boolean
  readonly openPaneCount: number
  readonly blurCounter: number

  readonly setUnconfigured: () => void
  readonly setLoading: (directoryPath: string) => void
  readonly setDirectoryLoaded: (payload: DirectoryLoadedPayload) => void
  readonly setDirectoryError: (payload: DirectoryErrorPayload) => void
  readonly setSchemaAndRecords: (payload: {
    readonly schema: SchemaConfig
    readonly schemaRaw: string
    readonly recordsByPath: Readonly<Record<string, ParsedRecord>>
    readonly snapshotsByPath: Readonly<Record<string, RecordSnapshot>>
    readonly hasEncryptedData: boolean
  }) => void
  readonly updateRecord: (record: ParsedRecord, snapshot: RecordSnapshot) => void
  readonly removeRecord: (path: string) => void
  readonly setSettings: (settings: DirectorySettings, settingsRaw: string) => void
  readonly setViews: (views: ViewsConfig, viewsRaw?: string) => void
  readonly setViewsCorrupt: (detail: string | null) => void
  readonly setKeyMismatchPaths: (paths: readonly string[]) => void
  readonly setSyncError: (error: string | null) => void
  readonly setIconAsset: (assetId: string, dataUrl: string) => void
  readonly setProtectionFlags: (flags: ProtectionFlagsPatch) => void
  readonly bumpProtectionEpoch: () => void
  readonly setOpenPaneCount: (count: number) => void
  readonly notifyWindowBlur: () => void
  readonly dismissRecoveryPrompt: () => void
}

function recordHasEncryptedData(record: ParsedRecord): boolean {
  for (const entry of Object.values(record.fields)) {
    if (entry.encrypted !== undefined) {
      return true
    }
  }
  for (const local of record.localFields) {
    if (local.encrypted !== undefined) {
      return true
    }
  }
  return false
}

function anyRecordHasEncryptedData(recordsByPath: Readonly<Record<string, ParsedRecord>>): boolean {
  for (const record of Object.values(recordsByPath)) {
    if (recordHasEncryptedData(record)) {
      return true
    }
  }
  return false
}

function recordHasKeyMismatch(record: ParsedRecord, expectedKeyId: string): boolean {
  for (const entry of Object.values(record.fields)) {
    if (entry.encrypted !== undefined) {
      if (parseCipherEnvelopeHeader(entry.encrypted)?.keyId !== expectedKeyId) {
        return true
      }
    }
  }
  for (const local of record.localFields) {
    if (local.encrypted !== undefined) {
      if (parseCipherEnvelopeHeader(local.encrypted)?.keyId !== expectedKeyId) {
        return true
      }
    }
  }
  return false
}

function reconcileDuplicateRecordIds(
  recordsByPath: Record<string, ParsedRecord>,
  affectedRecordIds: ReadonlySet<string>
): ReadonlySet<string> {
  const changedPaths = new Set<string>()
  if (affectedRecordIds.size === 0) {
    return changedPaths
  }
  const pathsById = new Map<string, string[]>()
  for (const [path, record] of Object.entries(recordsByPath)) {
    if (!affectedRecordIds.has(record.recordId)) {
      continue
    }
    const list = pathsById.get(record.recordId)
    if (list) {
      list.push(path)
    } else {
      pathsById.set(record.recordId, [path])
    }
  }

  for (const recordId of affectedRecordIds) {
    const collidingPaths = (pathsById.get(recordId) ?? []).toSorted()
    const dupIssue: RecordIssue | null =
      collidingPaths.length > 1
        ? {
            kind: 'duplicate-record-id',
            message: `Duplicate recordId "${recordId}" found in: ${collidingPaths.join(', ')}`
          }
        : null

    for (const path of collidingPaths) {
      const record = recordsByPath[path]
      if (!record) continue
      const existingDup = record.issues.find((i) => i.kind === 'duplicate-record-id')
      if (dupIssue === null && !existingDup) {
        continue
      }
      if (dupIssue !== null && existingDup?.message === dupIssue.message) {
        continue
      }
      const withoutDup = record.issues.filter((i) => i.kind !== 'duplicate-record-id')
      recordsByPath[path] = {
        ...record,
        issues: dupIssue ? [...withoutDup, dupIssue] : withoutDup
      }
      changedPaths.add(path)
    }
  }
  return changedPaths
}

function buildAllDerived(
  schema: SchemaConfig,
  recordsByPath: Readonly<Record<string, ParsedRecord>>
): {
  readonly derivedByPath: Readonly<Record<string, PublicDerivedRecord>>
  readonly orderedRecordPaths: readonly string[]
} {
  const derivedByPath: Record<string, PublicDerivedRecord> = {}
  const entries: PublicDerivedRecord[] = []
  for (const record of Object.values(recordsByPath)) {
    const derived = buildPublicDerivedRecord(schema, record)
    derivedByPath[record.path] = derived
    entries.push(derived)
  }
  entries.sort((a, b) => a.shortId.localeCompare(b.shortId))
  return {
    derivedByPath,
    orderedRecordPaths: entries.map((entry) => entry.record.path)
  }
}

function insertOrderedPath(
  existing: readonly string[],
  derivedByPath: Readonly<Record<string, PublicDerivedRecord>>,
  targetPath: string,
  targetShortId: string
): readonly string[] {
  const withoutTarget = existing.filter((p) => p !== targetPath)
  let lo = 0
  let hi = withoutTarget.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    const midPath = withoutTarget[mid]
    const midShortId = midPath !== undefined ? (derivedByPath[midPath]?.shortId ?? '') : ''
    if (midShortId.localeCompare(targetShortId) <= 0) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  withoutTarget.splice(lo, 0, targetPath)
  return withoutTarget
}

function reconcileKeyMismatchPaths(
  existing: readonly string[],
  path: string,
  hasMismatch: boolean
): readonly string[] {
  const already = existing.includes(path)
  if (hasMismatch === already) {
    return existing
  }
  if (hasMismatch) {
    return [...existing, path].toSorted()
  }
  return existing.filter((p) => p !== path)
}

function computeAllKeyMismatchPaths(
  recordsByPath: Readonly<Record<string, ParsedRecord>>,
  expectedKeyId: string
): readonly string[] {
  const paths: string[] = []
  for (const [path, record] of Object.entries(recordsByPath)) {
    if (recordHasKeyMismatch(record, expectedKeyId)) {
      paths.push(path)
    }
  }
  return paths.toSorted()
}

const EMPTY_DIRECTORY_DATA = {
  directoryError: null,
  schema: null,
  schemaRaw: null,
  views: null,
  viewsRaw: null,
  settings: null,
  settingsRaw: null,
  vaultKeyMeta: null,
  recordsByPath: {} as Readonly<Record<string, ParsedRecord>>,
  snapshotsByPath: {} as Readonly<Record<string, RecordSnapshot>>,
  derivedByPath: {} as Readonly<Record<string, PublicDerivedRecord>>,
  orderedRecordPaths: [] as readonly string[],
  iconAssetsById: {} as Readonly<Record<string, string>>,
  hasEncryptedData: false,
  keyMismatchPaths: [] as readonly string[],
  unreadableRecordPaths: [] as readonly string[],
  viewsCorruptDetail: null as string | null,
  syncError: null as string | null,
  deviceAuthorized: false,
  viewVerified: false,
  needsRecoveryPrompt: false,
  unsupportedOsRecoveryEligible: false
}

export function createCabinetStore() {
  return createStore<CabinetStoreState>((set) => ({
    directoryPath: null,
    directoryGeneration: 0,
    protectionEpoch: 0,
    status: 'unconfigured',
    ...EMPTY_DIRECTORY_DATA,
    openPaneCount: 0,
    blurCounter: 0,

    setUnconfigured: () =>
      set((state) => ({
        directoryPath: null,
        directoryGeneration: state.directoryGeneration + 1,
        protectionEpoch: state.protectionEpoch + 1,
        status: 'unconfigured',
        ...EMPTY_DIRECTORY_DATA
      })),

    setLoading: (directoryPath) =>
      set((state) => ({
        directoryPath,
        directoryGeneration: state.directoryGeneration + 1,
        protectionEpoch: state.protectionEpoch + 1,
        status: 'loading',
        ...EMPTY_DIRECTORY_DATA
      })),

    setDirectoryLoaded: (payload) =>
      set((state) => {
        const derived = buildAllDerived(payload.schema, payload.recordsByPath)
        return {
          directoryPath: payload.directoryPath,
          directoryGeneration: state.directoryGeneration + 1,
          protectionEpoch:
            payload.protectionEpoch !== undefined && payload.protectionEpoch > state.protectionEpoch
              ? payload.protectionEpoch
              : state.protectionEpoch + 1,
          status: 'ready',
          directoryError: null,
          schema: payload.schema,
          schemaRaw: payload.schemaRaw ?? null,
          views: payload.views,
          viewsRaw: payload.viewsRaw ?? null,
          viewsCorruptDetail: payload.viewsCorruptDetail ?? null,
          syncError: payload.syncError ?? null,
          settings: payload.settings,
          settingsRaw: payload.settingsRaw,
          vaultKeyMeta: payload.vaultKeyMeta,
          recordsByPath: payload.recordsByPath,
          snapshotsByPath: payload.snapshotsByPath,
          derivedByPath: derived.derivedByPath,
          orderedRecordPaths: derived.orderedRecordPaths,
          iconAssetsById: payload.iconAssetsById ?? {},
          hasEncryptedData: payload.hasEncryptedData,
          keyMismatchPaths: payload.keyMismatchPaths
            ? [...payload.keyMismatchPaths].toSorted()
            : [],
          unreadableRecordPaths: payload.unreadableRecordPaths
            ? [...payload.unreadableRecordPaths].toSorted()
            : [],
          deviceAuthorized: payload.deviceAuthorized ?? false,
          viewVerified: payload.viewVerified ?? false,
          needsRecoveryPrompt: payload.needsRecoveryPrompt ?? false,
          unsupportedOsRecoveryEligible: payload.unsupportedOsRecoveryEligible ?? false
        }
      }),

    setDirectoryError: (payload) =>
      set((state) => ({
        ...EMPTY_DIRECTORY_DATA,
        directoryPath: payload.directoryPath,
        directoryGeneration: state.directoryGeneration + 1,
        protectionEpoch: state.protectionEpoch + 1,
        status: 'error',
        directoryError: payload.error
      })),

    setSchemaAndRecords: (payload) =>
      set((state) => {
        const recordsByPath: Record<string, ParsedRecord> = { ...payload.recordsByPath }
        const allIds = new Set<string>()
        for (const rec of Object.values(recordsByPath)) {
          if (rec.recordId.length > 0) allIds.add(rec.recordId)
        }
        reconcileDuplicateRecordIds(recordsByPath, allIds)
        const derived = buildAllDerived(payload.schema, recordsByPath)
        return {
          schema: payload.schema,
          schemaRaw: payload.schemaRaw,
          recordsByPath,
          snapshotsByPath: payload.snapshotsByPath,
          derivedByPath: derived.derivedByPath,
          orderedRecordPaths: derived.orderedRecordPaths,
          hasEncryptedData: payload.hasEncryptedData,
          keyMismatchPaths: state.vaultKeyMeta
            ? computeAllKeyMismatchPaths(recordsByPath, state.vaultKeyMeta.keyId)
            : state.keyMismatchPaths
        }
      }),

    updateRecord: (record, snapshot) =>
      set((state) => {
        const prevRecord = Object.hasOwn(state.recordsByPath, record.path)
          ? state.recordsByPath[record.path]
          : undefined
        const recordsByPath: Record<string, ParsedRecord> = {
          ...state.recordsByPath,
          [record.path]: record
        }
        const affectedIds = new Set<string>()
        if (prevRecord && prevRecord.recordId.length > 0) affectedIds.add(prevRecord.recordId)
        if (record.recordId.length > 0) affectedIds.add(record.recordId)
        const changedDupPaths = reconcileDuplicateRecordIds(recordsByPath, affectedIds)
        const snapshotsByPath = {
          ...state.snapshotsByPath,
          [snapshot.path]: snapshot
        }

        let derivedByPath = state.derivedByPath
        let orderedRecordPaths = state.orderedRecordPaths
        if (state.schema !== null) {
          const nextDerived: Record<string, PublicDerivedRecord> = { ...state.derivedByPath }
          const updatedRecord = recordsByPath[record.path] ?? record
          const prevDerived = Object.hasOwn(state.derivedByPath, record.path)
            ? state.derivedByPath[record.path]
            : undefined
          const built = buildPublicDerivedRecord(state.schema, updatedRecord)
          nextDerived[record.path] = built
          for (const dupPath of changedDupPaths) {
            if (dupPath === record.path) continue
            const dupRecord = recordsByPath[dupPath]
            if (dupRecord) {
              nextDerived[dupPath] = buildPublicDerivedRecord(state.schema, dupRecord)
            }
          }
          derivedByPath = nextDerived
          if (!prevDerived || prevDerived.shortId !== built.shortId) {
            orderedRecordPaths = insertOrderedPath(
              state.orderedRecordPaths,
              nextDerived,
              record.path,
              built.shortId
            )
          }
        }

        const keyMismatchPaths = state.vaultKeyMeta
          ? reconcileKeyMismatchPaths(
              state.keyMismatchPaths,
              record.path,
              recordHasKeyMismatch(record, state.vaultKeyMeta.keyId)
            )
          : state.keyMismatchPaths
        return {
          recordsByPath,
          snapshotsByPath,
          derivedByPath,
          orderedRecordPaths,
          keyMismatchPaths,
          hasEncryptedData:
            state.hasEncryptedData || recordHasEncryptedData(record)
              ? anyRecordHasEncryptedData(recordsByPath)
              : false
        }
      }),

    removeRecord: (path) =>
      set((state) => {
        const prevRecord = Object.hasOwn(state.recordsByPath, path)
          ? state.recordsByPath[path]
          : undefined
        const recordsByPath: Record<string, ParsedRecord> = { ...state.recordsByPath }
        const snapshotsByPath = { ...state.snapshotsByPath }
        delete recordsByPath[path]
        delete snapshotsByPath[path]
        const changedDupPaths =
          prevRecord && prevRecord.recordId.length > 0
            ? reconcileDuplicateRecordIds(recordsByPath, new Set([prevRecord.recordId]))
            : new Set<string>()

        let derivedByPath = state.derivedByPath
        let orderedRecordPaths = state.orderedRecordPaths
        if (Object.hasOwn(state.derivedByPath, path) || changedDupPaths.size > 0) {
          const nextDerived: Record<string, PublicDerivedRecord> = { ...state.derivedByPath }
          delete nextDerived[path]
          if (state.schema !== null) {
            for (const dupPath of changedDupPaths) {
              const dupRecord = recordsByPath[dupPath]
              if (dupRecord) {
                nextDerived[dupPath] = buildPublicDerivedRecord(state.schema, dupRecord)
              }
            }
          }
          derivedByPath = nextDerived
        }
        if (state.orderedRecordPaths.includes(path)) {
          orderedRecordPaths = state.orderedRecordPaths.filter((p) => p !== path)
        }

        const keyMismatchPaths = state.keyMismatchPaths.includes(path)
          ? state.keyMismatchPaths.filter((p) => p !== path)
          : state.keyMismatchPaths
        return {
          recordsByPath,
          snapshotsByPath,
          derivedByPath,
          orderedRecordPaths,
          keyMismatchPaths,
          hasEncryptedData: state.hasEncryptedData
            ? anyRecordHasEncryptedData(recordsByPath)
            : false
        }
      }),

    setSettings: (settings, settingsRaw) =>
      set((state) => {
        const tightened = state.settings?.requireSystemAuth === false && settings.requireSystemAuth
        return {
          settings,
          settingsRaw,
          ...(tightened
            ? {
                viewVerified: false,
                protectionEpoch: state.protectionEpoch + 1
              }
            : {})
        }
      }),

    setViews: (views, viewsRaw) =>
      set((state) => ({
        views,
        viewsRaw: viewsRaw ?? state.viewsRaw,
        viewsCorruptDetail: null
      })),

    setViewsCorrupt: (detail) =>
      set({
        viewsCorruptDetail: detail,
        ...(detail !== null ? { viewsRaw: null } : {})
      }),

    setKeyMismatchPaths: (paths) =>
      set({
        keyMismatchPaths: [...paths].toSorted()
      }),

    setSyncError: (error) =>
      set({
        syncError: error
      }),

    setIconAsset: (assetId, dataUrl) =>
      set((state) => ({
        iconAssetsById: {
          ...state.iconAssetsById,
          [assetId]: dataUrl
        }
      })),

    setProtectionFlags: (flags) =>
      set((state) => {
        const nextDeviceAuthorized = flags.deviceAuthorized ?? state.deviceAuthorized
        const nextViewVerified = flags.viewVerified ?? state.viewVerified
        const nextNeedsRecoveryPrompt = flags.needsRecoveryPrompt ?? state.needsRecoveryPrompt
        const nextUnsupportedOsRecoveryEligible =
          flags.unsupportedOsRecoveryEligible ?? state.unsupportedOsRecoveryEligible
        const lostAuthorization = state.deviceAuthorized && !nextDeviceAuthorized
        const lostVerification = state.viewVerified && !nextViewVerified
        const nextProtectionEpoch =
          flags.protectionEpoch !== undefined && flags.protectionEpoch > state.protectionEpoch
            ? flags.protectionEpoch
            : lostAuthorization || lostVerification
              ? state.protectionEpoch + 1
              : state.protectionEpoch
        if (
          nextDeviceAuthorized === state.deviceAuthorized &&
          nextViewVerified === state.viewVerified &&
          nextNeedsRecoveryPrompt === state.needsRecoveryPrompt &&
          nextUnsupportedOsRecoveryEligible === state.unsupportedOsRecoveryEligible &&
          nextProtectionEpoch === state.protectionEpoch
        ) {
          return state
        }
        return {
          deviceAuthorized: nextDeviceAuthorized,
          viewVerified: nextViewVerified,
          needsRecoveryPrompt: nextNeedsRecoveryPrompt,
          unsupportedOsRecoveryEligible: nextUnsupportedOsRecoveryEligible,
          protectionEpoch: nextProtectionEpoch
        }
      }),

    bumpProtectionEpoch: () =>
      set((state) => ({
        protectionEpoch: state.protectionEpoch + 1
      })),

    setOpenPaneCount: (count) =>
      set({
        openPaneCount: count
      }),

    notifyWindowBlur: () =>
      set((state) => ({
        blurCounter: state.blurCounter + 1
      })),

    dismissRecoveryPrompt: () =>
      set({
        needsRecoveryPrompt: false
      })
  }))
}

export type CabinetStore = ReturnType<typeof createCabinetStore>
