// Public storage contract, independent of the plugin and minimum Obsidian versions.
// An incompatible directory upgrade must raise schema.version before changing any
// other file. Keep per-component checks for partially synced directories.
export const DATA_FORMAT = {
  schema: { format: 'template-records', version: 1 },
  views: { version: 1 },
  settings: { version: 1 },
  vaultKey: { format: 'cabinet-key', version: 1 },
  record: { type: 'record', version: 1 },
  cipher: { version: 1 },
  recovery: { version: 1 }
} as const

export const RECOVERY_PREFIX = `CAB${DATA_FORMAT.recovery.version}` as const
export const CIPHER_PREFIX = `cb${DATA_FORMAT.cipher.version}:` as const

// Diagnostics may be shown before unlock. Never interpolate arbitrary file contents.
export function versionMismatch(value: unknown, supported: number, key = 'version'): string {
  const found = typeof value === 'number' && Number.isSafeInteger(value) ? value : '?'
  return `${key} ${found} ≠ ${supported}`
}

export function cipherVersionMismatch(value: string): string | undefined {
  if (value.startsWith(CIPHER_PREFIX)) return undefined
  const marker = /^cb\d+:/.exec(value)?.[0]
  return marker ? `${marker.slice(0, 24)} ≠ ${CIPHER_PREFIX}` : undefined
}

export function headerMismatch(
  raw: unknown,
  supported: { readonly version: number; readonly format?: string }
): string | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  if (!('version' in raw) || raw.version !== supported.version) {
    return versionMismatch('version' in raw ? raw.version : undefined, supported.version)
  }
  if (supported.format && 'format' in raw && raw.format !== supported.format) {
    return `format ≠ ${supported.format}`
  }
  return undefined
}
