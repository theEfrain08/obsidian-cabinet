import type { App, Vault } from 'obsidian'

import type { InMemoryVault, MockApp } from './obsidian-stub'

export { default as TEST_MANIFEST } from '../../manifest.json'

export const TEST_KDF_ITERATIONS = 100_000

export function asObsidianApp(app: MockApp): App {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return app as unknown as App
}

export function asObsidianVault(vault: InMemoryVault): Vault {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return vault as unknown as Vault
}

export function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}
