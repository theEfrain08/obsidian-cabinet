import { defineConfig } from 'oxlint'

const domainModules = [
  'data-format',
  'json-fidelity',
  'presets',
  'record-form',
  'records',
  'totp',
  'views'
]

// Oxlint matches the written specifier, before TypeScript resolves aliases or extensions.
function allowedImports(modules: string[], packages: string[], message: string) {
  const local = modules.flatMap((name) => [
    `!./${name}`,
    `!./${name}.ts`,
    `!@/${name}`,
    `!@/${name}.ts`
  ])
  const group = ['**', ...packages.map((name) => `!${name}`), ...local]
  return { patterns: [{ group, message }] }
}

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
      entryPoint: './src/styles/main.css',
      selectors: {
        extends: [
          // Settings uses React.createElement as h instead of JSX.
          {
            kind: 'callee',
            name: '^h$',
            targetArgument: 1,
            match: [{ type: 'objectValues', path: '^className$' }]
          },
          { kind: 'variable', name: '^[A-Z_]+_CLASS$', match: [{ type: 'strings' }] },
          { kind: 'attribute', name: '^(maxWidth|indicator)ClassName$' }
        ]
      }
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
      files: domainModules.map((name) => `src/${name}.ts`),
      rules: {
        'no-restricted-imports': [
          'error',
          allowedImports(
            domainModules,
            ['zod'],
            'Domain modules may only import other domain modules and zod.'
          )
        ]
      }
    },
    {
      files: ['src/markdown.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          allowedImports(
            domainModules,
            ['yaml', 'zod'],
            'The Markdown codec may only import domain modules, yaml, and zod.'
          )
        ]
      }
    },
    {
      files: ['src/protection.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          allowedImports(
            ['data-format', 'records', 'system-auth'],
            ['yaml', 'zod'],
            'Protection may only import data-format, records, system-auth, yaml, and zod.'
          )
        ]
      }
    },
    {
      files: ['src/components/ui/**/*.{ts,tsx}', 'src/components/animate-ui/**/*.{ts,tsx}'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: [
                  '@/**',
                  '../**',
                  '**/../**',
                  '!@/components/ui/**',
                  '!@/components/animate-ui/**',
                  '!../ui/**',
                  '!../../components/ui/**'
                ],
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
