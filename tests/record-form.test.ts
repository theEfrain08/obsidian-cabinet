import { describe, expect, it } from 'vitest'

import {
  captureFieldPolicy,
  compileRecordFormSubmission,
  createInitialRecordFormState,
  detectDraftPolicyConflicts,
  recordFormReducer
} from '@/record-form'
import {
  buildRecordPublicSummary,
  parseNumberDraftInput,
  suggestFieldPropertyName
} from '@/records'
import type { ParsedRecord, SchemaConfig } from '@/records'

const TEST_SCHEMA: SchemaConfig = {
  format: 'template-records',
  version: 1,
  options: {
    o_prod: { value: 'Production', color: 'orange' },
    o_test: { value: 'Test', color: 'blue' }
  },
  lists: {
    l_env: {
      name: 'Environment',
      kind: 'choice',
      items: [{ id: 'o_prod' }, { id: 'o_test' }]
    }
  },
  fields: {
    f_name: { name: 'Name', kind: 'text', property: 'title' },
    f_secret: { name: 'Secret', kind: 'password' },
    f_opt_enc: { name: 'Recovery hint', kind: 'text', property: 'recovery_hint' },
    f_count: { name: 'Count', kind: 'number', property: 'count' },
    f_enabled: { name: 'Enabled', kind: 'boolean', property: 'enabled' },
    f_env: {
      name: 'Environment',
      kind: 'choice',
      property: 'environment',
      multiple: false,
      list: 'l_env'
    },
    f_memo: { name: 'Memo', kind: 'text', property: 'memo' },
    f_removed: { name: 'Old tag', kind: 'text', property: 'legacy_tag' }
  },
  templates: {
    t_key: {
      name: 'Access Key',
      enabled: true,
      fields: [
        { id: 'f_name', required: true },
        { id: 'f_secret', required: true, protection: 'encrypted' },
        { id: 'f_opt_enc', protection: 'encrypted' },
        { id: 'f_count', required: true },
        { id: 'f_enabled', required: true },
        { id: 'f_env' },
        { id: 'f_memo', multiline: true }
      ]
    }
  }
}

const EXISTING_RECORD: ParsedRecord = {
  path: 'Cabinet/records/7f3a9c2d84b6.md',
  recordId: '7f3a9c2d84b64fe883dd64da052bad13',
  recordType: 'record',
  recordVersion: 1,
  templateId: 't_key',
  fields: {
    f_name: { fieldId: 'f_name', state: 'public', value: 'Prod API' },
    f_secret: { fieldId: 'f_secret', state: 'encrypted', encrypted: 'cb1:k:iv:ct1' },
    f_opt_enc: { fieldId: 'f_opt_enc', state: 'encrypted', encrypted: 'cb1:k:iv:ct2' },
    f_count: { fieldId: 'f_count', state: 'public', value: 0 },
    f_enabled: { fieldId: 'f_enabled', state: 'public', value: false },
    f_env: { fieldId: 'f_env', state: 'public', value: ['Production', 'Test'] },
    f_memo: { fieldId: 'f_memo', state: 'public', value: 'old memo' },
    f_removed: { fieldId: 'f_removed', state: 'public', value: 'kept-value' }
  },
  unknownProperties: { custom_ext: 'keep-me' },
  localFields: [
    { id: 'x_ticket', name: 'Ticket ID', kind: 'text', value: 'OPS-42' },
    { id: 'x_pin', name: 'PIN', kind: 'password', encrypted: 'cb1:k:iv:pin' }
  ],
  issues: []
}

describe('Record form helpers', () => {
  it('suggests collision-free, non-reserved YAML property names', () => {
    const existing = new Set(['platform', 'record_id', 'Résumé'])
    expect(suggestFieldPropertyName('Platform', existing, 'f_1')).toBe('platform_2')
    expect(suggestFieldPropertyName('record_id', existing, 'f_2')).toBe('field_f_2')
    expect(suggestFieldPropertyName('record_enc_abc', existing, 'f_3')).toBe('field_f_3')
    expect(suggestFieldPropertyName('Résumé', existing, 'f_4')).toBe('Résumé_2')
    expect(suggestFieldPropertyName('Cloud Region', existing, 'f_5')).toBe('cloud_region')
    expect(suggestFieldPropertyName(':::', existing, 'f_6')).toBe('field_f_6')
  })

  it('parses numeric drafts losslessly without rounding or accepting text', () => {
    expect(parseNumberDraftInput('0')).toEqual({ ok: true, value: 0 })
    expect(parseNumberDraftInput('42')).toEqual({ ok: true, value: 42 })
    expect(parseNumberDraftInput('-12.5')).toEqual({ ok: true, value: -12.5 })
    expect(parseNumberDraftInput('9007199254740993')).toEqual({
      ok: true,
      value: { kind: 'exact-number', raw: '9007199254740993' }
    })
    expect(parseNumberDraftInput('0.123456789012345678901')).toEqual({
      ok: true,
      value: { kind: 'exact-number', raw: '0.123456789012345678901' }
    })
    expect(parseNumberDraftInput('1.2300')).toEqual({
      ok: true,
      value: { kind: 'exact-number', raw: '1.2300' }
    })
    expect(parseNumberDraftInput('abc')).toEqual({ ok: false, code: 'invalid-number' })
  })

  it('builds public record summaries excluding encrypted and pending-encryption values', () => {
    const schemaWithPending: SchemaConfig = {
      ...TEST_SCHEMA,
      templates: {
        t_key: {
          ...TEST_SCHEMA.templates.t_key!,
          fields: [
            { id: 'f_name', required: true, protection: 'encrypted' },
            { id: 'f_secret', required: true, protection: 'encrypted' },
            { id: 'f_count', required: true },
            { id: 'f_memo', multiline: true }
          ]
        }
      }
    }
    const summary = buildRecordPublicSummary(schemaWithPending, EXISTING_RECORD, 3)
    expect(summary).toEqual(['0', 'old memo'])
    expect(summary.join(' ')).not.toContain('Prod API')
    expect(summary.join(' ')).not.toContain('cb1:')
  })
})

describe('Record form drafts and submission', () => {
  it('checks required fields on create while treating 0 and false as present and rejecting invalid numbers', () => {
    let state = createInitialRecordFormState('create', 't_key')
    const missing = compileRecordFormSubmission(state, TEST_SCHEMA)
    expect(missing.ok).toBe(false)
    if (missing.ok) throw new Error('Expected missing required errors')
    expect(Object.keys(missing.errors).toSorted()).toEqual([
      'field:f_count',
      'field:f_enabled',
      'field:f_name',
      'field:f_secret'
    ])
    expect(missing.firstErrorKey).toBe('field:f_name')

    state = recordFormReducer(state, { type: 'set-field', fieldId: 'f_name', raw: 'My Key' })
    state = recordFormReducer(state, { type: 'set-field', fieldId: 'f_secret', raw: 'sec-value' })
    state = recordFormReducer(state, { type: 'set-field', fieldId: 'f_count', raw: 'abc' })
    state = recordFormReducer(state, { type: 'set-field', fieldId: 'f_enabled', raw: false })
    state = recordFormReducer(state, {
      type: 'add-local',
      id: 'x_num',
      name: 'Port',
      kind: 'number'
    })
    state = recordFormReducer(state, { type: 'update-local', id: 'x_num', patch: { raw: 'xyz' } })

    const invalid = compileRecordFormSubmission(state, TEST_SCHEMA)
    expect(invalid.ok).toBe(false)
    if (invalid.ok) throw new Error('Expected invalid number errors')
    expect(invalid.errors['field:f_count']).toMatchObject({
      kind: 'field-validation',
      code: 'invalid-number'
    })
    expect(invalid.errors['local:x_num']).toMatchObject({
      kind: 'local-validation',
      code: 'invalid-number'
    })

    state = recordFormReducer(state, { type: 'set-field', fieldId: 'f_count', raw: '0' })
    state = recordFormReducer(state, { type: 'update-local', id: 'x_num', patch: { raw: '0' } })
    const valid = compileRecordFormSubmission(state, TEST_SCHEMA)
    expect(valid.ok).toBe(true)
    if (!valid.ok || valid.submission.mode !== 'create') {
      throw new Error('Expected valid create submission')
    }
    expect(valid.submission.publicValues).toEqual({
      f_name: 'My Key',
      f_count: 0,
      f_enabled: false
    })
    expect(valid.submission.pendingEncryptFields).toEqual([
      { fieldId: 'f_secret', kind: 'password', value: 'sec-value' }
    ])
    expect(valid.submission.publicLocalFields).toEqual([
      { id: 'x_num', name: 'Port', kind: 'number', value: 0 }
    ])
  })

  it('keeps untouched ciphertexts, multi-select choice lists, removed fields, and locals untouched; wipes sensitive drafts on lock without clearing', () => {
    let state = createInitialRecordFormState('edit', 't_key', EXISTING_RECORD)
    state = recordFormReducer(state, { type: 'set-field', fieldId: 'f_memo', raw: 'new memo' })
    state = recordFormReducer(state, {
      type: 'set-field',
      fieldId: 'f_opt_enc',
      raw: 'temporary-replacement',
      isEncryptedExisting: true
    })
    state = recordFormReducer(state, {
      type: 'update-local',
      id: 'x_pin',
      patch: { raw: '9999' }
    })

    // Simulate blur / lock wiping sensitive drafts ONLY
    state = recordFormReducer(state, {
      type: 'clear-sensitive-drafts',
      sensitiveFieldIds: new Set(['f_secret', 'f_opt_enc', 'f_removed'])
    })

    const afterBlur = compileRecordFormSubmission(state, TEST_SCHEMA, EXISTING_RECORD)
    expect(afterBlur.ok).toBe(true)
    if (!afterBlur.ok || afterBlur.submission.mode !== 'edit') {
      throw new Error('Expected valid edit submission after blur')
    }
    expect(afterBlur.submission.hasChanges).toBe(true)
    expect(afterBlur.submission.publicFieldOps).toEqual({
      f_memo: { op: 'set', value: 'new memo' }
    })
    expect(afterBlur.submission.pendingEncryptFieldOps).toEqual([])
    expect(afterBlur.submission.publicLocalOps).toEqual([])
    expect(afterBlur.submission.pendingEncryptLocalOps).toEqual([])

    // Explicit clear emits { op: 'clear' } even after blur/lock
    state = recordFormReducer(state, { type: 'clear-field', fieldId: 'f_opt_enc' })
    state = recordFormReducer(state, {
      type: 'clear-sensitive-drafts',
      sensitiveFieldIds: new Set(['f_secret', 'f_opt_enc'])
    })
    const afterClear = compileRecordFormSubmission(state, TEST_SCHEMA, EXISTING_RECORD)
    expect(afterClear.ok).toBe(true)
    if (!afterClear.ok || afterClear.submission.mode !== 'edit') {
      throw new Error('Expected valid edit submission after clear')
    }
    expect(afterClear.submission.publicFieldOps).toEqual({
      f_memo: { op: 'set', value: 'new memo' },
      f_opt_enc: { op: 'clear' }
    })
  })

  it('tracks explicit empty edits, local field add/update/remove, and preserves encrypted local name-only edits', () => {
    let state = createInitialRecordFormState('edit', 't_key', EXISTING_RECORD)
    state = recordFormReducer(state, {
      type: 'update-local',
      id: 'x_pin',
      patch: { name: 'Recovery PIN' }
    })
    state = recordFormReducer(state, { type: 'remove-local', id: 'x_ticket' })
    state = recordFormReducer(state, {
      type: 'add-local',
      id: 'x_new',
      name: 'Region',
      kind: 'text'
    })
    state = recordFormReducer(state, {
      type: 'update-local',
      id: 'x_new',
      patch: { raw: 'cn-hangzhou' }
    })

    const compiled = compileRecordFormSubmission(state, TEST_SCHEMA, EXISTING_RECORD)
    expect(compiled.ok).toBe(true)
    if (!compiled.ok || compiled.submission.mode !== 'edit') {
      throw new Error('Expected valid edit submission')
    }
    expect(compiled.submission.hasChanges).toBe(true)
    expect(compiled.submission.publicLocalOps).toEqual([
      { op: 'remove', id: 'x_ticket' },
      {
        op: 'upsert',
        entry: { id: 'x_pin', name: 'Recovery PIN', kind: 'password', encrypted: 'cb1:k:iv:pin' }
      },
      {
        op: 'upsert',
        entry: { id: 'x_new', name: 'Region', kind: 'text', value: 'cn-hangzhou' }
      }
    ])
  })

  it('toggles choice chips functionally across rapid back-to-back dispatches and handles single-select replacement', () => {
    // Multi-select rapid add, add, remove from empty baseline
    let multi = createInitialRecordFormState('create', 't_key')
    multi = recordFormReducer(multi, {
      type: 'toggle-choice',
      fieldId: 'f_env',
      value: 'Production',
      multiple: true,
      baseline: []
    })
    multi = recordFormReducer(multi, {
      type: 'toggle-choice',
      fieldId: 'f_env',
      value: 'Test',
      multiple: true,
      baseline: []
    })
    expect(multi.fieldEdits.f_env).toEqual({ op: 'set', raw: ['Production', 'Test'] })

    multi = recordFormReducer(multi, {
      type: 'toggle-choice',
      fieldId: 'f_env',
      value: 'Production',
      multiple: true,
      baseline: []
    })
    expect(multi.fieldEdits.f_env).toEqual({ op: 'set', raw: ['Test'] })

    // Single-select replaces historical multi-select baseline, then toggles off when clicked again
    let single = createInitialRecordFormState('edit', 't_key', EXISTING_RECORD)
    single = recordFormReducer(single, {
      type: 'toggle-choice',
      fieldId: 'f_env',
      value: 'Production',
      multiple: false,
      baseline: ['Production', 'Test']
    })
    expect(single.fieldEdits.f_env).toEqual({ op: 'set', raw: ['Production'] })

    single = recordFormReducer(single, {
      type: 'toggle-choice',
      fieldId: 'f_env',
      value: 'Production',
      multiple: false,
      baseline: ['Production', 'Test']
    })
    expect(single.fieldEdits.f_env).toEqual({ op: 'set', raw: [] })

    // Cleared baseline behaves as empty before toggling
    single = recordFormReducer(single, { type: 'clear-field', fieldId: 'f_env' })
    single = recordFormReducer(single, {
      type: 'toggle-choice',
      fieldId: 'f_env',
      value: 'Test',
      multiple: true,
      baseline: ['Production', 'Test']
    })
    expect(single.fieldEdits.f_env).toEqual({ op: 'set', raw: ['Test'] })
  })

  it('blocks sensitive drafts when policy downgrades, tightens, removes field, or changes kind; ignores cosmetic edits and keeps existing encrypted fields encrypted', () => {
    const schemaDowngraded: SchemaConfig = {
      ...TEST_SCHEMA,
      templates: {
        t_key: {
          ...TEST_SCHEMA.templates.t_key!,
          fields: TEST_SCHEMA.templates.t_key!.fields.map((f) =>
            f.id === 'f_opt_enc' ? { id: f.id, protection: 'public' as const } : f
          )
        }
      }
    }
    const schemaTightened: SchemaConfig = {
      ...TEST_SCHEMA,
      templates: {
        t_key: {
          ...TEST_SCHEMA.templates.t_key!,
          fields: TEST_SCHEMA.templates.t_key!.fields.map((f) =>
            f.id === 'f_memo' ? { id: f.id, multiline: true, protection: 'encrypted' as const } : f
          )
        }
      }
    }
    const schemaRemoved: SchemaConfig = {
      ...TEST_SCHEMA,
      templates: {
        t_key: {
          ...TEST_SCHEMA.templates.t_key!,
          fields: TEST_SCHEMA.templates.t_key!.fields.filter((f) => f.id !== 'f_opt_enc')
        }
      }
    }
    const schemaKindChanged: SchemaConfig = {
      ...TEST_SCHEMA,
      fields: {
        ...TEST_SCHEMA.fields,
        f_memo: { ...TEST_SCHEMA.fields.f_memo!, kind: 'number' }
      }
    }
    const schemaCosmetic: SchemaConfig = {
      ...TEST_SCHEMA,
      fields: {
        ...TEST_SCHEMA.fields,
        f_opt_enc: { ...TEST_SCHEMA.fields.f_opt_enc!, name: 'Recovery hint (new alias)' }
      }
    }

    // 1. Create mode: encrypted -> public downgrade must block & never emit in publicValues
    let createState = createInitialRecordFormState('create', 't_key')
    createState = recordFormReducer(createState, {
      type: 'set-field',
      fieldId: 'f_name',
      raw: 'Account',
      policy: captureFieldPolicy(TEST_SCHEMA, 't_key', 'f_name')
    })
    createState = recordFormReducer(createState, {
      type: 'set-field',
      fieldId: 'f_secret',
      raw: 'pw-123',
      policy: captureFieldPolicy(TEST_SCHEMA, 't_key', 'f_secret')
    })
    createState = recordFormReducer(createState, {
      type: 'set-field',
      fieldId: 'f_count',
      raw: '1',
      policy: captureFieldPolicy(TEST_SCHEMA, 't_key', 'f_count')
    })
    createState = recordFormReducer(createState, {
      type: 'set-field',
      fieldId: 'f_enabled',
      raw: false,
      policy: captureFieldPolicy(TEST_SCHEMA, 't_key', 'f_enabled')
    })
    createState = recordFormReducer(createState, {
      type: 'set-field',
      fieldId: 'f_opt_enc',
      raw: 'SENSITIVE_CREATE_DRAFT',
      policy: captureFieldPolicy(TEST_SCHEMA, 't_key', 'f_opt_enc')
    })
    // Subsequent keystroke after downgrade must NOT overwrite original policy
    createState = recordFormReducer(createState, {
      type: 'set-field',
      fieldId: 'f_opt_enc',
      raw: 'SENSITIVE_CREATE_DRAFT_2',
      policy: captureFieldPolicy(schemaDowngraded, 't_key', 'f_opt_enc')
    })
    expect(detectDraftPolicyConflicts(createState, schemaDowngraded)).toEqual({
      f_opt_enc: { fieldId: 'f_opt_enc', reason: 'downgraded-to-public' }
    })
    const createBlocked = compileRecordFormSubmission(createState, schemaDowngraded)
    expect(createBlocked.ok).toBe(false)
    if (createBlocked.ok) throw new Error('Expected downgraded create to fail')
    expect(createBlocked.policyConflicts).toEqual({
      f_opt_enc: { fieldId: 'f_opt_enc', reason: 'downgraded-to-public' }
    })
    expect(createBlocked.firstErrorKey).toBe('field:f_opt_enc')

    // Cosmetic rename must NOT conflict
    expect(detectDraftPolicyConflicts(createState, schemaCosmetic)).toEqual({})

    // Blur/lock must wipe sensitiveAtStart draft even when caller only passes current schema's sensitive IDs
    const afterBlurDowngraded = recordFormReducer(createState, {
      type: 'clear-sensitive-drafts',
      sensitiveFieldIds: new Set(['f_secret'])
    })
    expect(afterBlurDowngraded.fieldEdits.f_opt_enc).toBeUndefined()
    expect(afterBlurDowngraded.fieldEdits.f_name).toEqual({ op: 'set', raw: 'Account' })

    // 2. Edit empty encrypted field: encrypted -> public downgrade blocks & never enters publicFieldOps
    const emptyOptRecord: ParsedRecord = {
      ...EXISTING_RECORD,
      fields: {
        ...EXISTING_RECORD.fields,
        f_opt_enc: { fieldId: 'f_opt_enc', state: 'empty' }
      }
    }
    let editEmpty = createInitialRecordFormState('edit', 't_key', emptyOptRecord)
    editEmpty = recordFormReducer(editEmpty, {
      type: 'set-field',
      fieldId: 'f_opt_enc',
      raw: 'SENSITIVE_EDIT_EMPTY_DRAFT',
      policy: captureFieldPolicy(TEST_SCHEMA, 't_key', 'f_opt_enc', emptyOptRecord)
    })
    expect(detectDraftPolicyConflicts(editEmpty, schemaDowngraded, emptyOptRecord)).toEqual({
      f_opt_enc: { fieldId: 'f_opt_enc', reason: 'downgraded-to-public' }
    })
    expect(detectDraftPolicyConflicts(editEmpty, schemaRemoved, emptyOptRecord)).toEqual({
      f_opt_enc: { fieldId: 'f_opt_enc', reason: 'removed-from-template' }
    })
    const editBlocked = compileRecordFormSubmission(editEmpty, schemaDowngraded, emptyOptRecord)
    expect(editBlocked.ok).toBe(false)

    // 3. Existing encrypted field stays encrypted when template switches back to public (no conflict)
    let editExistingEnc = createInitialRecordFormState('edit', 't_key', EXISTING_RECORD)
    editExistingEnc = recordFormReducer(editExistingEnc, {
      type: 'set-field',
      fieldId: 'f_opt_enc',
      raw: 'NEW_CIPHER_VALUE',
      isEncryptedExisting: true,
      policy: captureFieldPolicy(TEST_SCHEMA, 't_key', 'f_opt_enc', EXISTING_RECORD)
    })
    expect(detectDraftPolicyConflicts(editExistingEnc, schemaDowngraded, EXISTING_RECORD)).toEqual(
      {}
    )
    const keepEnc = compileRecordFormSubmission(editExistingEnc, schemaDowngraded, EXISTING_RECORD)
    expect(keepEnc.ok).toBe(true)
    if (!keepEnc.ok || keepEnc.submission.mode !== 'edit') {
      throw new Error('Expected valid edit submission keeping existing ciphertext encrypted')
    }
    expect(keepEnc.submission.publicFieldOps.f_opt_enc).toBeUndefined()
    expect(keepEnc.submission.pendingEncryptFieldOps).toEqual([
      { fieldId: 'f_opt_enc', kind: 'text', value: 'NEW_CIPHER_VALUE' }
    ])

    // 4. Public -> encrypted tightening and kind change block edited field
    let editMemo = createInitialRecordFormState('edit', 't_key', EXISTING_RECORD)
    editMemo = recordFormReducer(editMemo, {
      type: 'set-field',
      fieldId: 'f_memo',
      raw: 'updated memo',
      policy: captureFieldPolicy(TEST_SCHEMA, 't_key', 'f_memo', EXISTING_RECORD)
    })
    expect(detectDraftPolicyConflicts(editMemo, schemaTightened, EXISTING_RECORD)).toEqual({
      f_memo: { fieldId: 'f_memo', reason: 'tightened-to-encrypted' }
    })
    expect(detectDraftPolicyConflicts(editMemo, schemaKindChanged, EXISTING_RECORD)).toEqual({
      f_memo: { fieldId: 'f_memo', reason: 'kind-changed' }
    })
    // Untouched field policy change does NOT block editing f_memo
    expect(detectDraftPolicyConflicts(editMemo, schemaDowngraded, EXISTING_RECORD)).toEqual({})
  })

  it('preserves typed boolean and ordered choice encrypted drafts on create, edit, and clear', () => {
    const schemaEncTyped: SchemaConfig = {
      ...TEST_SCHEMA,
      templates: {
        t_key: {
          ...TEST_SCHEMA.templates.t_key!,
          fields: TEST_SCHEMA.templates.t_key!.fields.map((f) =>
            f.id === 'f_enabled'
              ? { id: f.id, required: true, protection: 'encrypted' as const }
              : f.id === 'f_env'
                ? { id: f.id, protection: 'encrypted' as const }
                : f
          )
        }
      }
    }

    // Create with required encrypted boolean=false and encrypted multi-choice array
    let state = createInitialRecordFormState('create', 't_key')
    state = recordFormReducer(state, { type: 'set-field', fieldId: 'f_name', raw: 'Typed Enc' })
    state = recordFormReducer(state, { type: 'set-field', fieldId: 'f_secret', raw: 'pw' })
    state = recordFormReducer(state, { type: 'set-field', fieldId: 'f_count', raw: '2' })
    state = recordFormReducer(state, { type: 'set-field', fieldId: 'f_enabled', raw: false })
    state = recordFormReducer(state, {
      type: 'set-field',
      fieldId: 'f_env',
      raw: ['Test', 'Production']
    })
    state = recordFormReducer(state, {
      type: 'add-local',
      id: 'x_flag',
      name: 'Flag',
      kind: 'boolean',
      encrypt: true
    })
    state = recordFormReducer(state, { type: 'update-local', id: 'x_flag', patch: { raw: false } })
    state = recordFormReducer(state, {
      type: 'add-local',
      id: 'x_tags',
      name: 'Tags',
      kind: 'choice',
      encrypt: true
    })
    state = recordFormReducer(state, {
      type: 'update-local',
      id: 'x_tags',
      patch: { raw: ['Production', 'Test'] }
    })

    const created = compileRecordFormSubmission(state, schemaEncTyped)
    expect(created.ok).toBe(true)
    if (!created.ok || created.submission.mode !== 'create') {
      throw new Error('Expected valid typed encrypted create submission')
    }
    expect(created.submission.publicValues).toEqual({ f_name: 'Typed Enc', f_count: 2 })
    expect(created.submission.pendingEncryptFields).toEqual([
      { fieldId: 'f_secret', kind: 'password', value: 'pw' },
      { fieldId: 'f_enabled', kind: 'boolean', value: false },
      { fieldId: 'f_env', kind: 'choice', value: ['Test', 'Production'] }
    ])
    expect(created.submission.pendingEncryptLocalFields).toEqual([
      { id: 'x_flag', name: 'Flag', kind: 'boolean', value: false },
      { id: 'x_tags', name: 'Tags', kind: 'choice', value: ['Production', 'Test'] }
    ])

    // Blur/lock clears new local encrypted choice draft to [] (not string '')
    const afterBlur = recordFormReducer(state, {
      type: 'clear-sensitive-drafts',
      sensitiveFieldIds: new Set(['f_secret', 'f_enabled', 'f_env'])
    })
    expect(afterBlur.localDrafts.find((d) => d.id === 'x_tags')?.raw).toEqual([])
    expect(afterBlur.localDrafts.find((d) => d.id === 'x_flag')?.raw).toBe('')

    // String "false" / "Production" must fail validation
    let bad = createInitialRecordFormState('create', 't_key')
    bad = recordFormReducer(bad, { type: 'set-field', fieldId: 'f_enabled', raw: 'false' })
    bad = recordFormReducer(bad, { type: 'set-field', fieldId: 'f_env', raw: 'Production' })
    const badRes = compileRecordFormSubmission(bad, schemaEncTyped)
    expect(badRes.ok).toBe(false)
    if (badRes.ok) throw new Error('Expected validation failure for string boolean/choice')
    expect(badRes.errors['field:f_enabled']).toMatchObject({ code: 'invalid-boolean' })
    expect(badRes.errors['field:f_env']).toMatchObject({ code: 'invalid-choice' })
  })

  it('clears startedFieldPolicies on empty encrypted choice [] and preserves local rename touched flag on blur', () => {
    let state = createInitialRecordFormState('edit', 't_key', EXISTING_RECORD)
    state = recordFormReducer(state, {
      type: 'set-field',
      fieldId: 'f_env',
      raw: ['Production'],
      isEncryptedExisting: true,
      policy: captureFieldPolicy(TEST_SCHEMA, 't_key', 'f_env', EXISTING_RECORD)
    })
    expect(state.startedFieldPolicies.f_env).toBeDefined()
    state = recordFormReducer(state, {
      type: 'set-field',
      fieldId: 'f_env',
      raw: [],
      isEncryptedExisting: true
    })
    expect(state.fieldEdits.f_env).toBeUndefined()
    expect(state.startedFieldPolicies.f_env).toBeUndefined()

    // Rename existing encrypted local field (raw stays '') then blur: name edit stays touched
    let localState = createInitialRecordFormState('edit', 't_key', EXISTING_RECORD)
    localState = recordFormReducer(localState, {
      type: 'update-local',
      id: 'x_pin',
      patch: { name: 'New PIN Label' }
    })
    localState = recordFormReducer(localState, {
      type: 'clear-sensitive-drafts',
      sensitiveFieldIds: new Set(['f_secret', 'f_opt_enc'])
    })
    const pinDraft = localState.localDrafts.find((d) => d.id === 'x_pin')
    expect(pinDraft?.name).toBe('New PIN Label')
    expect(pinDraft?.raw).toBe('')
    expect(pinDraft?.touched).toBe(true)
    const compiled = compileRecordFormSubmission(localState, TEST_SCHEMA, EXISTING_RECORD)
    expect(compiled.ok).toBe(true)
    if (!compiled.ok || compiled.submission.mode !== 'edit') {
      throw new Error('Expected valid rename-only submission after blur')
    }
    expect(compiled.submission.publicLocalOps).toEqual([
      {
        op: 'upsert',
        entry: { id: 'x_pin', name: 'New PIN Label', kind: 'password', encrypted: 'cb1:k:iv:pin' }
      }
    ])
  })

  it('keeps encryption intent on blur for existing public local, wipes edited/new secrets while blocking save, and skips no-op toggle-back', () => {
    const record: ParsedRecord = {
      ...EXISTING_RECORD,
      localFields: [{ id: 'x9', name: 'Ticket', kind: 'text', value: 'OPS-42' }]
    }

    // 1. existing public local toggled encrypt: true + blur preserves conversion op
    let state = createInitialRecordFormState('edit', 't_key', record)
    state = recordFormReducer(state, {
      type: 'update-local',
      id: 'x9',
      patch: { encrypt: true }
    })
    state = recordFormReducer(state, {
      type: 'set-field',
      fieldId: 'f_name',
      raw: 'Updated'
    })
    const beforeBlur = compileRecordFormSubmission(state, TEST_SCHEMA, record)
    expect(beforeBlur.ok).toBe(true)
    if (!beforeBlur.ok || beforeBlur.submission.mode !== 'edit') {
      throw new Error('Expected valid edit submission before blur')
    }
    expect(beforeBlur.submission.pendingEncryptLocalOps).toHaveLength(1)

    state = recordFormReducer(state, {
      type: 'clear-sensitive-drafts',
      sensitiveFieldIds: new Set(['f_secret', 'f_opt_enc'])
    })
    const x9AfterBlur = state.localDrafts.find((d) => d.id === 'x9')
    expect(x9AfterBlur?.encrypt).toBe(true)
    expect(x9AfterBlur?.touched).toBe(true)
    const afterBlur = compileRecordFormSubmission(state, TEST_SCHEMA, record)
    expect(afterBlur.ok).toBe(true)
    if (!afterBlur.ok || afterBlur.submission.mode !== 'edit') {
      throw new Error('Expected valid edit submission after blur')
    }
    expect(afterBlur.submission.hasChanges).toBe(true)
    expect(afterBlur.submission.publicFieldOps).toEqual({
      f_name: { op: 'set', value: 'Updated' }
    })
    expect(afterBlur.submission.pendingEncryptLocalOps).toEqual([
      { id: 'x9', name: 'Ticket', kind: 'text', value: 'OPS-42' }
    ])

    // 2. Toggle encrypt: true only (no other edits) still emits hasChanges: true + pendingEncryptLocalOps
    let encOnly = createInitialRecordFormState('edit', 't_key', record)
    encOnly = recordFormReducer(encOnly, {
      type: 'update-local',
      id: 'x9',
      patch: { encrypt: true }
    })
    const encOnlyRes = compileRecordFormSubmission(encOnly, TEST_SCHEMA, record)
    expect(encOnlyRes.ok).toBe(true)
    if (!encOnlyRes.ok || encOnlyRes.submission.mode !== 'edit') {
      throw new Error('Expected valid encrypt-only submission')
    }
    expect(encOnlyRes.submission.hasChanges).toBe(true)
    expect(encOnlyRes.submission.pendingEncryptLocalOps).toEqual([
      { id: 'x9', name: 'Ticket', kind: 'text', value: 'OPS-42' }
    ])

    // 3. Toggle encrypt: true then back to false with no other edits emits no-op upsert skip
    const toggleBack = recordFormReducer(encOnly, {
      type: 'update-local',
      id: 'x9',
      patch: { encrypt: false }
    })
    const toggleBackRes = compileRecordFormSubmission(toggleBack, TEST_SCHEMA, record)
    expect(toggleBackRes.ok).toBe(true)
    if (!toggleBackRes.ok || toggleBackRes.submission.mode !== 'edit') {
      throw new Error('Expected valid toggle-back submission')
    }
    expect(toggleBackRes.submission.hasChanges).toBe(false)
    expect(toggleBackRes.submission.publicLocalOps).toEqual([])

    // 4. Existing public local whose value WAS edited before blur wipes raw, keeps encrypt & touched, blocks save
    let editedPub = createInitialRecordFormState('edit', 't_key', record)
    editedPub = recordFormReducer(editedPub, {
      type: 'update-local',
      id: 'x9',
      patch: { encrypt: true, raw: 'NEW-SECRET-VALUE' }
    })
    editedPub = recordFormReducer(editedPub, {
      type: 'clear-sensitive-drafts',
      sensitiveFieldIds: new Set(['f_secret'])
    })
    const editedAfterBlur = editedPub.localDrafts.find((d) => d.id === 'x9')
    expect(editedAfterBlur?.raw).toBe('')
    expect(editedAfterBlur?.encrypt).toBe(true)
    expect(editedAfterBlur?.touched).toBe(true)
    const editedBlocked = compileRecordFormSubmission(editedPub, TEST_SCHEMA, record)
    expect(editedBlocked.ok).toBe(false)
    if (editedBlocked.ok) throw new Error('Expected edited blurred secret local to block save')
    expect(editedBlocked.errors['local:x9']).toMatchObject({ kind: 'local-validation' })

    // 5. New local with secret cleared on blur stays isNew/encrypt/touched and blocks save until re-entered
    let newLocal = createInitialRecordFormState('edit', 't_key', record)
    newLocal = recordFormReducer(newLocal, {
      type: 'add-local',
      id: 'x_new_sec',
      name: 'API Token',
      kind: 'text',
      encrypt: true
    })
    newLocal = recordFormReducer(newLocal, {
      type: 'update-local',
      id: 'x_new_sec',
      patch: { raw: 'tok-synth' }
    })
    newLocal = recordFormReducer(newLocal, {
      type: 'clear-sensitive-drafts',
      sensitiveFieldIds: new Set(['f_secret'])
    })
    const newAfterBlur = newLocal.localDrafts.find((d) => d.id === 'x_new_sec')
    expect(newAfterBlur?.isNew).toBe(true)
    expect(newAfterBlur?.encrypt).toBe(true)
    expect(newAfterBlur?.touched).toBe(true)
    expect(newAfterBlur?.raw).toBe('')
    const newBlocked = compileRecordFormSubmission(newLocal, TEST_SCHEMA, record)
    expect(newBlocked.ok).toBe(false)
    if (newBlocked.ok) throw new Error('Expected blurred new secret local to block save')
    expect(newBlocked.errors['local:x_new_sec']).toMatchObject({ kind: 'local-validation' })

    // 6. Existing encrypted local wipes replacement raw on blur and preserves touched only if renamed
    let encLocal = createInitialRecordFormState('edit', 't_key', EXISTING_RECORD)
    encLocal = recordFormReducer(encLocal, {
      type: 'update-local',
      id: 'x_pin',
      patch: { raw: '8888' }
    })
    encLocal = recordFormReducer(encLocal, {
      type: 'clear-sensitive-drafts',
      sensitiveFieldIds: new Set(['f_secret'])
    })
    expect(encLocal.localDrafts.find((d) => d.id === 'x_pin')?.raw).toBe('')
    expect(encLocal.localDrafts.find((d) => d.id === 'x_pin')?.touched).toBe(false)
  })

  it('binds customChoiceDrafts policy from first keystroke, blocks downgraded submit, and clears sensitive drafts on blur/revert/clear', () => {
    const schemaEncEnv: SchemaConfig = {
      ...TEST_SCHEMA,
      templates: {
        t_key: {
          ...TEST_SCHEMA.templates.t_key!,
          fields: TEST_SCHEMA.templates.t_key!.fields.map((f) =>
            f.id === 'f_env' ? { id: f.id, protection: 'encrypted' as const } : f
          )
        }
      }
    }
    const schemaDowngraded = TEST_SCHEMA

    let state = createInitialRecordFormState('create', 't_key')
    state = recordFormReducer(state, {
      type: 'set-custom-choice-draft',
      fieldId: 'f_env',
      value: 'DEMO42',
      policy: captureFieldPolicy(schemaEncEnv, 't_key', 'f_env')
    })
    state = recordFormReducer(state, {
      type: 'set-custom-choice-draft',
      fieldId: 'f_name',
      value: 'PUBLIC_DRAFT',
      policy: captureFieldPolicy(schemaEncEnv, 't_key', 'f_name')
    })
    expect(state.customChoiceDrafts).toEqual({
      f_env: 'DEMO42',
      f_name: 'PUBLIC_DRAFT'
    })
    // Subsequent keystroke after downgrade must not overwrite original sensitive policy
    state = recordFormReducer(state, {
      type: 'set-custom-choice-draft',
      fieldId: 'f_env',
      value: 'DEMO42-B',
      policy: captureFieldPolicy(schemaDowngraded, 't_key', 'f_env')
    })
    expect(detectDraftPolicyConflicts(state, schemaDowngraded)).toEqual({
      f_env: { fieldId: 'f_env', reason: 'downgraded-to-public' }
    })
    const blocked = compileRecordFormSubmission(state, schemaDowngraded)
    expect(blocked.ok).toBe(false)
    if (blocked.ok) throw new Error('Expected downgraded custom choice draft to block submit')
    expect(blocked.policyConflicts).toEqual({
      f_env: { fieldId: 'f_env', reason: 'downgraded-to-public' }
    })

    // Blur clears sensitive customChoiceDrafts while preserving unrelated public customChoiceDrafts
    const afterBlur = recordFormReducer(state, {
      type: 'clear-sensitive-drafts',
      sensitiveFieldIds: new Set()
    })
    expect(afterBlur.customChoiceDrafts).toEqual({ f_name: 'PUBLIC_DRAFT' })
    expect(afterBlur.startedFieldPolicies.f_env).toBeUndefined()

    // Empty draft clears policy when field has no fieldEdit; revert/clear also delete customChoiceDrafts
    const cleared = recordFormReducer(state, {
      type: 'set-custom-choice-draft',
      fieldId: 'f_env',
      value: ''
    })
    expect(cleared.customChoiceDrafts.f_env).toBeUndefined()
    expect(cleared.startedFieldPolicies.f_env).toBeUndefined()
    expect(
      recordFormReducer(state, { type: 'revert-field', fieldId: 'f_env' }).customChoiceDrafts.f_env
    ).toBeUndefined()
    expect(
      recordFormReducer(state, { type: 'clear-field', fieldId: 'f_env' }).customChoiceDrafts.f_env
    ).toBeUndefined()
  })
})
