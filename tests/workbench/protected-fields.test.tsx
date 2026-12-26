// @vitest-environment happy-dom
import { act, fireEvent, render, waitFor, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createObsidianVaultIO,
  initializeDataDirectory,
  saveDirectorySchema,
  saveDirectorySettings
} from '@/directory'
import CabinetPlugin from '@/main'
import { buildStarterPresetConfigs } from '@/presets'
import type { SchemaConfig } from '@/records'
import { CabinetSettingsPanel, MASKED_RECOVERY_PLACEHOLDER } from '@/settings'
import { generateTotpCode } from '@/totp'

import { createInMemoryApp, setStubLanguage } from '../fixtures/obsidian-stub'
import {
  asObsidianApp,
  asObsidianVault,
  createDeferred,
  TEST_KDF_ITERATIONS,
  TEST_MANIFEST
} from '../fixtures/plugin'
import { cleanupWorkbench, findDetailRow, openRecordDetail, openWorkbench } from './fixtures'

afterEach(cleanupWorkbench)

function clickRecordRow(title: string) {
  const table = document.body.querySelector('table')!
  const row = within(table).getByText(title).closest('tr')!
  const selectBtn = row.querySelector<HTMLButtonElement>('button[data-slot="record-select-btn"]')!
  fireEvent.click(selectBtn)
}

describe('Revealing and copying protected values', () => {
  it('reveals live TOTP code (wiping on blur) and opt-in recovery codes line-by-line copy view', async () => {
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const { schema } = buildStarterPresetConfigs('en')
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      includeStarterPresets: true,
      displayLanguage: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      await openWorkbench(app)

      // Create Login Account with TOTP seed + multiline Recovery Codes
      fireEvent.click(within(document.body).getAllByRole('button', { name: 'New record' })[0]!)
      const editor = await within(document.body).findByRole('dialog')
      fireEvent.change(within(editor).getByLabelText('Name'), {
        target: { value: 'GitHub Main' }
      })
      fireEvent.change(within(editor).getByLabelText(/TOTP Seed/, { selector: 'input' }), {
        target: { value: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' }
      })
      fireEvent.change(within(editor).getByLabelText(/Recovery Codes/, { selector: 'textarea' }), {
        target: { value: 'CODE-1111\n\nCODE-2222' }
      })
      fireEvent.click(within(editor).getByRole('button', { name: 'Save' }))

      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())
      expect((await within(document.body).findAllByText('GitHub Main')).length).toBeGreaterThan(0)
      expect(schema.fields.f_totp?.kind).toBe('totp')

      // Reveal TOTP -> shows 6-digit code
      await openRecordDetail()
      fireEvent.click(within(document.body).getByRole('button', { name: 'Show TOTP Seed' }))
      await waitFor(() => {
        expect(within(document.body).getByRole('button', { name: 'Copy code' })).toBeTruthy()
      })
      expect(within(document.body).getByText(/^\d{6}$/)).toBeTruthy()

      // Reveal Recovery Codes -> default raw pre, toggle line-by-line copy view
      fireEvent.click(within(document.body).getByRole('button', { name: 'Show Recovery Codes' }))
      await waitFor(() => {
        expect(
          within(document.body).getByRole('button', { name: 'Line-by-line copy' })
        ).toBeTruthy()
      })
      fireEvent.click(within(document.body).getByRole('button', { name: 'Line-by-line copy' }))
      fireEvent.click(within(document.body).getByRole('button', { name: 'Copy line 3' }))
      expect(writeText).toHaveBeenCalledWith('CODE-2222')

      // Window blur wipes both revealed TOTP code and recovery codes immediately
      act(() => {
        plugin.store.getState().notifyWindowBlur()
      })
      await waitFor(() => {
        expect(within(document.body).queryByRole('button', { name: 'Copy code' })).toBeNull()
        expect(
          within(document.body).queryByRole('button', { name: 'Line-by-line copy' })
        ).toBeNull()
      })
    } finally {
      plugin.unload()
    }
  })

  it('copies generated TOTP code (never raw seed or URI) across template, removed, and local scopes, masked or revealed, and updates across period boundary', async () => {
    setStubLanguage('en')
    const base32Seed = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
    const otpauthUri =
      'otpauth://totp/Cabinet:demo?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&digits=8&period=30&algorithm=SHA1'
    const t0 = 1_700_000_010_000
    const t1 = t0 + 30_000
    let fakeNow = t0
    vi.spyOn(Date, 'now').mockImplementation(() => fakeNow)

    const expectedUriT0 = await generateTotpCode(otpauthUri, t0)
    const expectedUriT1 = await generateTotpCode(otpauthUri, t1)
    const expectedSeedT0 = await generateTotpCode(base32Seed, t0)
    if (!expectedUriT0.ok || !expectedUriT1.ok || !expectedSeedT0.ok) {
      throw new Error('Expected valid fixture TOTP codes')
    }
    expect(expectedUriT0.code).toHaveLength(8)
    expect(expectedUriT0.code).not.toBe(expectedUriT1.code)

    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const initialSchema: SchemaConfig = {
      ...init.inspection.schema,
      fields: {
        f_title: { name: 'Title', kind: 'text', property: 'title' },
        f_totp: { name: 'TOTP Main', kind: 'totp', property: 'totp_main' },
        f_totp_old: { name: 'TOTP Removed', kind: 'totp', property: 'totp_old' }
      },
      templates: {
        t_login: {
          name: 'Login',
          enabled: true,
          fields: [{ id: 'f_title', required: true }, { id: 'f_totp' }, { id: 'f_totp_old' }]
        }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', initialSchema, init.inspection.schemaRaw)
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const actions = plugin.createWorkbenchActions()
      const created = await actions.createRecord({
        mode: 'create',
        templateId: 't_login',
        publicValues: { f_title: 'TotpRecord' },
        pendingEncryptFields: [
          { fieldId: 'f_totp', kind: 'totp', value: otpauthUri },
          { fieldId: 'f_totp_old', kind: 'totp', value: base32Seed }
        ],
        publicLocalFields: [],
        pendingEncryptLocalFields: [
          { id: 'x_totp_loc', name: 'TOTP Local', kind: 'totp', value: base32Seed }
        ]
      })
      if (!created.ok) throw new Error('Expected created record')

      // Remove f_totp_old from template so it becomes a removed historical field
      const schemaWithoutOld: SchemaConfig = {
        ...initialSchema,
        templates: {
          t_login: {
            ...initialSchema.templates.t_login!,
            fields: [{ id: 'f_title', required: true }, { id: 'f_totp' }]
          }
        }
      }
      const savedSchemaRes = await actions.saveSchema(schemaWithoutOld)
      expect(savedSchemaRes).toEqual({ ok: true })

      await openWorkbench(app)
      expect((await within(document.body).findAllByText('TotpRecord')).length).toBeGreaterThan(0)
      await openRecordDetail()

      // 1. Masked copy on template TOTP must copy 8-digit generated code, NEVER otpauth URI
      const totpMainRow = findDetailRow('TOTP Main')
      fireEvent.click(within(totpMainRow).getByRole('button', { name: 'Copy' }))
      await waitFor(() => {
        expect(writeText).toHaveBeenCalledTimes(1)
      })
      expect(writeText).toHaveBeenLastCalledWith(expectedUriT0.code)
      expect(writeText.mock.calls.flat().join('\n')).not.toContain('otpauth://')
      expect(writeText.mock.calls.flat().join('\n')).not.toContain(base32Seed)

      // 2. Reveal template TOTP, advance clock across period boundary, click Copy code -> fresh code
      fireEvent.click(within(totpMainRow).getByRole('button', { name: 'Show TOTP Main' }))
      await waitFor(() => {
        expect(within(totpMainRow).getByRole('button', { name: 'Copy code' })).toBeTruthy()
      })
      fakeNow = t1
      fireEvent.click(within(totpMainRow).getByRole('button', { name: 'Copy code' }))
      await waitFor(() => {
        expect(writeText).toHaveBeenCalledTimes(2)
      })
      expect(writeText).toHaveBeenLastCalledWith(expectedUriT1.code)

      // 3. Removed TOTP field: reveal shows TOTP code panel (NOT seed), copy writes code
      fakeNow = t0
      const totpOldRow = findDetailRow('TOTP Removed')
      fireEvent.click(within(totpOldRow).getByRole('button', { name: 'Show TOTP Removed' }))
      await waitFor(() => {
        expect(within(totpOldRow).getByRole('button', { name: 'Copy code' })).toBeTruthy()
      })
      expect(totpOldRow.textContent).not.toContain(base32Seed)
      fireEvent.click(within(totpOldRow).getByRole('button', { name: 'Copy code' }))
      await waitFor(() => {
        expect(writeText).toHaveBeenCalledTimes(3)
      })
      expect(writeText).toHaveBeenLastCalledWith(expectedSeedT0.code)

      // 4. Local TOTP field: reveal shows TOTP code panel (NOT seed), copy writes code
      const totpLocalRow = findDetailRow('TOTP Local')
      fireEvent.click(within(totpLocalRow).getByRole('button', { name: 'Show TOTP Local' }))
      await waitFor(() => {
        expect(within(totpLocalRow).getByRole('button', { name: 'Copy code' })).toBeTruthy()
      })
      expect(totpLocalRow.textContent).not.toContain(base32Seed)
      fireEvent.click(within(totpLocalRow).getByRole('button', { name: 'Copy code' }))
      await waitFor(() => {
        expect(writeText).toHaveBeenCalledTimes(4)
      })
      expect(writeText).toHaveBeenLastCalledWith(expectedSeedT0.code)

      // 5. Invalid seed & blur during copy produce zero extra clipboard writes
      const badLocal = await actions.updateRecord(
        created.data.path,
        plugin.store.getState().snapshotsByPath[created.data.path]!,
        {
          mode: 'edit',
          hasChanges: true,
          publicFieldOps: {},
          pendingEncryptFieldOps: [],
          publicLocalOps: [],
          pendingEncryptLocalOps: [
            { id: 'x_totp_loc', name: 'TOTP Local', kind: 'totp', value: 'NOT-BASE32!!!' }
          ]
        }
      )
      expect(badLocal.ok).toBe(true)
      await waitFor(() => {
        const updatedRow = findDetailRow('TOTP Local')
        expect(within(updatedRow).getByRole('button', { name: 'Copy' })).toBeTruthy()
      })
      fireEvent.click(within(findDetailRow('TOTP Local')).getByRole('button', { name: 'Copy' }))
      await waitFor(() => {
        expect(within(document.body).getByText('Invalid TOTP seed or otpauth URI.')).toBeTruthy()
      })
      expect(writeText).toHaveBeenCalledTimes(4)
    } finally {
      plugin.unload()
    }
  })

  it('masks multiline sensitive textareas with cb-secret-masked, blocks copy/cut while masked, and preserves exact text on save', async () => {
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      includeStarterPresets: true,
      displayLanguage: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      await openWorkbench(app)

      fireEvent.click(within(document.body).getAllByRole('button', { name: 'New record' })[0]!)
      const editor = await within(document.body).findByRole('dialog')
      const recoveryTextarea = within(editor).getByLabelText<HTMLTextAreaElement>(
        /Recovery Codes/,
        { selector: 'textarea' }
      )
      const exactMultiline = '  LINE-1  \n\nLINE-2\nLINE-3  '
      fireEvent.change(within(editor).getByLabelText('Name'), { target: { value: 'SecretBox' } })
      fireEvent.change(recoveryTextarea, { target: { value: exactMultiline } })

      // Masked by default
      expect(recoveryTextarea.getAttribute('data-masked')).toBe('true')
      expect(recoveryTextarea.className).toContain('cb-secret-masked')
      expect(recoveryTextarea.getAttribute('autocomplete')).toBe('off')
      expect(recoveryTextarea.getAttribute('spellcheck')).toBe('false')

      // Copy and cut are blocked while masked
      const copyEvent = new Event('copy', { bubbles: true, cancelable: true })
      recoveryTextarea.dispatchEvent(copyEvent)
      expect(copyEvent.defaultPrevented).toBe(true)

      const cutEvent = new Event('cut', { bubbles: true, cancelable: true })
      recoveryTextarea.dispatchEvent(cutEvent)
      expect(cutEvent.defaultPrevented).toBe(true)

      // Toggle reveal -> unmasked and copy allowed
      fireEvent.click(within(editor).getByRole('button', { name: 'Show Recovery Codes' }))
      expect(recoveryTextarea.getAttribute('data-masked')).toBe('false')
      expect(recoveryTextarea.className).not.toContain('cb-secret-masked')
      const revealedCopyEvent = new Event('copy', { bubbles: true, cancelable: true })
      recoveryTextarea.dispatchEvent(revealedCopyEvent)
      expect(revealedCopyEvent.defaultPrevented).toBe(false)

      // Toggle hide again -> masked again, value unchanged (no mask bullets)
      fireEvent.click(within(editor).getByRole('button', { name: 'Hide Recovery Codes' }))
      expect(recoveryTextarea.getAttribute('data-masked')).toBe('true')
      expect(recoveryTextarea.value).toBe(exactMultiline)

      fireEvent.click(within(editor).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())

      const records = Object.values(plugin.store.getState().recordsByPath)
      expect(records).toHaveLength(1)
      const rec = records[0]!
      const enc = rec.fields.f_recovery_codes?.encrypted
      expect(enc).toBeDefined()
      const dec = await plugin.protection.decryptField(
        enc!,
        {
          recordId: rec.recordId,
          scope: 'field',
          targetId: 'f_recovery_codes',
          expectedKind: 'password'
        },
        plugin.systemAuth
      )
      expect(dec).toEqual({ ok: true, value: exactMultiline })
    } finally {
      plugin.unload()
    }
  })

  it('succeeds on first masked TOTP copy when requireSystemAuth is enabled and viewVerified starts false', async () => {
    setStubLanguage('en')
    const base32Seed = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
    const t0 = 1_700_000_010_000
    vi.spyOn(Date, 'now').mockReturnValue(t0)
    const expectedT0 = await generateTotpCode(base32Seed, t0)
    if (!expectedT0.ok) throw new Error('Expected valid fixture TOTP code')

    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const schema: SchemaConfig = {
      ...init.inspection.schema,
      fields: {
        f_title: { name: 'Title', kind: 'text', property: 'title' },
        f_totp: { name: 'TOTP Main', kind: 'totp', property: 'totp_main' }
      },
      templates: {
        t_login: {
          name: 'Login',
          enabled: true,
          fields: [{ id: 'f_title', required: true }, { id: 'f_totp' }]
        }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', schema, init.inspection.schemaRaw)
    await saveDirectorySettings(
      io,
      'Cabinet',
      { ...init.inspection.settings, requireSystemAuth: true },
      init.inspection.settingsRaw
    )
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      const authSpy = vi.spyOn(plugin.systemAuth, 'authenticate').mockResolvedValue({ ok: true })
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      expect(plugin.store.getState().viewVerified).toBe(false)
      const actions = plugin.createWorkbenchActions()
      const created = await actions.createRecord({
        mode: 'create',
        templateId: 't_login',
        publicValues: { f_title: 'AuthFirstRecord' },
        pendingEncryptFields: [{ fieldId: 'f_totp', kind: 'totp', value: base32Seed }],
        publicLocalFields: [],
        pendingEncryptLocalFields: []
      })
      if (!created.ok) throw new Error('Expected created record')

      await openWorkbench(app)
      expect((await within(document.body).findAllByText('AuthFirstRecord')).length).toBeGreaterThan(
        0
      )
      await openRecordDetail()

      const totpRow = findDetailRow('TOTP Main')
      fireEvent.click(within(totpRow).getByRole('button', { name: 'Copy' }))
      await waitFor(() => {
        expect(writeText).toHaveBeenCalledTimes(1)
      })
      expect(authSpy).toHaveBeenCalledTimes(1)
      expect(plugin.store.getState().viewVerified).toBe(true)
      expect(writeText).toHaveBeenLastCalledWith(expectedT0.code)
      expect(writeText.mock.calls.flat().join('\n')).not.toContain(base32Seed)
    } finally {
      plugin.unload()
    }
  })

  it('blocks reveal and copy for historical encrypted field when schema field definition is missing', async () => {
    setStubLanguage('en')
    const base32Seed = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const initialSchema: SchemaConfig = {
      ...init.inspection.schema,
      fields: {
        f_title: { name: 'Title', kind: 'text', property: 'title' },
        f_totp_old: { name: 'TOTP Old', kind: 'totp', property: 'totp_old' }
      },
      templates: {
        t_login: {
          name: 'Login',
          enabled: true,
          fields: [{ id: 'f_title', required: true }, { id: 'f_totp_old' }]
        }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', initialSchema, init.inspection.schemaRaw)
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const actions = plugin.createWorkbenchActions()
      const created = await actions.createRecord({
        mode: 'create',
        templateId: 't_login',
        publicValues: { f_title: 'OrphanTotpRecord' },
        pendingEncryptFields: [{ fieldId: 'f_totp_old', kind: 'totp', value: base32Seed }],
        publicLocalFields: [],
        pendingEncryptLocalFields: []
      })
      if (!created.ok) throw new Error('Expected created record')

      // Remove from template AND delete field definition from schema.fields
      const schemaWithoutDef: SchemaConfig = {
        ...initialSchema,
        fields: { f_title: initialSchema.fields.f_title! },
        templates: {
          t_login: {
            ...initialSchema.templates.t_login!,
            fields: [{ id: 'f_title', required: true }]
          }
        }
      }
      const savedSchema = await actions.saveSchema(schemaWithoutDef)
      expect(savedSchema).toEqual({ ok: true })
      await waitFor(() => {
        expect(plugin.store.getState().schema?.fields.f_totp_old).toBeUndefined()
      })

      await openWorkbench(app)
      expect(
        (await within(document.body).findAllByText('OrphanTotpRecord')).length
      ).toBeGreaterThan(0)
      await openRecordDetail()

      const oldRow = findDetailRow('f_totp_old')
      expect(within(oldRow).queryByRole('button', { name: 'Copy' })).toBeNull()
      expect(within(oldRow).queryByRole('button', { name: /Show/ })).toBeNull()
      expect(oldRow.textContent).toContain('Field definition missing in schema.')
      expect(oldRow.textContent).not.toContain(base32Seed)
      expect(writeText).not.toHaveBeenCalled()
    } finally {
      plugin.unload()
    }
  })

  it('discards late clipboard copy when search removes the active record before decrypt resolves', async () => {
    setStubLanguage('en')
    const base32Seed = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
    const t0 = 1_700_000_010_000
    vi.spyOn(Date, 'now').mockReturnValue(t0)

    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const schema: SchemaConfig = {
      ...init.inspection.schema,
      fields: {
        f_title: { name: 'Title', kind: 'text', property: 'title' },
        f_totp: { name: 'TOTP Main', kind: 'totp', property: 'totp_main' }
      },
      templates: {
        t_login: {
          name: 'Login',
          enabled: true,
          fields: [{ id: 'f_title', required: true }, { id: 'f_totp' }]
        }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', schema, init.inspection.schemaRaw)
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    const gate = createDeferred<void>()
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const actions = plugin.createWorkbenchActions()
      const created = await actions.createRecord({
        mode: 'create',
        templateId: 't_login',
        publicValues: { f_title: 'SearchTargetA' },
        pendingEncryptFields: [{ fieldId: 'f_totp', kind: 'totp', value: base32Seed }],
        publicLocalFields: [],
        pendingEncryptLocalFields: []
      })
      if (!created.ok) throw new Error('Expected created record')

      await openWorkbench(app)
      expect((await within(document.body).findAllByText('SearchTargetA')).length).toBeGreaterThan(0)
      await openRecordDetail()

      const entered = createDeferred<void>()
      const originalDecrypt = plugin.protection.decryptField.bind(plugin.protection)
      const decrypt = vi
        .spyOn(plugin.protection, 'decryptField')
        .mockImplementationOnce(async (...args) => {
          const res = await originalDecrypt(...args)
          entered.resolve()
          await gate.promise
          return res
        })

      const totpRow = findDetailRow('TOTP Main')
      fireEvent.click(within(totpRow).getByRole('button', { name: 'Copy' }))
      await entered.promise

      const searchInput = within(document.body).getByLabelText('Search records')
      fireEvent.change(searchInput, { target: { value: 'NONE-TEST' } })
      await waitFor(() => {
        expect(document.body.contains(totpRow)).toBe(false)
      })

      await act(async () => {
        gate.resolve()
        await decrypt.mock.results[0]!.value
      })
      expect(writeText).not.toHaveBeenCalled()
    } finally {
      gate.resolve()
      plugin.unload()
    }
  })

  it('reuses verified session across two panes, relocks on Lock, and rejects cancel/fail/blur/ciphertext-change mid-auth', async () => {
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const schema: SchemaConfig = {
      ...init.inspection.schema,
      fields: {
        f_title: { name: 'Title', kind: 'text', property: 'title' },
        f_pw: { name: 'Password', kind: 'password', property: 'password' }
      },
      templates: {
        t_login: {
          name: 'Login',
          enabled: true,
          fields: [{ id: 'f_title', required: true }, { id: 'f_pw' }]
        }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', schema, init.inspection.schemaRaw)
    await saveDirectorySettings(
      io,
      'Cabinet',
      { ...init.inspection.settings, requireSystemAuth: true },
      init.inspection.settingsRaw
    )
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      const authSpy = vi.spyOn(plugin.systemAuth, 'authenticate').mockResolvedValue({ ok: true })
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const actions = plugin.createWorkbenchActions()
      const created = await actions.createRecord({
        mode: 'create',
        templateId: 't_login',
        publicValues: { f_title: 'TwoPaneAuth' },
        pendingEncryptFields: [{ fieldId: 'f_pw', kind: 'password', value: 'PW-FIRST-1' }],
        publicLocalFields: [],
        pendingEncryptLocalFields: []
      })
      if (!created.ok) throw new Error('Expected created record')

      const { view } = await openWorkbench(app)
      const leaf2 = app.workspace.getLeaf('tab')
      await leaf2.setViewState({ type: 'cabinet-workbench', active: true })
      document.body.appendChild(leaf2.view!.contentEl)
      await waitFor(() =>
        expect(within(leaf2.view!.contentEl).getAllByText('TwoPaneAuth').length).toBeGreaterThan(0)
      )
      await openRecordDetail(view.contentEl)
      await openRecordDetail(leaf2.view!.contentEl)

      // 1. First reveal regular encrypted field on pane 1 -> auth 1x
      fireEvent.click(within(view.contentEl).getByRole('button', { name: 'Show Password' }))
      await waitFor(() => expect(within(view.contentEl).getByText('PW-FIRST-1')).toBeTruthy())
      expect(authSpy).toHaveBeenCalledTimes(1)
      expect(plugin.store.getState().viewVerified).toBe(true)

      // 2. Second pane reuses verified session without extra auth
      fireEvent.click(within(leaf2.view!.contentEl).getByRole('button', { name: 'Show Password' }))
      await waitFor(() =>
        expect(within(leaf2.view!.contentEl).getByText('PW-FIRST-1')).toBeTruthy()
      )
      expect(authSpy).toHaveBeenCalledTimes(1)

      // 3. Manual lock resets viewVerified and requires re-auth
      fireEvent.click(within(view.contentEl).getByRole('button', { name: 'Lock viewing session' }))
      await waitFor(() => expect(plugin.store.getState().viewVerified).toBe(false))
      expect(within(view.contentEl).queryByText('PW-FIRST-1')).toBeNull()

      // 4. Cancel mid-auth does not reveal or verify session
      authSpy.mockResolvedValueOnce({ ok: false, reason: 'cancelled' })
      fireEvent.click(within(view.contentEl).getByRole('button', { name: 'Show Password' }))
      await waitFor(() => expect(authSpy).toHaveBeenCalledTimes(2))
      expect(plugin.store.getState().viewVerified).toBe(false)
      expect(within(view.contentEl).queryByText('PW-FIRST-1')).toBeNull()

      // 5. Blur mid-auth rejects late success and leaves viewVerified === false
      const decrypt = vi.spyOn(plugin.protection, 'decryptField')
      const authEntered = createDeferred<void>()
      const authGate = createDeferred<{ ok: true }>()
      authSpy.mockImplementationOnce(async () => {
        authEntered.resolve()
        return await authGate.promise
      })
      fireEvent.click(within(view.contentEl).getByRole('button', { name: 'Show Password' }))
      await authEntered.promise
      act(() => {
        plugin.handleWindowBlur()
      })
      await act(async () => {
        authGate.resolve({ ok: true })
        await decrypt.mock.results[0]!.value
      })
      expect(plugin.store.getState().viewVerified).toBe(false)
      expect(within(view.contentEl).queryByText('PW-FIRST-1')).toBeNull()

      // 6. Ciphertext change mid-auth rejects late success and leaves viewVerified === false
      const cipherEntered = createDeferred<void>()
      const cipherGate = createDeferred<{ ok: true }>()
      authSpy.mockImplementationOnce(async () => {
        cipherEntered.resolve()
        return await cipherGate.promise
      })
      fireEvent.click(within(view.contentEl).getByRole('button', { name: 'Show Password' }))
      await cipherEntered.promise
      await actions.updateRecord(
        created.data.path,
        plugin.store.getState().snapshotsByPath[created.data.path]!,
        {
          mode: 'edit',
          hasChanges: true,
          publicFieldOps: {},
          pendingEncryptFieldOps: [{ fieldId: 'f_pw', kind: 'password', value: 'PW-ROTATED-2' }],
          publicLocalOps: [],
          pendingEncryptLocalOps: []
        }
      )
      await act(async () => {
        cipherGate.resolve({ ok: true })
        await decrypt.mock.results[1]!.value
      })
      expect(plugin.store.getState().viewVerified).toBe(false)
      expect(within(view.contentEl).queryByText('PW-FIRST-1')).toBeNull()
      expect(within(view.contentEl).queryByText('PW-ROTATED-2')).toBeNull()

      // 7. Auth failure (non-cancel) leaves viewVerified === false
      authSpy.mockResolvedValueOnce({ ok: false, reason: 'failed' })
      fireEvent.click(within(view.contentEl).getByRole('button', { name: 'Show Password' }))
      await waitFor(() => expect(authSpy).toHaveBeenCalledTimes(5))
      expect(plugin.store.getState().viewVerified).toBe(false)
      expect(within(view.contentEl).queryByText('PW-ROTATED-2')).toBeNull()
    } finally {
      plugin.unload()
    }
  })

  it('clears revealed plaintext on definition delete, rejects pending decrypt on kind change, and restores live TOTP code copy', async () => {
    setStubLanguage('en')
    const base32Seed = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
    const t0 = 1_700_000_010_000
    vi.spyOn(Date, 'now').mockReturnValue(t0)
    const expectedT0 = await generateTotpCode(base32Seed, t0)
    if (!expectedT0.ok) throw new Error('Expected valid fixture TOTP code')

    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const initialSchema: SchemaConfig = {
      ...init.inspection.schema,
      fields: {
        f_title: { name: 'Title', kind: 'text', property: 'title' },
        f_totp_old: { name: 'TOTP Old', kind: 'totp', property: 'totp_old' }
      },
      templates: {
        t_login: {
          name: 'Login',
          enabled: true,
          fields: [{ id: 'f_title', required: true }, { id: 'f_totp_old' }]
        }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', initialSchema, init.inspection.schemaRaw)
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    const kindGate = createDeferred<void>()
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const actions = plugin.createWorkbenchActions()
      const created = await actions.createRecord({
        mode: 'create',
        templateId: 't_login',
        publicValues: { f_title: 'SchemaDriftTotp' },
        pendingEncryptFields: [{ fieldId: 'f_totp_old', kind: 'totp', value: base32Seed }],
        publicLocalFields: [],
        pendingEncryptLocalFields: []
      })
      if (!created.ok) throw new Error('Expected created record')

      // Remove from template only -> still trusted historical TOTP
      const removedFromTpl: SchemaConfig = {
        ...initialSchema,
        templates: {
          t_login: {
            ...initialSchema.templates.t_login!,
            fields: [{ id: 'f_title', required: true }]
          }
        }
      }
      expect(await actions.saveSchema(removedFromTpl)).toEqual({ ok: true })
      await openWorkbench(app)
      expect((await within(document.body).findAllByText('SchemaDriftTotp')).length).toBeGreaterThan(
        0
      )
      await openRecordDetail()

      // 1. Reveal while definition present, then delete definition -> plaintext clears & buttons disappear
      fireEvent.click(
        within(findDetailRow('TOTP Old')).getByRole('button', { name: 'Show TOTP Old' })
      )
      await waitFor(() =>
        expect(
          within(findDetailRow('TOTP Old')).getByRole('button', { name: 'Copy code' })
        ).toBeTruthy()
      )
      const deletedDef: SchemaConfig = {
        ...removedFromTpl,
        fields: { f_title: initialSchema.fields.f_title! }
      }
      expect(await actions.saveSchema(deletedDef)).toEqual({ ok: true })
      await waitFor(() => {
        const row = findDetailRow('f_totp_old')
        expect(within(row).queryByRole('button', { name: 'Copy code' })).toBeNull()
        expect(within(row).queryByRole('button', { name: 'Copy' })).toBeNull()
        expect(row.textContent).toContain('Field definition missing in schema.')
      })

      // 2. Restore trusted TOTP def -> live code copy works (never seed)
      expect(await actions.saveSchema(removedFromTpl)).toEqual({ ok: true })
      await waitFor(() =>
        expect(within(findDetailRow('TOTP Old')).getByRole('button', { name: 'Copy' })).toBeTruthy()
      )
      fireEvent.click(within(findDetailRow('TOTP Old')).getByRole('button', { name: 'Copy' }))
      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
      expect(writeText).toHaveBeenLastCalledWith(expectedT0.code)

      // 3. Change kind during pending decrypt -> invalidates request (0 extra writes)
      const entered = createDeferred<void>()
      const originalDecrypt = plugin.protection.decryptField.bind(plugin.protection)
      const decrypt = vi
        .spyOn(plugin.protection, 'decryptField')
        .mockImplementationOnce(async (...args) => {
          const res = await originalDecrypt(...args)
          entered.resolve()
          await kindGate.promise
          return res
        })
      fireEvent.click(within(findDetailRow('TOTP Old')).getByRole('button', { name: 'Copy' }))
      await entered.promise
      const changedKind: SchemaConfig = {
        ...removedFromTpl,
        fields: {
          ...removedFromTpl.fields,
          f_totp_old: { name: 'TOTP Old', kind: 'text', property: 'totp_old' }
        }
      }
      app.vault.setExternalFile('Cabinet/_config/schema.json', JSON.stringify(changedKind, null, 2))
      await waitFor(() =>
        expect(plugin.store.getState().schema?.fields.f_totp_old?.kind).toBe('text')
      )
      await act(async () => {
        kindGate.resolve()
        await decrypt.mock.results[0]!.value
      })
      expect(writeText).toHaveBeenCalledTimes(1)
    } finally {
      kindGate.resolve()
      plugin.unload()
    }
  })

  it('invalidates late copy on A->B switch, A->empty->A, quick A->B->A, and column filter, while preserving reveal on language change', async () => {
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const schema: SchemaConfig = {
      ...init.inspection.schema,
      options: { o_a: { value: 'GrpA' }, o_b: { value: 'GrpB' } },
      lists: { l_grp: { name: 'Group', kind: 'choice', items: [{ id: 'o_a' }, { id: 'o_b' }] } },
      fields: {
        f_title: { name: 'Title', kind: 'text', property: 'title' },
        f_grp: { name: 'Group', kind: 'choice', property: 'grp', list: 'l_grp' },
        f_pw: { name: 'Secret', kind: 'password', property: 'secret' }
      },
      templates: {
        t_login: {
          name: 'Login',
          enabled: true,
          fields: [{ id: 'f_title', required: true }, { id: 'f_grp' }, { id: 'f_pw' }]
        }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', schema, init.inspection.schemaRaw)
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    const switchGate = createDeferred<void>()
    const bounceGate = createDeferred<void>()
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const actions = plugin.createWorkbenchActions()
      await actions.createRecord({
        mode: 'create',
        templateId: 't_login',
        publicValues: { f_title: 'RecA', f_grp: ['GrpA'] },
        pendingEncryptFields: [{ fieldId: 'f_pw', kind: 'password', value: 'SEC-A' }],
        publicLocalFields: [],
        pendingEncryptLocalFields: []
      })
      await actions.createRecord({
        mode: 'create',
        templateId: 't_login',
        publicValues: { f_title: 'RecB', f_grp: ['GrpB'] },
        pendingEncryptFields: [{ fieldId: 'f_pw', kind: 'password', value: 'SEC-B' }],
        publicLocalFields: [],
        pendingEncryptLocalFields: []
      })

      await openWorkbench(app)
      expect((await within(document.body).findAllByText('RecA')).length).toBeGreaterThan(0)
      clickRecordRow('RecA')
      await waitFor(() => expect(findDetailRow('Title').textContent).toContain('RecA'))

      const originalDecrypt = plugin.protection.decryptField.bind(plugin.protection)

      const decrypt = vi.spyOn(plugin.protection, 'decryptField')

      // 1. Search switches A -> B before decrypt resolves -> 0 writes
      const entered1 = createDeferred<void>()
      decrypt.mockImplementationOnce(async (...args) => {
        const res = await originalDecrypt(...args)
        entered1.resolve()
        await switchGate.promise
        return res
      })
      fireEvent.click(within(findDetailRow('Secret')).getByRole('button', { name: 'Copy' }))
      await entered1.promise
      const searchInput = within(document.body).getByLabelText('Search records')
      fireEvent.change(searchInput, { target: { value: 'RecB' } })
      await waitFor(() =>
        expect(document.body.querySelector('[data-slot="drawer-content"][data-open]')).toBeNull()
      )
      await act(async () => {
        switchGate.resolve()
        await decrypt.mock.results[0]!.value
      })
      expect(writeText).not.toHaveBeenCalled()

      // 2. Quick A -> B -> A invalidates old promise
      fireEvent.change(searchInput, { target: { value: '' } })
      clickRecordRow('RecA')
      await waitFor(() => expect(findDetailRow('Title').textContent).toContain('RecA'))
      const entered2 = createDeferred<void>()
      decrypt.mockImplementationOnce(async (...args) => {
        const res = await originalDecrypt(...args)
        entered2.resolve()
        await bounceGate.promise
        return res
      })
      fireEvent.click(within(findDetailRow('Secret')).getByRole('button', { name: 'Copy' }))
      await entered2.promise
      clickRecordRow('RecB')
      await waitFor(() => expect(findDetailRow('Title').textContent).toContain('RecB'))
      clickRecordRow('RecA')
      await waitFor(() => expect(findDetailRow('Title').textContent).toContain('RecA'))
      await act(async () => {
        bounceGate.resolve()
        await decrypt.mock.results[1]!.value
      })
      expect(writeText).not.toHaveBeenCalled()

      // 3. Reveal A, search NONE-TEST -> empty -> clear -> A stays masked (never auto-restores)
      fireEvent.click(within(findDetailRow('Secret')).getByRole('button', { name: 'Show Secret' }))
      await waitFor(() => expect(within(findDetailRow('Secret')).getByText('SEC-A')).toBeTruthy())

      // Language change while selection stays unchanged preserves revealed state
      const prevSettings = plugin.store.getState().settings!
      act(() => {
        plugin.store
          .getState()
          .setSettings(
            { ...prevSettings, language: 'zh-CN' },
            JSON.stringify({ ...prevSettings, language: 'zh-CN' })
          )
      })
      await waitFor(() => expect(plugin.store.getState().settings?.language).toBe('zh-CN'))
      expect(within(document.body).getByText('SEC-A')).toBeTruthy()
      act(() => {
        plugin.store
          .getState()
          .setSettings(
            { ...prevSettings, language: 'en' },
            JSON.stringify({ ...prevSettings, language: 'en' })
          )
      })
      await waitFor(() => expect(plugin.store.getState().settings?.language).toBe('en'))

      // Search removes A then restores A -> masked again
      fireEvent.change(searchInput, { target: { value: 'NONE-TEST' } })
      await waitFor(() => expect(within(document.body).queryByText('SEC-A')).toBeNull())
      fireEvent.change(searchInput, { target: { value: '' } })
      await waitFor(() => expect(findDetailRow('Title').textContent).toContain('RecA'))
      expect(within(document.body).queryByText('SEC-A')).toBeNull()

      // 4. View-level column filter removes A -> clears reveal
      fireEvent.click(within(findDetailRow('Secret')).getByRole('button', { name: 'Show Secret' }))
      await waitFor(() => expect(within(findDetailRow('Secret')).getByText('SEC-A')).toBeTruthy())
      const filterTrigger = within(document.body).getByRole('button', { name: /^Filter/ })
      fireEvent.click(filterTrigger)
      const filterPopover = await waitFor(() => {
        const el = document.body.querySelector<HTMLElement>(
          '[data-slot="popover-content"][data-open]'
        )
        if (!el) throw new Error('Expected filter popover')
        return el
      })
      fireEvent.click(within(filterPopover).getByRole('button', { name: 'Group' }))
      fireEvent.click(within(filterPopover).getByRole('button', { name: 'GrpB' }))
      await waitFor(() => expect(within(document.body).queryByText('SEC-A')).toBeNull())
      clickRecordRow('RecB')
      await waitFor(() => expect(findDetailRow('Title').textContent).toContain('RecB'))
      expect(within(document.body).queryByText('SEC-A')).toBeNull()
    } finally {
      switchGate.resolve()
      bounceGate.resolve()
      plugin.unload()
    }
  })
})

const viewsWithWidth = (width: number) =>
  JSON.stringify({
    version: 1,
    defaultView: 'all',
    views: [
      {
        id: 'v_login',
        name: 'Logins',
        templates: ['t_login'],
        tables: { t_login: { columns: ['f_title'], widths: { f_title: width } } }
      }
    ]
  })

describe('Viewing verification and pane isolation', () => {
  const seed = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
  async function setup(requireSystemAuth = true) {
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const schema: SchemaConfig = {
      ...init.inspection.schema,
      fields: {
        f_title: { name: 'Title', kind: 'text', property: 'title' },
        f_pw: { name: 'Password', kind: 'password', property: 'password' },
        f_totp_old: { name: 'TOTP Old', kind: 'totp', property: 'totp_old' }
      },
      templates: {
        t_login: {
          name: 'Login',
          enabled: true,
          fields: [{ id: 'f_title', required: true }, { id: 'f_pw' }, { id: 'f_totp_old' }]
        }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', schema, init.inspection.schemaRaw)
    await saveDirectorySettings(
      io,
      'Cabinet',
      { ...init.inspection.settings, requireSystemAuth },
      init.inspection.settingsRaw
    )
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    const auth = vi.spyOn(plugin.systemAuth, 'authenticate').mockResolvedValue({ ok: true })
    vi.spyOn(plugin.systemAuth, 'getCapability').mockResolvedValue({
      supported: true,
      platform: 'darwin',
      reason: 'available'
    })
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    plugin.onload()
    const state = plugin.store.getState
    await waitFor(() => expect(state().deviceAuthorized).toBe(true))
    const actions = plugin.createWorkbenchActions()
    const created = await actions.createRecord({
      mode: 'create',
      templateId: 't_login',
      publicValues: { f_title: 'TwoPaneAuth' },
      pendingEncryptFields: [
        { fieldId: 'f_pw', kind: 'password', value: 'PW-FIRST-1' },
        { fieldId: 'f_totp_old', kind: 'totp', value: seed }
      ],
      publicLocalFields: [],
      pendingEncryptLocalFields: []
    })
    if (!created.ok) throw new Error('Expected login')
    const path = created.data.path
    return {
      plugin,
      state,
      actions,
      app,
      io,
      auth,
      writeText,
      path,
      schema,
      controller: plugin['createSettingsController']()
    }
  }

  it('enforces persisted auth after the last pane closes during save', async () => {
    const { plugin, state, controller, app, auth, writeText } = await setup(false)
    const entered = createDeferred<void>()
    const release = createDeferred<void>()
    try {
      const { leaf } = await openWorkbench(app)
      const settingsPath = 'Cabinet/_config/settings.json'
      app.vault.onProcess = async (path, run) => {
        if (path === settingsPath) {
          entered.resolve()
          await release.promise
        }
        return run()
      }
      const pending = controller.toggleRequireSystemAuth(true)
      await entered.promise
      await leaf.detach()
      await waitFor(() => expect(state().openPaneCount).toBe(0))
      release.resolve()
      await pending
      expect(JSON.parse(app.vault.getFileText(settingsPath)!)).toMatchObject({
        requireSystemAuth: true
      })
      expect(state().settings?.requireSystemAuth).toBe(true)
      expect(plugin.protection.getState().requireSystemAuth).toBe(true)
      auth.mockClear().mockResolvedValue({ ok: false, reason: 'cancelled' })
      expect((await controller.revealRecoveryCredential()).ok).toBe(false)
      await openWorkbench(app)
      expect((await controller.revealRecoveryCredential()).ok).toBe(false)
      expect(auth).toHaveBeenCalledTimes(2)
      const panel = render(
        <I18nextProvider i18n={controller.i18n}>
          <CabinetSettingsPanel controller={controller} />
        </I18nextProvider>
      )
      const copy = await within(panel.container).findByRole('button', { name: 'Copy credential' })
      fireEvent.click(copy)
      await waitFor(() => {
        expect(auth).toHaveBeenCalledTimes(3)
        expect(copy.hasAttribute('disabled')).toBe(false)
      })
      expect(panel.container.textContent?.includes(MASKED_RECOVERY_PLACEHOLDER)).toBe(true)
      expect(/CAB1-[0-9a-f]{4}-/i.test(panel.container.textContent ?? '')).toBe(false)
      expect(writeText).not.toHaveBeenCalled()
      panel.unmount()
    } finally {
      release.resolve()
      app.vault.onProcess = null
      plugin.unload()
    }
    const restarted = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      restarted.onload()
      await waitFor(() => expect(restarted.store.getState().deviceAuthorized).toBe(true))
      expect(restarted.store.getState().settings?.requireSystemAuth).toBe(true)
      expect(restarted.protection.getState().requireSystemAuth).toBe(true)
      expect(restarted.protection.getState().viewVerified).toBe(false)
    } finally {
      restarted.unload()
    }
  })

  it('rejects pending clipboard delivery and further reveals while settings are unreadable', async () => {
    const { plugin, state, app, writeText } = await setup(false)
    const entered = createDeferred<void>()
    const release = createDeferred<void>()
    try {
      const { view } = await openWorkbench(app)
      await openRecordDetail(view.contentEl)
      const decrypt = plugin.protection.decryptField
      const spy = vi
        .spyOn(plugin.protection, 'decryptField')
        .mockImplementationOnce(async (...args) => {
          const result = await decrypt(...args)
          entered.resolve()
          await release.promise
          return result
        })
      fireEvent.click(within(findDetailRow('Password')).getByRole('button', { name: 'Copy' }))
      await entered.promise
      const path = 'Cabinet/_config/settings.json'
      app.vault.onRead = async (p, run) => {
        if (p === path) throw new Error('SettingsNotReadable')
        return run()
      }
      app.vault.setExternalFile(
        path,
        JSON.stringify({ ...state().settings, requireSystemAuth: true })
      )
      await waitFor(() => expect(state().syncError).toContain('settings.json'))
      await act(async () => {
        release.resolve()
        await spy.mock.results[0]!.value
      })
      expect(writeText).not.toHaveBeenCalled()
      fireEvent.click(
        within(findDetailRow('Password')).getByRole('button', { name: 'Show Password' })
      )
      await act(async () => {
        await spy.mock.results[1]?.value
      })
      expect(view.contentEl.textContent?.includes('PW-FIRST-1')).toBe(false)
      expect(findDetailRow('Title').textContent).toContain('TwoPaneAuth')
    } finally {
      release.resolve()
      app.vault.onRead = null
      plugin.unload()
    }
  })

  it.each([true, false])(
    'rejects a new copy of a retyped TOTP after reload, in template = %s',
    async (inTemplate) => {
      const { plugin, state, app, schema, actions, writeText } = await setup(false)
      try {
        const old = schema.templates.t_login!
        const template = inTemplate ? old : { ...old, fields: old.fields.slice(0, 2) }
        const trusted = { ...schema, templates: { t_login: template } }
        const changed = {
          ...trusted,
          fields: { ...schema.fields, f_totp_old: { ...schema.fields.f_totp_old!, kind: 'text' } }
        }
        app.vault.setExternalFile('Cabinet/_config/schema.json', JSON.stringify(changed))
        await waitFor(() => expect(state().schema?.fields.f_totp_old?.kind).toBe('text'))
        await actions.recheckDirectory?.()
        await openWorkbench(app)
        await openRecordDetail()
        const decrypt = vi.spyOn(plugin.protection, 'decryptField')
        fireEvent.click(within(findDetailRow('TOTP Old')).getByRole('button', { name: 'Copy' }))
        await waitFor(() => expect(decrypt).toHaveBeenCalledOnce())
        const result = await decrypt.mock.results[0]!.value
        await act(async () => {
          await Promise.resolve()
        })
        expect(writeText.mock.calls.length).toBe(0)
        expect(result).toMatchObject({ ok: false, reason: 'field-kind-mismatch' })
        expect(document.body.textContent?.includes(seed)).toBe(false)
        app.vault.setExternalFile('Cabinet/_config/schema.json', JSON.stringify(trusted))
        await waitFor(() => expect(state().schema?.fields.f_totp_old?.kind).toBe('totp'))
        fireEvent.click(within(findDetailRow('TOTP Old')).getByRole('button', { name: 'Copy' }))
        await waitFor(() => expect(writeText).toHaveBeenCalledOnce())
        expect(/^\d{6}$/.test(writeText.mock.calls[0]![0])).toBe(true)
      } finally {
        plugin.unload()
      }
    }
  )

  it('keeps plaintext TOTP out of details and indexes without rewriting the source', async () => {
    const { plugin, state, app, path, writeText } = await setup()
    const logs = (['error', 'warn', 'log', 'info', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {})
    )
    try {
      const raw =
        app.vault.getFileText(path)! +
        '\n```record-data\n{"local":[{"id":"x9","name":"MyT","kind":"totp","value":"DEMO_SYNTH_MARKER"}]}\n```\n'
      app.vault.setExternalFile(path, raw)
      await waitFor(() => expect(state().snapshotsByPath[path]?.rawContent === raw).toBe(true))
      const { view } = await openWorkbench(app)
      await waitFor(() => expect(view.contentEl.textContent).toContain('TwoPaneAuth'))
      await openRecordDetail(view.contentEl)
      expect(findDetailRow('Title').textContent).toContain('TwoPaneAuth')
      expect(state().viewVerified).toBe(false)
      expect(view.contentEl.textContent?.includes('DEMO_SYNTH_MARKER')).toBe(false)
      expect(JSON.stringify(state().derivedByPath).includes('DEMO_SYNTH_MARKER')).toBe(false)
      expect(app.vault.getFileText(path) === raw).toBe(true)
      expect(view.contentEl.textContent?.includes('MyT')).toBe(false)
      expect(writeText).not.toHaveBeenCalled()
      expect(logs.some((log) => JSON.stringify(log.mock.calls).includes('DEMO_SYNTH_MARKER'))).toBe(
        false
      )
    } finally {
      logs.forEach((log) => log.mockRestore())
      plugin.unload()
    }
  })

  it.each(['reveal', 'copy'])(
    'manual hide supersedes a late %s for the same password',
    async (first) => {
      const { plugin, app, writeText } = await setup()
      const entered = createDeferred<void>()
      const release = createDeferred<void>()
      try {
        const { view } = await openWorkbench(app)
        await openRecordDetail(view.contentEl)
        const pane = within(view.contentEl)
        const decrypt = plugin.protection.decryptField
        const spy = vi
          .spyOn(plugin.protection, 'decryptField')
          .mockImplementationOnce(async (...args) => {
            const result = await decrypt(...args)
            entered.resolve()
            await release.promise
            return result
          })
        const show = () => fireEvent.click(pane.getByRole('button', { name: 'Show Password' }))
        if (first === 'reveal') show()
        else
          fireEvent.click(within(findDetailRow('Password')).getByRole('button', { name: 'Copy' }))
        await entered.promise
        show()
        await waitFor(() => expect(view.contentEl.textContent?.includes('PW-FIRST-1')).toBe(true))
        fireEvent.click(pane.getByRole('button', { name: 'Hide Password' }))
        expect(view.contentEl.textContent?.includes('PW-FIRST-1')).toBe(false)
        await act(async () => {
          release.resolve()
          await spy.mock.results[0]!.value
        })
        expect(view.contentEl.textContent?.includes('PW-FIRST-1')).toBe(false)
        expect(writeText).not.toHaveBeenCalled()
        show()
        await waitFor(() => expect(view.contentEl.textContent?.includes('PW-FIRST-1')).toBe(true))
        expect(spy).toHaveBeenCalledTimes(3)
      } finally {
        release.resolve()
        plugin.unload()
      }
    }
  )

  it.each(['Delete', 'Pending encryption'])(
    'clears %s confirmation when a different directory opens',
    async (button) => {
      const { plugin, controller, state, app, io, schema, path } = await setup(false)
      try {
        const second = await initializeDataDirectory(io, 'Second', app.secretStorage, {
          language: 'en',
          kdfIterations: TEST_KDF_ITERATIONS
        })
        await saveDirectorySchema(io, 'Second', schema, second.inspection.schemaRaw)
        const raw = app.vault.getFileText(path)
        const { view } = await openWorkbench(app)
        await openRecordDetail(view.contentEl)
        const login = schema.templates.t_login!
        const stricter = {
          ...schema,
          templates: {
            t_login: {
              ...login,
              fields: [{ id: 'f_title', protection: 'encrypted' }, ...login.fields.slice(1)]
            }
          }
        }
        app.vault.setExternalFile('Cabinet/_config/schema.json', JSON.stringify(stricter))
        await waitFor(() =>
          expect(state().schema?.templates.t_login?.fields[0]?.protection).toBe('encrypted')
        )
        fireEvent.click(await within(view.contentEl).findByRole('button', { name: button }))
        await within(document.body).findByRole('alertdialog')
        await controller.confirmDirectory('Second')
        await waitFor(() =>
          expect(within(document.body).queryByRole('alertdialog') === null).toBe(true)
        )
        expect((await io.list('Second/records')).files).toHaveLength(0)
        await controller.confirmDirectory('Cabinet')
        expect(within(document.body).queryByRole('alertdialog')).toBeNull()
        expect(app.vault.getFileText(path) === raw).toBe(true)
      } finally {
        plugin.unload()
      }
    }
  )

  it('discards the editor and its draft across a directory generation change', async () => {
    const { plugin, controller, state, app, io, schema } = await setup()
    try {
      const second = await initializeDataDirectory(io, 'Second', app.secretStorage, {
        language: 'en',
        kdfIterations: TEST_KDF_ITERATIONS
      })
      await saveDirectorySchema(io, 'Second', schema, second.inspection.schemaRaw)
      app.vault.setExternalFile('Cabinet/_config/views.json', viewsWithWidth(160))
      await waitFor(() =>
        expect(state().views?.views[0]?.tables.t_login?.widths?.f_title).toBe(160)
      )
      const { view } = await openWorkbench(app)
      await openRecordDetail(view.contentEl)
      fireEvent.click(within(view.contentEl).getByRole('button', { name: 'Edit' }))
      const dialog = await within(document.body).findByRole('dialog')
      fireEvent.change(within(dialog).getByDisplayValue('TwoPaneAuth'), {
        target: { value: 'Unsaved A' }
      })
      app.vault.setExternalFile('Cabinet/_config/views.json', viewsWithWidth(240))
      await waitFor(() =>
        expect(state().views?.views[0]?.tables.t_login?.widths?.f_title).toBe(240)
      )
      expect((await controller.updateDirectoryLanguage('zh-CN')).ok).toBe(true)
      expect(within(dialog).getByDisplayValue('Unsaved A')).toBeTruthy()
      expect((await controller.confirmDirectory('Second')).kind).toBe('cabinet-valid')
      expect(state().directoryPath).toBe('Second')
      expect(state().orderedRecordPaths).toHaveLength(0)
      await waitFor(() =>
        expect(within(document.body).queryByDisplayValue('Unsaved A') === null).toBe(true)
      )
      expect(within(document.body).queryByDisplayValue('TwoPaneAuth')).toBeNull()
      expect(within(document.body).queryByRole('dialog')).toBeNull()
      await controller.confirmDirectory('Cabinet')
      expect(within(document.body).queryByRole('dialog')).toBeNull()
    } finally {
      plugin.unload()
    }
  })
  it.each(['returned', 'background', 'hidden', 'twice', 'locked', 'cancelled'] as const)(
    'rechecks the originating window after native authentication, %s',
    async (scenario) => {
      const { plugin, app, state, auth, writeText } = await setup()
      try {
        const { view } = await openWorkbench(app)
        await openRecordDetail(view.contentEl)
        const other = app.workspace.getLeaf('tab')
        await other.setViewState({ type: 'cabinet-workbench', active: true })
        document.body.appendChild(other.view!.contentEl)
        await waitFor(() => expect(state().openPaneCount).toBe(2))
        let focused = true
        vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
        const nativeBlur = () => {
          focused = false
          window.dispatchEvent(new Event('blur'))
        }
        const nativeFocus = () => {
          focused = true
          window.dispatchEvent(new Event('focus'))
        }
        const returned = createDeferred<void>()
        auth.mockImplementationOnce(async () => {
          nativeBlur()
          if (scenario === 'hidden') plugin.handleWindowBlur()
          if (scenario === 'locked') plugin.lockViewingSession()
          if (scenario !== 'background') nativeFocus()
          if (scenario === 'twice') {
            nativeBlur()
            nativeFocus()
          }
          returned.resolve()
          return scenario === 'cancelled' ? { ok: false, reason: 'cancelled' } : { ok: true }
        })
        const decrypt = vi.spyOn(plugin.protection, 'decryptField')
        fireEvent.click(within(view.contentEl).getByRole('button', { name: 'Show Password' }))
        await returned.promise
        await act(async () => {
          await decrypt.mock.results[0]!.value
        })
        expect(state().viewVerified).toBe(scenario === 'returned')
        expect(view.contentEl.textContent?.includes('PW-FIRST-1')).toBe(scenario === 'returned')
        expect(other.view!.contentEl.textContent?.includes('PW-FIRST-1')).toBe(false)
        expect(writeText).not.toHaveBeenCalled()
        act(() => nativeBlur())
        await waitFor(() => expect(view.contentEl.textContent?.includes('PW-FIRST-1')).toBe(false))
      } finally {
        plugin.unload()
      }
    }
  )

  it('allows recovery copy only after the original settings window regains focus', async () => {
    const { plugin, app, state, auth, controller, writeText } = await setup()
    try {
      await openWorkbench(app)
      const panel = render(
        <I18nextProvider i18n={controller.i18n}>
          <CabinetSettingsPanel controller={controller} />
        </I18nextProvider>
      )
      let focused = true
      vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
      auth.mockImplementationOnce(async () => {
        focused = false
        window.dispatchEvent(new Event('blur'))
        focused = true
        window.dispatchEvent(new Event('focus'))
        return { ok: true }
      })
      fireEvent.click(
        await within(panel.container).findByRole('button', { name: 'Copy credential' })
      )
      await waitFor(() => expect(writeText.mock.calls.length).toBe(1))
      expect(state().viewVerified).toBe(false)
      expect(panel.container.textContent?.includes(MASKED_RECOVERY_PLACEHOLDER)).toBe(true)
      panel.unmount()
    } finally {
      plugin.unload()
    }
  })
})
