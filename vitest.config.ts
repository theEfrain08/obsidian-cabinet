import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vitest/config'

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  resolve: {
    extensions: ['.ts', '.tsx', '.mts', '.mjs', '.js', '.jsx', '.json'],
    alias: {
      '@': path.resolve(ROOT_DIR, 'src'),
      obsidian: path.resolve(ROOT_DIR, 'tests/fixtures/obsidian-stub.ts')
    }
  },
  test: {
    environment: 'node',
    setupFiles: ['tests/fixtures/happy-dom.ts'],
    include: ['tests/**/*.test.{ts,tsx}']
  }
})
