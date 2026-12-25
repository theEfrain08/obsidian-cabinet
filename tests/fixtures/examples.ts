import { readFileSync } from 'node:fs'
import path from 'node:path'

import type { SchemaConfig, ViewsConfig } from '@/records'

const EXAMPLES_DIR = path.resolve(import.meta.dirname, 'examples')

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSchemaConfig(value: unknown): value is SchemaConfig {
  return (
    isObject(value) &&
    value.format === 'template-records' &&
    value.version === 1 &&
    isObject(value.options) &&
    isObject(value.lists) &&
    isObject(value.fields) &&
    isObject(value.templates)
  )
}

function isViewsConfig(value: unknown): value is ViewsConfig {
  return isObject(value) && typeof value.version === 'number' && Array.isArray(value.views)
}

export function loadExampleSchema(): SchemaConfig {
  const raw = readFileSync(path.join(EXAMPLES_DIR, '_config/schema.json'), 'utf8')
  const parsed: unknown = JSON.parse(raw)
  if (!isSchemaConfig(parsed)) {
    throw new Error('Invalid schema.json fixture')
  }
  return parsed
}

export function loadExampleViews(): ViewsConfig {
  const raw = readFileSync(path.join(EXAMPLES_DIR, '_config/views.json'), 'utf8')
  const parsed: unknown = JSON.parse(raw)
  if (!isViewsConfig(parsed)) {
    throw new Error('Invalid views.json fixture')
  }
  return parsed
}

export function loadExampleRecordMarkdown(): string {
  return readFileSync(path.join(EXAMPLES_DIR, 'records/7f3a9c2d84b6.md'), 'utf8')
}
