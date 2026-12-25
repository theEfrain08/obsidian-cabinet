import { defineConfig } from 'oxfmt'

export default defineConfig({
  printWidth: 100,
  semi: false,
  singleQuote: true,
  jsxSingleQuote: false,
  trailingComma: 'none',
  sortImports: {
    newlinesBetween: true,
    internalPattern: ['@/'],
    groups: [
      'side_effect_style',
      'side_effect',
      'builtin',
      'external',
      'internal',
      ['parent', 'sibling', 'index'],
      'style',
      'unknown'
    ]
  },
  sortPackageJson: {
    sortScripts: false
  },
  sortTailwindcss: {
    stylesheet: './src/styles/main.css',
    functions: ['clsx', 'cn', 'cva']
  },
  jsdoc: {
    commentLineStrategy: 'keep'
  },
  ignorePatterns: [
    'dist/**',
    '.agents/**',
    '.codex/**',
    'tests/fixtures/examples/**',
    'pnpm-lock.yaml'
  ]
})
