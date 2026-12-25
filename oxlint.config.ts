import { defineConfig } from 'oxlint'

export default defineConfig({
  plugins: ['typescript', 'react', 'jsx-a11y', 'oxc', 'unicorn', 'import', 'promise'],
  jsPlugins: ['eslint-plugin-better-tailwindcss'],
  categories: {
    correctness: 'error',
    suspicious: 'warn',
    perf: 'warn'
  },
  options: {
    typeAware: true,
    denyWarnings: true,
    reportUnusedDisableDirectives: 'error'
  },
  env: {
    browser: true
  },
  settings: {
    'better-tailwindcss': {
      entryPoint: './src/styles/main.css'
    },
    react: {
      version: '19'
    }
  },
  rules: {
    // Obsidian controls the root font size. Leave rootFontSize unset to preserve fixed px values.
    'better-tailwindcss/enforce-canonical-classes': ['error', { collapse: false }],
    'react/react-in-jsx-scope': 'off',
    'react/exhaustive-deps': 'error',
    'import/no-unassigned-import': [
      'warn',
      {
        allow: ['**/*.css']
      }
    ],
    'typescript/consistent-type-imports': [
      'error',
      {
        prefer: 'type-imports',
        fixStyle: 'separate-type-imports'
      }
    ],
    'typescript/no-explicit-any': 'error',
    'typescript/no-misused-promises': 'error'
  },
  overrides: [
    {
      files: ['src/**/*.{ts,tsx}'],
      rules: {
        'typescript/no-deprecated': 'error',
        'typescript/no-unsafe-assignment': 'error',
        'typescript/no-unsafe-call': 'error',
        'typescript/no-unsafe-member-access': 'error',
        'typescript/no-unsafe-return': 'error'
      }
    },
    {
      files: [
        'src/records.ts',
        'src/views.ts',
        'src/presets.ts',
        'src/totp.ts',
        'src/record-form.ts',
        'src/domain/**/*.ts'
      ],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: 'obsidian',
                message: 'Pure domain modules must not import obsidian.'
              },
              {
                name: 'react',
                message: 'Pure domain modules must not import react.'
              },
              {
                name: 'react-dom',
                message: 'Pure domain modules must not import react-dom.'
              },
              {
                name: 'yaml',
                message: 'Pure domain modules must not import yaml.'
              },
              {
                name: 'i18next',
                message: 'Pure domain modules must not import i18next.'
              },
              {
                name: 'react-i18next',
                message: 'Pure domain modules must not import react-i18next.'
              }
            ],
            patterns: [
              {
                group: [
                  'react/*',
                  'react-dom/*',
                  'yaml/*',
                  'i18next/*',
                  'react-i18next/*',
                  'node:*',
                  'zustand',
                  'zustand/*',
                  '@/components/**',
                  '@/features/**',
                  '@/app/**',
                  '@/adapters/**',
                  '@/stores/**',
                  '@/hooks/**',
                  '@/styles/**',
                  '@/i18n',
                  '@/i18n/**',
                  './i18n',
                  './i18n.ts',
                  './locales',
                  './locales/**',
                  '@/locales/**'
                ],
                message: 'Pure domain modules must not depend on runtime or UI layers.'
              }
            ]
          }
        ]
      }
    },
    {
      files: ['src/markdown.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: 'obsidian',
                message: 'Markdown codec must not import obsidian.'
              },
              {
                name: 'react',
                message: 'Markdown codec must not import react.'
              },
              {
                name: 'react-dom',
                message: 'Markdown codec must not import react-dom.'
              },
              {
                name: 'i18next',
                message: 'Markdown codec must not import i18next.'
              },
              {
                name: 'react-i18next',
                message: 'Markdown codec must not import react-i18next.'
              }
            ],
            patterns: [
              {
                group: [
                  'react/*',
                  'react-dom/*',
                  'i18next/*',
                  'react-i18next/*',
                  'node:*',
                  'zustand',
                  'zustand/*',
                  '@/components/**',
                  '@/features/**',
                  '@/app/**',
                  '@/adapters/**',
                  '@/stores/**',
                  '@/hooks/**',
                  '@/styles/**',
                  '@/i18n',
                  '@/i18n/**',
                  './i18n',
                  './i18n.ts',
                  './locales',
                  './locales/**',
                  '@/locales/**'
                ],
                message: 'Markdown codec may only import yaml, zod, and pure relative modules.'
              }
            ]
          }
        ]
      }
    },
    {
      files: ['src/protection.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: 'obsidian',
                message: 'Protection module must not import obsidian.'
              },
              {
                name: 'react',
                message: 'Protection module must not import react.'
              },
              {
                name: 'react-dom',
                message: 'Protection module must not import react-dom.'
              },
              {
                name: 'i18next',
                message: 'Protection module must not import i18next.'
              },
              {
                name: 'react-i18next',
                message: 'Protection module must not import react-i18next.'
              }
            ],
            patterns: [
              {
                group: [
                  'react/*',
                  'react-dom/*',
                  'i18next/*',
                  'react-i18next/*',
                  'node:*',
                  'zustand',
                  'zustand/*',
                  '@/components/**',
                  '@/features/**',
                  '@/app/**',
                  '@/adapters/**',
                  '@/stores/**',
                  '@/hooks/**',
                  '@/styles/**',
                  '@/i18n',
                  '@/i18n/**',
                  './i18n',
                  './i18n.ts',
                  './locales',
                  './locales/**',
                  '@/locales/**'
                ],
                message:
                  'Protection module may only import yaml, zod, ./records, and ./system-auth.'
              }
            ]
          }
        ]
      }
    },
    {
      files: ['src/components/ui/**/*.{ts,tsx}'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: ['@/app/**', '@/features/**', '@/stores/**', '@/adapters/**'],
                message: 'Keep UI primitives independent of workbench features and stores.'
              }
            ]
          }
        ]
      }
    },
    {
      files: ['scripts/**/*.ts', '*.config.ts'],
      env: {
        browser: false,
        node: true
      }
    },
    {
      files: ['tests/**/*.{ts,tsx}'],
      env: {
        browser: true,
        node: true
      }
    },
    {
      files: ['tests/**/*.test.{ts,tsx}'],
      plugins: ['typescript', 'react', 'oxc', 'unicorn', 'import', 'promise', 'vitest'],
      env: {
        browser: true,
        node: true
      }
    }
  ],
  ignorePatterns: ['dist/**', '.agents/**', '.codex/**', 'docs/**', 'pnpm-lock.yaml']
})
