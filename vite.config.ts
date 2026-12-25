import { builtinModules } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

import { scopeTailwind } from './scripts/scope-tailwind.ts'
import { obsidianPlugin } from './scripts/vite-plugin-obsidian.ts'

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url))
const OUT_DIR = 'dist'

const OBSIDIAN_EXTERNALS = [
  'obsidian',
  'electron',
  '@codemirror/autocomplete',
  '@codemirror/collab',
  '@codemirror/commands',
  '@codemirror/language',
  '@codemirror/lint',
  '@codemirror/search',
  '@codemirror/state',
  '@codemirror/view',
  '@lezer/common',
  '@lezer/highlight',
  '@lezer/lr',
  ...builtinModules,
  ...builtinModules.map((mod) => `node:${mod}`)
]

export default defineConfig(({ mode }) => {
  const isDev = mode === 'development'

  return {
    css: { postcss: { plugins: [scopeTailwind] } },
    plugins: [react(), tailwindcss(), obsidianPlugin({ rootDir: ROOT_DIR, outDir: OUT_DIR, mode })],
    resolve: {
      extensions: ['.ts', '.tsx', '.mts', '.mjs', '.js', '.jsx', '.json'],
      alias: {
        '@': path.resolve(ROOT_DIR, 'src')
      }
    },
    define: {
      'process.env.NODE_ENV': JSON.stringify(isDev ? 'development' : 'production')
    },
    build: {
      outDir: OUT_DIR,
      emptyOutDir: true,
      cssCodeSplit: false,
      sourcemap: isDev ? 'inline' : false,
      minify: !isDev,
      target: 'chrome124',
      lib: {
        entry: path.resolve(ROOT_DIR, 'src/main.ts'),
        formats: ['cjs'],
        fileName: () => 'main.js',
        cssFileName: 'styles'
      },
      rolldownOptions: {
        external: OBSIDIAN_EXTERNALS,
        output: {
          codeSplitting: false,
          exports: 'auto',
          assetFileNames(assetInfo) {
            const isCss =
              assetInfo.names.some((name) => name.endsWith('.css')) ||
              (assetInfo.originalFileNames?.some((name) => name.endsWith('.css')) ?? false)
            return isCss ? 'styles.css' : '[name][extname]'
          }
        }
      }
    }
  }
})
