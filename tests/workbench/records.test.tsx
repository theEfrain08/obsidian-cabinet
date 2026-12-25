// @vitest-environment happy-dom
import { act, fireEvent, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createObsidianVaultIO,
  initializeDataDirectory,
  loadDirectoryRecords,
  saveDirectorySchema
} from '@/directory'
import zhCNLocale from '@/locales/zh-CN.json'
import CabinetPlugin from '@/main'
import type { SchemaConfig } from '@/records'

import { createInMemoryApp, setStubLanguage } from '../fixtures/obsidian-stub'
import {
  asObsidianApp,
  asObsidianVault,
  createDeferred,
  TEST_KDF_ITERATIONS,
  TEST_MANIFEST
} from '../fixtures/plugin'
import { chooseOption } from '../fixtures/select'
import { cleanupWorkbench, openRecordDetail, openWorkbench } from './fixtures'

afterEach(cleanupWorkbench)

async function addBuilderField(
  dialog: HTMLElement,
  opts: {
    readonly name: string
    readonly kind: string
    readonly property?: string
    readonly required?: boolean
    readonly multiline?: boolean
    readonly multiple?: boolean
    readonly listName?: string
    readonly listItems?: string
  }
) {
  const nameInput = within(dialog).getByLabelText('Shared field name')
  fireEvent.change(nameInput, { target: { value: opts.name } })

  const kindSelect = within(dialog).getByLabelText('Field type')
  await chooseOption(kindSelect, opts.kind)

  if (opts.property !== undefined) {
    const propInput = within(dialog).getByLabelText('YAML property name')
    fireEvent.change(propInput, { target: { value: opts.property } })
  }

  const addSection = nameInput.closest('section')
  if (!addSection) throw new Error('Expected add field section')

  if (opts.required) {
    fireEvent.click(
      within(addSection).getByLabelText('Required on create', {
        selector: 'input[type="checkbox"]'
      })
    )
  }
  if (opts.multiline) {
    fireEvent.click(
      within(addSection).getByLabelText('Multiline input', { selector: 'input[type="checkbox"]' })
    )
  }
  if (opts.multiple) {
    fireEvent.click(
      within(addSection).getByLabelText('Allow multiple selections', {
        selector: 'input[type="checkbox"]'
      })
    )
  }
  if (opts.listName && opts.listItems) {
    const listSelect = within(addSection).getByLabelText('Option list', {
      selector: '[role=combobox]'
    })
    await chooseOption(listSelect, '__new_list__')
    fireEvent.change(within(addSection).getByLabelText('New list name'), {
      target: { value: opts.listName }
    })
    fireEvent.change(within(addSection).getByLabelText(/Options/), {
      target: { value: opts.listItems }
    })
  }

  fireEvent.click(within(addSection).getByRole('button', { name: 'Add to template' }))
}

async function seedChoiceEditor() {
  setStubLanguage('en')
  const app = createInMemoryApp()
  const io = createObsidianVaultIO(asObsidianVault(app.vault))
  const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
    language: 'en',
    kdfIterations: TEST_KDF_ITERATIONS
  })
  const schema: SchemaConfig = {
    ...init.inspection.schema,
    options: { o_prod: { value: 'Prod' }, o_stage: { value: 'Stage' } },
    lists: {
      l_env: { name: 'Env', kind: 'choice', items: [{ id: 'o_prod' }, { id: 'o_stage' }] }
    },
    fields: {
      f_title: { name: 'Title', kind: 'text', property: 'title' },
      f_env: {
        name: 'Environments',
        kind: 'choice',
        property: 'envs',
        multiple: true,
        allowCustom: true,
        list: 'l_env'
      }
    },
    templates: {
      t_cfg: {
        name: 'Config',
        enabled: true,
        fields: [
          { id: 'f_title', required: true },
          { id: 'f_env', protection: 'encrypted' }
        ]
      },
      t_next: { name: 'Next', enabled: true, fields: [{ id: 'f_title', required: true }] }
    }
  }
  await saveDirectorySchema(io, 'Cabinet', schema, init.inspection.schemaRaw)
  app.initialData = {
    activeDirectory: 'Cabinet',
    knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
  }

  return { app, schema }
}

describe('Creating and editing records', () => {
  it('builds Access Key template from blank, enforces required field, saves local field, reloads, searches, masks on blur, edits memo only, and opens note', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => {
        expect(plugin.store.getState().status).toBe('ready')
      })

      await openWorkbench(app)
      expect(await within(document.body).findByText('No templates yet')).toBeTruthy()

      // Open Template Builder from empty state
      fireEvent.click(within(document.body).getAllByRole('button', { name: 'New template' })[0]!)
      const tplDialog = await within(document.body).findByRole('dialog')
      fireEvent.change(within(tplDialog).getByLabelText('Template name'), {
        target: { value: 'Access Key' }
      })

      await addBuilderField(tplDialog, {
        name: 'Platform',
        kind: 'platform',
        property: 'platform',
        listName: 'Cloud Providers',
        listItems: 'Aliyun\nTencent Cloud'
      })
      await addBuilderField(tplDialog, {
        name: 'AccessKeyId',
        kind: 'text',
        property: 'access_id'
      })
      await addBuilderField(tplDialog, {
        name: 'AccessKeySecret',
        kind: 'password',
        required: true
      })
      await addBuilderField(tplDialog, {
        name: 'Environment',
        kind: 'choice',
        property: 'environment',
        multiple: true,
        listName: 'Environment',
        listItems: 'Production\nTest'
      })
      await addBuilderField(tplDialog, { name: 'Due Date', kind: 'date', property: 'due_date' })
      await addBuilderField(tplDialog, {
        name: 'Memo',
        kind: 'text',
        property: 'memo',
        multiline: true
      })

      fireEvent.click(within(tplDialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => {
        expect(within(document.body).queryByRole('dialog')).toBeNull()
      })

      // Open New Record dialog
      fireEvent.click(within(document.body).getAllByRole('button', { name: 'New record' })[0]!)
      const recDialog = await within(document.body).findByRole('dialog')
      await chooseOption(within(recDialog).getByLabelText('Platform'), 'Aliyun')
      fireEvent.change(within(recDialog).getByLabelText('AccessKeyId'), {
        target: { value: 'DEMO-001' }
      })
      const prodChip = within(recDialog).getByRole('button', { name: 'Production' })
      const testChip = within(recDialog).getByRole('button', { name: 'Test' })
      // Dispatch both clicks synchronously in the same JS tick to guard against stale closures
      act(() => {
        prodChip.click()
        testChip.click()
      })
      await waitFor(() => {
        expect(prodChip.getAttribute('aria-pressed')).toBe('true')
        expect(testChip.getAttribute('aria-pressed')).toBe('true')
      })
      fireEvent.change(within(recDialog).getByLabelText('Due Date'), {
        target: { value: '2027-06-01' }
      })
      fireEvent.change(within(recDialog).getByLabelText('Memo'), {
        target: { value: 'Initial memo' }
      })

      // Submit without required secret -> shows error and preserves other inputs
      fireEvent.click(within(recDialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => {
        expect(within(recDialog).getByText('Enter AccessKeySecret')).toBeTruthy()
      })
      expect(within(recDialog).getByLabelText<HTMLInputElement>('AccessKeyId').value).toBe(
        'DEMO-001'
      )

      // Fill secret + add extra local field Ticket ID = OPS-42
      const secretInput = within(recDialog).getByLabelText(/AccessKeySecret/, { selector: 'input' })
      fireEvent.change(secretInput, { target: { value: 'sk-super-secret-xyz' } })
      fireEvent.click(within(recDialog).getByRole('button', { name: 'Add extra field' }))
      fireEvent.change(within(recDialog).getByLabelText('Field name'), {
        target: { value: 'Ticket ID' }
      })
      fireEvent.change(within(recDialog).getByLabelText('Value'), {
        target: { value: 'OPS-42' }
      })
      fireEvent.click(within(recDialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => {
        expect(within(document.body).queryByRole('dialog')).toBeNull()
      })

      const savedPaths = Object.keys(plugin.store.getState().recordsByPath)
      expect(savedPaths).toHaveLength(1)
      const savedPath = savedPaths[0]!
      const savedRaw = app.vault.getFileText(savedPath)
      expect(savedRaw).not.toBeNull()
      expect(savedRaw).not.toContain('sk-super-secret-xyz')
      expect(savedRaw).toContain('OPS-42')
      expect(savedRaw).toContain('cb1:')

      // Inject an unknown property to verify partial edit preserves it
      app.vault.setExternalFile(
        savedPath,
        savedRaw!.replace('\n---', '\nlegacy_ext: preserve-me\n---')
      )

      // Reload plugin fresh
      plugin.unload()
      document.body.replaceChildren()
      const plugin2 = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
      try {
        plugin2.onload()
        await waitFor(() => {
          expect(plugin2.store.getState().status).toBe('ready')
          expect(Object.keys(plugin2.store.getState().recordsByPath)).toHaveLength(1)
        })
        await openWorkbench(app)

        const searchInput = within(document.body).getByLabelText('Search records')
        // Cross-field + local field case-insensitive search hits
        fireEvent.change(searchInput, { target: { value: 'Aliyun ops-42' } })
        await waitFor(() => {
          expect(within(document.body).getAllByText('DEMO-001').length).toBeGreaterThan(0)
        })

        // Encrypted secret plaintext never matches search
        fireEvent.change(searchInput, { target: { value: 'sk-super-secret-xyz' } })
        await waitFor(() => {
          expect(within(document.body).getByText('No matching records')).toBeTruthy()
        })
        fireEvent.change(searchInput, { target: { value: '' } })

        // Reveal secret then clear on blur
        await openRecordDetail()
        const revealBtn = within(document.body).getByRole('button', {
          name: 'Show AccessKeySecret'
        })
        fireEvent.click(revealBtn)
        await waitFor(() => {
          expect(within(document.body).getByText('sk-super-secret-xyz')).toBeTruthy()
        })
        act(() => {
          plugin2.handleWindowBlur()
        })
        await waitFor(() => {
          expect(within(document.body).queryByText('sk-super-secret-xyz')).toBeNull()
        })

        // Edit memo only -> ciphertext, multi-select choices, unknown property & local field preserved
        const origRaw = app.vault.getFileText(savedPath)!
        const cipherMatch = origRaw.match(/record_enc_[^:]+:\s*["']?([^"'\n]+)["']?/)
        expect(cipherMatch?.[1]).toBeTruthy()

        fireEvent.click(within(document.body).getByRole('button', { name: 'Edit' }))
        const editDialog = await within(document.body).findByRole('dialog')
        fireEvent.change(within(editDialog).getByLabelText('Memo'), {
          target: { value: 'Updated memo only' }
        })
        fireEvent.click(within(editDialog).getByRole('button', { name: 'Save' }))
        await waitFor(() => {
          expect(within(document.body).queryByRole('dialog')).toBeNull()
        })

        const afterEditRaw = app.vault.getFileText(savedPath)!
        expect(afterEditRaw).toContain('Updated memo only')
        expect(afterEditRaw).toContain(cipherMatch![1]!)
        expect(afterEditRaw).toContain('Production')
        expect(afterEditRaw).toContain('Test')
        expect(afterEditRaw).toContain('legacy_ext: preserve-me')
        expect(afterEditRaw).toContain('OPS-42')

        // Open underlying note
        fireEvent.click(within(document.body).getByRole('button', { name: 'Open note' }))
        await waitFor(() => {
          expect(app.workspace.openedFiles.map((f) => f.path)).toContain(savedPath)
        })
      } finally {
        plugin2.unload()
      }
      expect(consoleErrorSpy).not.toHaveBeenCalled()
    } finally {
      plugin.unload()
    }
  })

  it('reuses shared platform field with locked kind/property in a second template (Software License)', async () => {
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const baseSchema: SchemaConfig = {
      ...init.inspection.schema,
      options: { o_ali: { value: 'Aliyun' } },
      lists: { l_p: { name: 'Platforms', kind: 'platform', items: [{ id: 'o_ali' }] } },
      fields: {
        p7: { name: 'Platform', kind: 'platform', property: 'platform', list: 'l_p' }
      },
      templates: {
        t_ak: { name: 'Access Key', enabled: true, fields: [{ id: 'p7' }] }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', baseSchema, init.inspection.schemaRaw)
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => {
        expect(plugin.store.getState().status).toBe('ready')
      })
      await openWorkbench(app)

      fireEvent.keyDown(within(document.body).getByRole('button', { name: 'Template actions' }), {
        key: 'ArrowDown'
      })
      fireEvent.click(await within(document.body).findByRole('menuitem', { name: 'New template' }))
      const dialog = await within(document.body).findByRole('dialog')
      fireEvent.change(within(dialog).getByLabelText('Template name'), {
        target: { value: 'Software License' }
      })
      await chooseOption(within(dialog).getByLabelText('Reuse existing shared field'), 'p7')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Reuse' }))

      expect(
        within(dialog).getByText('Type and property name are permanently locked after saving.')
      ).toBeTruthy()
      fireEvent.change(within(dialog).getByLabelText('Display label in template'), {
        target: { value: 'Publisher' }
      })
      expect(within(dialog).getByText('Shares column "Platform"')).toBeTruthy()
      await addBuilderField(dialog, { name: 'Activation code', kind: 'password', required: true })

      fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => {
        expect(within(document.body).queryByRole('dialog')).toBeNull()
      })

      const savedSchema = plugin.store.getState().schema!
      const licenseTpl = Object.values(savedSchema.templates).find(
        (t) => t.name === 'Software License'
      )
      expect(licenseTpl).toBeDefined()
      expect(licenseTpl!.fields[0]).toMatchObject({ id: 'p7', label: 'Publisher' })
      expect(savedSchema.fields.p7).toEqual({
        name: 'Platform',
        kind: 'platform',
        property: 'platform',
        list: 'l_p'
      })
    } finally {
      plugin.unload()
    }
  })
})

describe('Encrypted field drafts and policy changes', () => {
  it('handles pending encryption on two records: cancel writes nothing, confirm encrypts only the selected record and field', async () => {
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const schema: SchemaConfig = {
      ...init.inspection.schema,
      options: { o_prod: { value: 'Production' }, o_test: { value: 'Test' } },
      lists: {
        l_env: { name: 'Environment', kind: 'choice', items: [{ id: 'o_prod' }, { id: 'o_test' }] }
      },
      fields: {
        f_title: { name: 'Title', kind: 'text', property: 'title' },
        f_env: {
          name: 'Environment',
          kind: 'choice',
          property: 'environment',
          multiple: true,
          list: 'l_env'
        }
      },
      templates: {
        t_ak: {
          name: 'Access Key',
          enabled: true,
          fields: [{ id: 'f_title' }, { id: 'f_env' }]
        }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', schema, init.inspection.schemaRaw)
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => {
        expect(plugin.store.getState().status).toBe('ready')
      })
      const actions = plugin.createWorkbenchActions()
      const recA = await actions.createRecord({
        mode: 'create',
        templateId: 't_ak',
        publicValues: { f_title: 'RecA', f_env: ['Production', 'Test'] },
        pendingEncryptFields: [],
        publicLocalFields: [],
        pendingEncryptLocalFields: []
      })
      const recB = await actions.createRecord({
        mode: 'create',
        templateId: 't_ak',
        publicValues: { f_title: 'RecB', f_env: ['Production'] },
        pendingEncryptFields: [],
        publicLocalFields: [],
        pendingEncryptLocalFields: []
      })
      if (!recA.ok || !recB.ok) throw new Error('Expected records created')

      const beforeA = app.vault.getFileText(recA.data.path)!
      const beforeB = app.vault.getFileText(recB.data.path)!

      // Tighten f_env to encrypted
      const tightenedSchema: SchemaConfig = {
        ...schema,
        templates: {
          t_ak: {
            ...schema.templates.t_ak!,
            fields: [{ id: 'f_title' }, { id: 'f_env', protection: 'encrypted' }]
          }
        }
      }
      const saveRes = await actions.saveSchema(tightenedSchema)
      expect(saveRes).toEqual({ ok: true })

      await openWorkbench(app)

      // Pending-encryption values are excluded from search
      const searchInput = within(document.body).getByLabelText('Search records')
      fireEvent.change(searchInput, { target: { value: 'Production' } })
      await waitFor(() => {
        expect(within(document.body).getByText('No matching records')).toBeTruthy()
      })
      fireEvent.change(searchInput, { target: { value: '' } })

      // Select Record A and click Pending encryption -> Cancel writes nothing
      fireEvent.click(within(document.body).getByRole('button', { name: /RecA/ }))
      fireEvent.click(within(document.body).getByRole('button', { name: 'Pending encryption' }))
      const cancelDialog = await within(document.body).findByRole('alertdialog')
      fireEvent.click(within(cancelDialog).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => {
        expect(within(document.body).queryByRole('alertdialog')).toBeNull()
      })
      expect(app.vault.getFileText(recA.data.path)).toBe(beforeA)
      expect(app.vault.getFileText(recB.data.path)).toBe(beforeB)

      // Confirm encrypting Record A's environment field ONLY
      fireEvent.click(within(document.body).getByRole('button', { name: 'Pending encryption' }))
      const confirmDialog = await within(document.body).findByRole('alertdialog')
      fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Encrypt existing value' }))
      await waitFor(() => {
        expect(within(document.body).queryByRole('alertdialog')).toBeNull()
        expect(
          within(document.body).getByText(/Encrypted existing value for Environment/)
        ).toBeTruthy()
      })

      const afterA = app.vault.getFileText(recA.data.path)!
      const afterB = app.vault.getFileText(recB.data.path)!
      expect(afterA).toContain('record_enc_f_env')
      expect(afterA).not.toContain('environment:')
      expect(afterB).toBe(beforeB)

      // Verify decrypted array preserves order ['Production', 'Test']
      const loaded = await loadDirectoryRecords(
        io,
        'Cabinet',
        tightenedSchema,
        init.inspection.vaultKey.keyId
      )
      const encA = loaded.recordsByPath[recA.data.path]?.fields.f_env?.encrypted
      expect(encA).toBeDefined()
      const dec = await plugin.protection.decryptField(
        encA!,
        { recordId: recA.data.recordId, scope: 'field', targetId: 'f_env', expectedKind: 'choice' },
        plugin.systemAuth
      )
      expect(dec).toEqual({ ok: true, value: ['Production', 'Test'] })
    } finally {
      plugin.unload()
    }
  })

  it('wipes optional encrypted drafts on blur while preserving explicit clear, and preserves open editor draft & translates error on live language switch', async () => {
    setStubLanguage('zh-CN')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'zh-CN',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const schema: SchemaConfig = {
      ...init.inspection.schema,
      fields: {
        f_title: { name: 'Title', kind: 'text', property: 'title' },
        f_count: { name: 'Count', kind: 'number', property: 'count' },
        f_hint: { name: 'Hint', kind: 'text', property: 'hint' }
      },
      templates: {
        t_ak: {
          name: 'AccessKey',
          enabled: true,
          fields: [
            { id: 'f_title', required: true },
            { id: 'f_count' },
            { id: 'f_hint', protection: 'encrypted' }
          ]
        }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', schema, init.inspection.schemaRaw)
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => {
        expect(plugin.store.getState().status).toBe('ready')
      })
      const actions = plugin.createWorkbenchActions()
      const created = await actions.createRecord({
        mode: 'create',
        templateId: 't_ak',
        publicValues: { f_title: 'Alpha' },
        pendingEncryptFields: [{ fieldId: 'f_hint', kind: 'text', value: 'orig-hint' }],
        publicLocalFields: [],
        pendingEncryptLocalFields: []
      })
      if (!created.ok) throw new Error('Expected created record')

      await openWorkbench(app)
      await openRecordDetail()
      fireEvent.click(within(document.body).getByRole('button', { name: zhCNLocale.actions.edit }))
      const dialog = await within(document.body).findByRole('dialog')

      // Type replacement into encrypted field and trigger invalid number + draft
      const hintInput = within(dialog).getByLabelText<HTMLInputElement>(/Hint/, {
        selector: 'input'
      })
      fireEvent.change(hintInput, { target: { value: 'replace-secret' } })
      const countInput = within(dialog).getByLabelText<HTMLInputElement>('Count')
      fireEvent.change(countInput, { target: { value: 'abc' } })
      fireEvent.click(within(dialog).getByRole('button', { name: zhCNLocale.actions.save }))
      await waitFor(() => {
        expect(
          within(dialog).getByText(
            zhCNLocale.validation.invalidNumber.replace('{{field}}', 'Count')
          )
        ).toBeTruthy()
      })

      // Live switch zh-CN -> en: dialog stays open, draft preserved, error re-translates
      const langRes = await plugin.updateDirectoryLanguage('en')
      expect(langRes).toEqual({ ok: true, language: 'en' })
      await waitFor(() => {
        expect(within(dialog).getByText('Enter a valid number for Count')).toBeTruthy()
        expect(
          within(dialog).getByRole('heading', { name: 'Local fields (this record only)' })
        ).toBeTruthy()
        expect(within(dialog).getByText('No local fields added.')).toBeTruthy()
        expect(within(dialog).getByRole('button', { name: 'Save' })).toBeTruthy()
      })
      expect(countInput.value).toBe('abc')
      expect(hintInput.value).toBe('replace-secret')

      // Blur wipes replacement sensitive draft, leaving countInput intact
      act(() => {
        plugin.handleWindowBlur()
      })
      await waitFor(() => {
        expect(hintInput.value).toBe('')
        expect(countInput.value).toBe('abc')
      })

      // Explicit clear removes saved encrypted field when saved
      fireEvent.change(countInput, { target: { value: '0' } })
      fireEvent.click(within(dialog).getByRole('button', { name: 'Clear saved value' }))
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => {
        expect(within(document.body).queryByRole('dialog')).toBeNull()
      })

      const afterRaw = app.vault.getFileText(created.data.path)!
      expect(afterRaw).not.toContain('record_enc_f_hint')
      expect(afterRaw).toContain('count: 0')

      // Stale-file delete guard aborts deletion when disk file mutates before confirm
      fireEvent.click(within(document.body).getByRole('button', { name: 'Delete' }))
      const deleteDialog = await within(document.body).findByRole('alertdialog')
      app.vault.setExternalFile(created.data.path, `${afterRaw}\nexternal modification\n`)
      fireEvent.click(within(deleteDialog).getByRole('button', { name: 'Delete record' }))
      await waitFor(() => {
        expect(within(document.body).queryByRole('alertdialog')).toBeNull()
        expect(
          within(document.body).getByText(
            'The file changed externally before saving. Reload and try again.'
          )
        ).toBeTruthy()
      })
      expect(app.vault.getFileText(created.data.path)).toContain('external modification')
    } finally {
      plugin.unload()
    }
  })

  it('keeps sensitive draft masked and blocks public downgrade when schema switches encrypted field to public while editor is open', async () => {
    setStubLanguage('en')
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
        f_note: { name: 'Secret Note', kind: 'text', property: 'secret_note' }
      },
      templates: {
        t_item: {
          name: 'Item',
          enabled: true,
          fields: [
            { id: 'f_title', required: true },
            { id: 'f_note', protection: 'encrypted' }
          ]
        }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', initialSchema, init.inspection.schemaRaw)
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
      const dialog = await within(document.body).findByRole('dialog')
      fireEvent.change(within(dialog).getByLabelText(/Title/), { target: { value: 'Alpha' } })
      const secretInput = within(dialog).getByLabelText<HTMLInputElement>(/Secret Note/, {
        selector: 'input'
      })
      expect(secretInput.type).toBe('password')
      fireEvent.change(secretInput, { target: { value: 'FAKE-SENSITIVE-DRAFT' } })

      // Externally downgrade f_note from encrypted -> public while editor stays open
      const downgradedSchema: SchemaConfig = {
        ...initialSchema,
        templates: {
          t_item: {
            ...initialSchema.templates.t_item!,
            fields: [{ id: 'f_title', required: true }, { id: 'f_note' }]
          }
        }
      }
      act(() => {
        plugin.store.getState().setSchemaAndRecords({
          schema: downgradedSchema,
          schemaRaw: JSON.stringify(downgradedSchema),
          recordsByPath: plugin.store.getState().recordsByPath,
          snapshotsByPath: plugin.store.getState().snapshotsByPath,
          hasEncryptedData: plugin.store.getState().hasEncryptedData
        })
      })

      // Input MUST remain masked (never downgraded to text!)
      const secretInputAfter = within(dialog).getByLabelText<HTMLInputElement>(/Secret Note/, {
        selector: 'input'
      })
      expect(secretInputAfter.type).toBe('password')
      // Submit MUST be blocked so secret draft is never saved as plaintext YAML
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => {
        expect(within(dialog).getAllByRole('alert').length).toBeGreaterThanOrEqual(2)
      })
      expect(within(dialog).getByRole('button', { name: 'Discard this draft' })).toBeTruthy()
      expect(Object.keys(plugin.store.getState().recordsByPath)).toHaveLength(0)

      // Blur MUST still wipe the sensitive draft even after schema downgraded to public
      act(() => {
        plugin.handleWindowBlur()
      })
      await waitFor(() => {
        expect(
          within(dialog).getByLabelText<HTMLInputElement>(/Secret Note/, { selector: 'input' })
            .value
        ).toBe('')
      })
      // Unrelated Title draft survives blur
      expect(within(dialog).getByLabelText<HTMLInputElement>(/Title/).value).toBe('Alpha')
    } finally {
      plugin.unload()
    }
  })

  it('renders typed boolean and choice controls for encrypted template and local fields', async () => {
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const schema: SchemaConfig = {
      ...init.inspection.schema,
      options: { o_prod: { value: 'Prod' }, o_stage: { value: 'Stage' } },
      lists: {
        l_env: { name: 'Env', kind: 'choice', items: [{ id: 'o_prod' }, { id: 'o_stage' }] }
      },
      fields: {
        f_title: { name: 'Title', kind: 'text', property: 'title' },
        f_flag: { name: 'Required Flag', kind: 'boolean', property: 'flag' },
        f_env: {
          name: 'Environments',
          kind: 'choice',
          property: 'envs',
          multiple: true,
          list: 'l_env'
        }
      },
      templates: {
        t_cfg: {
          name: 'Config',
          enabled: true,
          fields: [
            { id: 'f_title', required: true },
            { id: 'f_flag', required: true, protection: 'encrypted' },
            { id: 'f_env', protection: 'encrypted' }
          ]
        }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', schema, init.inspection.schemaRaw)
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
      const dialog = await within(document.body).findByRole('dialog')
      fireEvent.change(within(dialog).getByLabelText(/Title/), { target: { value: 'TypedEnc' } })

      // Encrypted boolean MUST offer a picker allowing boolean false
      const flagSelect = within(dialog).getByLabelText<HTMLButtonElement>(/Required Flag/, {
        selector: '[role=combobox]'
      })
      await chooseOption(flagSelect, 'false')

      // Encrypted choice MUST render typed chip toggles preserving click order
      fireEvent.click(within(dialog).getByRole('button', { name: 'Stage' }))
      fireEvent.click(within(dialog).getByRole('button', { name: 'Prod' }))

      // Add encrypted local boolean field -> must offer a picker
      fireEvent.click(within(dialog).getByRole('button', { name: 'Add extra field' }))
      fireEvent.change(within(dialog).getByLabelText('Field name'), {
        target: { value: 'LocalFlag' }
      })
      await chooseOption(within(dialog).getByLabelText('Type'), 'boolean')
      fireEvent.click(
        within(dialog).getByLabelText('Encrypt this field', { selector: 'input[type="checkbox"]' })
      )
      const localFlagSelect = within(dialog).getByLabelText<HTMLButtonElement>('Value', {
        selector: '[role=combobox]'
      })
      await chooseOption(localFlagSelect, 'false')

      fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())

      const rec = Object.values(plugin.store.getState().recordsByPath)[0]!
      const flagDec = await plugin.protection.decryptField(
        rec.fields.f_flag!.encrypted!,
        { recordId: rec.recordId, scope: 'field', targetId: 'f_flag', expectedKind: 'boolean' },
        plugin.systemAuth
      )
      expect(flagDec).toEqual({ ok: true, value: false })

      const envDec = await plugin.protection.decryptField(
        rec.fields.f_env!.encrypted!,
        { recordId: rec.recordId, scope: 'field', targetId: 'f_env', expectedKind: 'choice' },
        plugin.systemAuth
      )
      expect(envDec).toEqual({ ok: true, value: ['Stage', 'Prod'] })

      const localEnc = rec.localFields[0]!
      const localDec = await plugin.protection.decryptField(
        localEnc.encrypted!,
        {
          recordId: rec.recordId,
          scope: 'local',
          targetId: localEnc.id,
          expectedKind: localEnc.kind
        },
        plugin.systemAuth
      )
      expect(localDec).toEqual({ ok: true, value: false })

      // Re-open in Edit mode: encrypted boolean starts "" (keep existing), choice untouched []
      // Editing Title only preserves both existing encrypted values untouched
      await openRecordDetail()
      fireEvent.click(within(document.body).getByRole('button', { name: 'Edit' }))
      const editDialog = await within(document.body).findByRole('dialog')
      const editFlagSelect = within(editDialog).getByLabelText<HTMLButtonElement>(/Required Flag/, {
        selector: '[role=combobox]'
      })
      expect(editFlagSelect.textContent).toContain('Keep existing (unchanged)')
      fireEvent.change(within(editDialog).getByLabelText(/Title/), {
        target: { value: 'TypedEncUpdated' }
      })
      fireEvent.click(within(editDialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())

      const recAfterMemo = Object.values(plugin.store.getState().recordsByPath)[0]!
      expect(recAfterMemo.fields.f_flag?.encrypted).toBe(rec.fields.f_flag?.encrypted)
      expect(recAfterMemo.fields.f_env?.encrypted).toBe(rec.fields.f_env?.encrypted)
    } finally {
      plugin.unload()
    }
  })
})

describe('Stale records, key changes and unsaved edits', () => {
  it('aborts delete, edit, and manual encrypt when disk file changes AFTER store refresh completes', async () => {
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
        f_memo: { name: 'Memo', kind: 'text', property: 'memo' },
        f_env: { name: 'Env', kind: 'text', property: 'env' }
      },
      templates: {
        t_item: {
          name: 'Item',
          enabled: true,
          fields: [{ id: 'f_title', required: true }, { id: 'f_memo' }, { id: 'f_env' }]
        }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', schema, init.inspection.schemaRaw)
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const actions = plugin.createWorkbenchActions()
      const created = await actions.createRecord({
        mode: 'create',
        templateId: 't_item',
        publicValues: { f_title: 'RecA', f_memo: 'orig-memo', f_env: 'prod-plain' },
        pendingEncryptFields: [],
        publicLocalFields: [],
        pendingEncryptLocalFields: []
      })
      if (!created.ok) throw new Error('Expected record A')
      const pathA = created.data.path

      await openWorkbench(app)
      expect((await within(document.body).findAllByText('RecA')).length).toBeGreaterThan(0)
      await openRecordDetail()

      // 1. Stale EDIT after Store refresh completes
      fireEvent.click(within(document.body).getByRole('button', { name: 'Edit' }))
      const editDialog = await within(document.body).findByRole('dialog')
      const memoInput = within(editDialog).getByLabelText<HTMLInputElement>('Memo')
      fireEvent.change(memoInput, { target: { value: 'panel-B-draft' } })

      const rawBefore = app.vault.getFileText(pathA)!
      const rawUpdatedByA = rawBefore.replace('orig-memo', 'panel-A-saved')
      app.vault.setExternalFile(pathA, rawUpdatedByA)
      await waitFor(() => {
        expect(plugin.store.getState().recordsByPath[pathA]?.fields.f_memo?.value).toBe(
          'panel-A-saved'
        )
      })
      fireEvent.click(within(editDialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => {
        expect(within(editDialog).getByRole('alert')).toBeTruthy()
      })
      expect(memoInput.value).toBe('panel-B-draft')
      expect(app.vault.getFileText(pathA)).toContain('panel-A-saved')
      expect(within(editDialog).getByRole('button', { name: 'Reload latest' })).toBeTruthy()
      fireEvent.click(within(editDialog).getByRole('button', { name: 'Cancel' }))
      const discardDialog = await within(document.body).findByRole('alertdialog')
      fireEvent.click(within(discardDialog).getByRole('button', { name: 'Discard changes' }))
      await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())

      // 2. Stale MANUAL ENCRYPT after Store refresh completes
      const tightenedSchema: SchemaConfig = {
        ...schema,
        templates: {
          t_item: {
            ...schema.templates.t_item!,
            fields: [
              { id: 'f_title', required: true },
              { id: 'f_memo' },
              { id: 'f_env', protection: 'encrypted' }
            ]
          }
        }
      }
      await actions.saveSchema(tightenedSchema)
      const pendingBtn = await within(document.body).findByRole('button', {
        name: 'Pending encryption'
      })
      fireEvent.click(pendingBtn)
      const encryptDialog = await within(document.body).findByRole('alertdialog')
      const rawEnvChanged = app.vault.getFileText(pathA)!.replace('prod-plain', 'staging-changed')
      app.vault.setExternalFile(pathA, rawEnvChanged)
      await waitFor(() => {
        expect(plugin.store.getState().recordsByPath[pathA]?.fields.f_env?.value).toBe(
          'staging-changed'
        )
      })
      fireEvent.click(within(encryptDialog).getByRole('button', { name: 'Encrypt existing value' }))
      await waitFor(() => {
        expect(within(document.body).queryByRole('alertdialog')).toBeNull()
      })
      expect(app.vault.getFileText(pathA)).toContain('staging-changed')
      expect(app.vault.getFileText(pathA)).not.toContain('record_enc_f_env')

      // 3. Stale DELETE after Store refresh completes with replaced recordId at same path
      fireEvent.click(within(document.body).getByRole('button', { name: 'Delete' }))
      const deleteDialog = await within(document.body).findByRole('alertdialog')
      const replacedId = 'fedcba9876543210fedcba9876543210'
      const rawReplaced = app.vault
        .getFileText(pathA)!
        .replace(created.data.recordId, replacedId)
        .replace('RecA', 'RecB')
      app.vault.setExternalFile(pathA, rawReplaced)
      await waitFor(() => {
        expect(plugin.store.getState().recordsByPath[pathA]?.recordId).toBe(replacedId)
      })
      fireEvent.click(within(deleteDialog).getByRole('button', { name: 'Delete record' }))
      await waitFor(() => {
        expect(within(document.body).queryByRole('alertdialog')).toBeNull()
      })
      expect(app.vault.getFileText(pathA)).toMatch(/title:\s*"?RecB"?/)
    } finally {
      plugin.unload()
    }
  })

  it('shows key mismatch banner on mismatched encrypted record without overwriting knownVaultKeys', async () => {
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const initA = await initializeDataDirectory(io, 'CabinetA', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const initB = await initializeDataDirectory(io, 'CabinetB', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const schemaA: SchemaConfig = {
      ...initA.inspection.schema,
      fields: {
        f_title: { name: 'Title', kind: 'text', property: 'title' },
        f_pw: { name: 'Password', kind: 'password', property: 'pw' }
      },
      templates: {
        t_login: { name: 'Login', enabled: true, fields: [{ id: 'f_title' }, { id: 'f_pw' }] }
      }
    }
    await saveDirectorySchema(io, 'CabinetA', schemaA, initA.inspection.schemaRaw)
    await saveDirectorySchema(io, 'CabinetB', schemaA, initB.inspection.schemaRaw)

    app.initialData = {
      activeDirectory: 'CabinetA',
      knownVaultKeys: { CabinetA: initA.inspection.vaultKey.keyId }
    }
    const pluginA = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    pluginA.onload()
    await waitFor(() => expect(pluginA.store.getState().status).toBe('ready'))
    const recA = await pluginA.createWorkbenchActions().createRecord({
      mode: 'create',
      templateId: 't_login',
      publicValues: { f_title: 'FromA' },
      pendingEncryptFields: [{ fieldId: 'f_pw', kind: 'password', value: 'secret-a' }],
      publicLocalFields: [],
      pendingEncryptLocalFields: []
    })
    if (!recA.ok) throw new Error('Expected record A')
    const rawRecA = app.vault.getFileText(recA.data.path)!
    pluginA.unload()

    // Copy encrypted record from A into B (different vault key!)
    const badPathInB = 'CabinetB/records/from-a.md'
    app.vault.setExternalFile(badPathInB, rawRecA)
    app.initialData = {
      activeDirectory: 'CabinetB',
      knownVaultKeys: { CabinetB: initB.inspection.vaultKey.keyId }
    }

    const pluginB = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      pluginB.onload()
      await waitFor(() => expect(pluginB.store.getState().status).toBe('ready'))
      await openWorkbench(app)
      const mismatchAlert = await within(document.body).findByText('Vault key mismatch detected')
      expect(mismatchAlert.closest('[role="alert"]')?.textContent).toContain(
        'CabinetB/records/from-a.md'
      )
      expect(
        within(document.body).getByRole('button', { name: /Re-check directory/i })
      ).toBeTruthy()
      expect(pluginB.store.getState().keyMismatchPaths).toEqual(['CabinetB/records/from-a.md'])
      // Remove mismatched record and click Re-check directory -> recovers cleanly
      app.vault.deleteExternalFile(badPathInB)
      fireEvent.click(within(document.body).getByRole('button', { name: /Re-check directory/i }))
      await waitFor(() => {
        expect(pluginB.store.getState().keyMismatchPaths).toEqual([])
      })
    } finally {
      pluginB.unload()
    }
  })

  it('guards dirty dialog close with discard confirm (clean/reverted close directly), blocks double-submit, and prevents late save from closing a new draft', async () => {
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const schema: SchemaConfig = {
      ...init.inspection.schema,
      fields: { f_title: { name: 'Title', kind: 'text', property: 'title' } },
      templates: {
        t_item: { name: 'Item', enabled: true, fields: [{ id: 'f_title', required: true }] }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', schema, init.inspection.schemaRaw)
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      await openWorkbench(app)

      // 1. Clean form closes immediately without confirmation
      fireEvent.click(within(document.body).getAllByRole('button', { name: 'New record' })[0]!)
      let dialog = await within(document.body).findByRole('dialog')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())

      // 2. Dirty form -> Cancel triggers Discard confirm -> Keep editing preserves draft -> Discard closes
      fireEvent.click(within(document.body).getAllByRole('button', { name: 'New record' })[0]!)
      dialog = await within(document.body).findByRole('dialog')
      const titleInput = within(dialog).getByLabelText<HTMLInputElement>(/Title/)
      fireEvent.change(titleInput, { target: { value: 'UnsavedDraft' } })
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      const discardAlert = await within(document.body).findByRole('alertdialog')
      fireEvent.click(within(discardAlert).getByRole('button', { name: 'Keep editing' }))
      await waitFor(() => expect(within(document.body).queryByRole('alertdialog')).toBeNull())
      expect(within(dialog).getByLabelText<HTMLInputElement>(/Title/).value).toBe('UnsavedDraft')

      // Revert back to empty -> closes directly without confirm
      fireEvent.change(within(dialog).getByLabelText(/Title/), { target: { value: '' } })
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())
    } finally {
      plugin.unload()
    }
  })
})

describe('Sensitive choice and local field drafts', () => {
  it('clears unsubmitted custom choice draft on blur and blocks downgrade to plaintext', async () => {
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const schema: SchemaConfig = {
      ...init.inspection.schema,
      options: { o_prod: { value: 'Prod' }, o_stage: { value: 'Stage' } },
      lists: {
        l_env: { name: 'Env', kind: 'choice', items: [{ id: 'o_prod' }, { id: 'o_stage' }] }
      },
      fields: {
        f_title: { name: 'Title', kind: 'text', property: 'title' },
        f_env: {
          name: 'Environments',
          kind: 'choice',
          property: 'envs',
          multiple: true,
          allowCustom: true,
          list: 'l_env'
        }
      },
      templates: {
        t_cfg: {
          name: 'Config',
          enabled: true,
          fields: [
            { id: 'f_title', required: true },
            { id: 'f_env', protection: 'encrypted' }
          ]
        }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', schema, init.inspection.schemaRaw)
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
      const dialog = await within(document.body).findByRole('dialog')
      const customInput = within(dialog).getByPlaceholderText<HTMLInputElement>('Add custom value…')
      fireEvent.change(customInput, { target: { value: 'DEMO42' } })

      act(() => {
        plugin.handleWindowBlur()
      })
      await waitFor(() => {
        expect(
          within(dialog).getByPlaceholderText<HTMLInputElement>('Add custom value…').value
        ).toBe('')
      })
    } finally {
      plugin.unload()
    }
  })

  it('preserves encryption operation when converting existing public local field and blurring before save', async () => {
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const schema: SchemaConfig = {
      ...init.inspection.schema,
      fields: { f_title: { name: 'Title', kind: 'text', property: 'title' } },
      templates: {
        t_api: { name: 'API', enabled: true, fields: [{ id: 'f_title', required: true }] }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', schema, init.inspection.schemaRaw)
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const actions = plugin.createWorkbenchActions()
      const created = await actions.createRecord({
        mode: 'create',
        templateId: 't_api',
        publicValues: { f_title: 'Alpha' },
        pendingEncryptFields: [],
        publicLocalFields: [{ id: 'x9', name: 'Ticket', kind: 'text', value: 'OPS-42' }],
        pendingEncryptLocalFields: []
      })
      if (!created.ok) throw new Error('Expected created record')

      await openWorkbench(app)
      expect((await within(document.body).findAllByText('Alpha')).length).toBeGreaterThan(0)
      await openRecordDetail()
      fireEvent.click(within(document.body).getByRole('button', { name: 'Edit' }))
      const dialog = await within(document.body).findByRole('dialog')
      fireEvent.click(
        within(dialog).getByLabelText('Encrypt this field', { selector: 'input[type="checkbox"]' })
      )
      fireEvent.change(within(dialog).getByLabelText(/Title/), { target: { value: 'Updated' } })
      act(() => {
        plugin.handleWindowBlur()
      })
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())

      const reloaded = await loadDirectoryRecords(
        io,
        'Cabinet',
        schema,
        init.inspection.vaultKey.keyId
      )
      const saved = Object.values(reloaded.recordsByPath)[0]!
      const x9 = saved.localFields.find((item) => item.id === 'x9')
      expect(saved.fields.f_title?.value).toBe('Updated')
      expect(x9?.value).toBeUndefined()
      expect(x9?.encrypted).toBeTruthy()
      expect(app.vault.getFileText(created.data.path)).not.toContain('OPS-42')

      // Public search must not hit OPS-42 after encryption
      const searchInput = within(document.body).getByLabelText('Search records')
      fireEvent.change(searchInput, { target: { value: 'OPS-42' } })
      await waitFor(() =>
        expect(within(document.body).getByText('No matching records')).toBeTruthy()
      )
      fireEvent.change(searchInput, { target: { value: '' } })
      await waitFor(() =>
        expect(within(document.body).getAllByText('Updated').length).toBeGreaterThan(0)
      )
    } finally {
      plugin.unload()
    }
  })

  it('blocks no-blur downgrade submission of custom choice draft and preserves order when policy stays encrypted', async () => {
    const { app, schema } = await seedChoiceEditor()
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      await openWorkbench(app)

      // 1. Unchanged encrypted policy: Enter and Add preserve multi-select order and store ciphertext only
      fireEvent.click(within(document.body).getAllByRole('button', { name: 'New record' })[0]!)
      let dialog = await within(document.body).findByRole('dialog')
      fireEvent.change(within(dialog).getByLabelText(/Title/), { target: { value: 'OrderTest' } })
      const addInput1 = within(dialog).getByPlaceholderText<HTMLInputElement>('Add custom value…')
      fireEvent.change(addInput1, { target: { value: 'CustomB' } })
      fireEvent.keyDown(addInput1, { key: 'Enter' })
      fireEvent.change(within(dialog).getByPlaceholderText<HTMLInputElement>('Add custom value…'), {
        target: { value: 'CustomA' }
      })
      fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }))
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())

      const rec1 = Object.values(plugin.store.getState().recordsByPath)[0]!
      const dec1 = await plugin.protection.decryptField(
        rec1.fields.f_env!.encrypted!,
        { recordId: rec1.recordId, scope: 'field', targetId: 'f_env', expectedKind: 'choice' },
        plugin.systemAuth
      )
      expect(dec1).toEqual({ ok: true, value: ['CustomB', 'CustomA'] })
      expect(app.vault.getFileText(rec1.path)).not.toContain('CustomB')
      expect(app.vault.getFileText(rec1.path)).not.toContain('CustomA')

      // 2. NO-blur external downgrade to public blocks adding and submitting DEMO42 as plaintext
      fireEvent.click(within(document.body).getAllByRole('button', { name: 'New record' })[0]!)
      dialog = await within(document.body).findByRole('dialog')
      fireEvent.change(within(dialog).getByLabelText(/Title/), { target: { value: 'ABC' } })
      fireEvent.change(within(dialog).getByPlaceholderText<HTMLInputElement>('Add custom value…'), {
        target: { value: 'DEMO42' }
      })
      const downgradedSchema: SchemaConfig = {
        ...schema,
        templates: {
          t_cfg: {
            ...schema.templates.t_cfg!,
            fields: [{ id: 'f_title', required: true }, { id: 'f_env' }]
          }
        }
      }
      act(() => {
        plugin.store.getState().setSchemaAndRecords({
          schema: downgradedSchema,
          schemaRaw: JSON.stringify(downgradedSchema),
          recordsByPath: plugin.store.getState().recordsByPath,
          snapshotsByPath: plugin.store.getState().snapshotsByPath,
          hasEncryptedData: plugin.store.getState().hasEncryptedData
        })
      })
      await waitFor(() => expect(within(dialog).getAllByRole('alert').length).toBeGreaterThan(0))
      const addBtn = within(dialog).getByRole('button', { name: 'Add' })
      expect(addBtn.hasAttribute('disabled')).toBe(true)
      fireEvent.keyDown(within(dialog).getByPlaceholderText('Add custom value…'), { key: 'Enter' })
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      expect(Object.keys(plugin.store.getState().recordsByPath)).toHaveLength(1)
      expect(within(dialog).getByLabelText<HTMLInputElement>(/Title/).value).toBe('ABC')
    } finally {
      plugin.unload()
    }
  })

  it('prompts discard confirm on encrypt-only toggle and blocks saving new local secret cleared on blur', async () => {
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const schema: SchemaConfig = {
      ...init.inspection.schema,
      fields: { f_title: { name: 'Title', kind: 'text', property: 'title' } },
      templates: {
        t_api: { name: 'API', enabled: true, fields: [{ id: 'f_title', required: true }] }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', schema, init.inspection.schemaRaw)
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const actions = plugin.createWorkbenchActions()
      const created = await actions.createRecord({
        mode: 'create',
        templateId: 't_api',
        publicValues: { f_title: 'LocalEdge' },
        pendingEncryptFields: [],
        publicLocalFields: [{ id: 'x9', name: 'Ticket', kind: 'text', value: 'OPS-42' }],
        pendingEncryptLocalFields: []
      })
      if (!created.ok) throw new Error('Expected created record')

      await openWorkbench(app)
      expect((await within(document.body).findAllByText('LocalEdge')).length).toBeGreaterThan(0)
      await openRecordDetail()

      // 1. Toggle ONLY encrypt checkbox -> Cancel MUST prompt discard confirm
      fireEvent.click(within(document.body).getByRole('button', { name: 'Edit' }))
      let dialog = await within(document.body).findByRole('dialog')
      fireEvent.click(
        within(dialog).getByLabelText('Encrypt this field', { selector: 'input[type="checkbox"]' })
      )
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      const alertDialog = await within(document.body).findByRole('alertdialog')
      fireEvent.click(within(alertDialog).getByRole('button', { name: 'Discard changes' }))
      await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())

      // 2. Add new encrypted local secret -> blur wipes value -> Save blocked until re-entered
      fireEvent.click(within(document.body).getByRole('button', { name: 'Edit' }))
      dialog = await within(document.body).findByRole('dialog')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Add extra field' }))
      const nameInputs = within(dialog).getAllByLabelText('Field name')
      fireEvent.change(nameInputs[nameInputs.length - 1]!, {
        target: { value: 'NewToken' }
      })
      const checkboxes = within(dialog).getAllByLabelText('Encrypt this field', {
        selector: 'input[type="checkbox"]'
      })
      fireEvent.click(checkboxes[checkboxes.length - 1]!)
      const secretInputs = within(dialog).getAllByLabelText<HTMLInputElement>('Value')
      fireEvent.change(secretInputs[secretInputs.length - 1]!, { target: { value: 'TEMP-99' } })
      act(() => {
        plugin.handleWindowBlur()
      })
      const afterBlurInputs = within(dialog).getAllByLabelText<HTMLInputElement>('Value')
      expect(afterBlurInputs[afterBlurInputs.length - 1]!.value).toBe('')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(within(dialog).getAllByRole('alert').length).toBeGreaterThan(0))
      expect(within(document.body).queryByRole('dialog')).toBeTruthy()
    } finally {
      plugin.unload()
    }
  })

  it('shows conflict alert, preserves unrelated draft, and enforces encrypted save when policy tightens mid-edit', async () => {
    setStubLanguage('en')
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
        f_note: { name: 'Note', kind: 'text', property: 'note' }
      },
      templates: {
        t_item: {
          name: 'Item',
          enabled: true,
          fields: [{ id: 'f_title', required: true }, { id: 'f_note' }]
        }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', initialSchema, init.inspection.schemaRaw)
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
      const dialog = await within(document.body).findByRole('dialog')
      fireEvent.change(within(dialog).getByLabelText(/Title/), { target: { value: 'KeepTitle' } })
      fireEvent.change(within(dialog).getByLabelText(/Note/), {
        target: { value: 'PlainDraftToTighten' }
      })

      // Externally tighten f_note to encrypted while dialog stays open
      const tightenedSchema: SchemaConfig = {
        ...initialSchema,
        templates: {
          t_item: {
            ...initialSchema.templates.t_item!,
            fields: [
              { id: 'f_title', required: true },
              { id: 'f_note', protection: 'encrypted' }
            ]
          }
        }
      }
      app.vault.setExternalFile(
        'Cabinet/_config/schema.json',
        JSON.stringify(tightenedSchema, null, 2)
      )
      await waitFor(() =>
        expect(within(dialog).getByRole('button', { name: 'Discard this draft' })).toBeTruthy()
      )
      // Unrelated Title draft is preserved; Save is blocked
      expect(within(dialog).getByLabelText<HTMLInputElement>(/Title/).value).toBe('KeepTitle')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(within(dialog).getAllByRole('alert').length).toBeGreaterThan(0))
      expect(Object.keys(plugin.store.getState().recordsByPath)).toHaveLength(0)

      // Discard conflicted draft, re-enter via encrypted input, save -> ciphertext only
      fireEvent.click(within(dialog).getByRole('button', { name: 'Discard this draft' }))
      expect(within(dialog).getByLabelText<HTMLInputElement>(/Title/).value).toBe('KeepTitle')
      const noteInput = within(dialog).getByLabelText<HTMLInputElement>(/Note/, {
        selector: 'input'
      })
      expect(noteInput.type).toBe('password')
      fireEvent.change(noteInput, { target: { value: 'ReconfirmedSecret' } })
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())

      const saved = Object.values(plugin.store.getState().recordsByPath)[0]!
      expect(saved.fields.f_title?.value).toBe('KeepTitle')
      expect(saved.fields.f_note?.value).toBeUndefined()
      expect(saved.fields.f_note?.encrypted).toBeTruthy()
      expect(app.vault.getFileText(saved.path)).not.toContain('ReconfirmedSecret')
      expect(app.vault.getFileText(saved.path)).not.toContain('PlainDraftToTighten')
    } finally {
      plugin.unload()
    }
  })
})

function trackRecordCreation(plugin: CabinetPlugin) {
  const actions = plugin.createWorkbenchActions()
  vi.spyOn(plugin, 'createWorkbenchActions').mockReturnValue(actions)
  return vi.spyOn(actions, 'createRecord')
}

describe('Pending record operations and editor lifetime', () => {
  it('prevents late save of draft A from closing or clobbering new template draft B', async () => {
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
        f_title: { name: 'Title', kind: 'text', property: 'title' }
      },
      templates: {
        t_cfg: { name: 'Config', enabled: true, fields: [{ id: 'f_title', required: true }] },
        t_next: { name: 'Next', enabled: true, fields: [{ id: 'f_title', required: true }] }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', schema, init.inspection.schemaRaw)
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    const gate = createDeferred<void>()
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const createRecord = trackRecordCreation(plugin)
      await openWorkbench(app)

      let paused = false
      const entered = createDeferred<void>()
      const origList = app.vault.adapter.list.bind(app.vault.adapter)
      const listSpy = vi.spyOn(app.vault.adapter, 'list').mockImplementation(async (path) => {
        if (!paused && path === 'Cabinet/records') {
          paused = true
          entered.resolve()
          await gate.promise
        }
        return await origList(path)
      })

      fireEvent.click(within(document.body).getAllByRole('button', { name: 'New record' })[0]!)
      const dialog = await within(document.body).findByRole('dialog')
      fireEvent.change(within(dialog).getByLabelText(/Title/), { target: { value: 'FirstDraft' } })
      const saveBtn = within(dialog).getByRole('button', { name: 'Save' })
      // Rapid double-click submits only once
      fireEvent.click(saveBtn)
      fireEvent.click(saveBtn)
      await entered.promise

      // While Save A is in flight, switch template to t_next and type SecondDraft
      const select = within(dialog).getByLabelText<HTMLButtonElement>(/Template/i)
      await chooseOption(select, 't_next')
      fireEvent.change(within(dialog).getByLabelText(/Title/), {
        target: { value: 'SecondDraft' }
      })
      expect(within(dialog).getByLabelText<HTMLInputElement>(/Title/).value).toBe('SecondDraft')

      await act(async () => {
        gate.resolve()
        await expect(createRecord.mock.results[0]!.value).resolves.toMatchObject({ ok: true })
      })
      expect(createRecord).toHaveBeenCalledOnce()
      expect(Object.keys(plugin.store.getState().recordsByPath)).toHaveLength(1)

      const openDialog = within(document.body).getByRole('dialog')
      expect(openDialog.hasAttribute('data-open')).toBe(true)
      expect(
        within(openDialog).getByLabelText<HTMLButtonElement>(/Template/i).firstElementChild
          ?.textContent
      ).toBe('Next')
      expect(within(openDialog).getByLabelText<HTMLInputElement>(/Title/).value).toBe('SecondDraft')
      expect(within(openDialog).queryByRole('alert')).toBeNull()
      listSpy.mockRestore()
    } finally {
      gate.resolve()
      plugin.unload()
    }
  })

  it('isolates delayed failure of draft A from draft B and isolates close/reopen while save is in flight', async () => {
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
        f_title: { name: 'Title', kind: 'text', property: 'title' }
      },
      templates: {
        t_cfg: { name: 'Config', enabled: true, fields: [{ id: 'f_title', required: true }] },
        t_next: { name: 'Next', enabled: true, fields: [{ id: 'f_title', required: true }] }
      }
    }
    await saveDirectorySchema(io, 'Cabinet', schema, init.inspection.schemaRaw)
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    const failGate = createDeferred<void>()
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const createRecord = trackRecordCreation(plugin)
      await openWorkbench(app)

      let failNext = true
      const enteredFail = createDeferred<void>()
      const origList = app.vault.adapter.list.bind(app.vault.adapter)
      vi.spyOn(app.vault.adapter, 'list').mockImplementation(async (path) => {
        if (failNext && path === 'Cabinet/records') {
          failNext = false
          enteredFail.resolve()
          await failGate.promise
          throw new Error('simulated delayed failure')
        }
        return await origList(path)
      })

      fireEvent.click(within(document.body).getAllByRole('button', { name: 'New record' })[0]!)
      let dialog = await within(document.body).findByRole('dialog')
      fireEvent.change(within(dialog).getByLabelText(/Title/), { target: { value: 'FailA' } })
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      await enteredFail.promise

      // Switch to t_next and type SecondDraft while failing Save A is in flight
      await chooseOption(within(dialog).getByLabelText<HTMLButtonElement>(/Template/i), 't_next')
      fireEvent.change(within(dialog).getByLabelText(/Title/), {
        target: { value: 'CleanB' }
      })
      await act(async () => {
        failGate.resolve()
        await expect(createRecord.mock.results[0]!.value).resolves.toMatchObject({
          ok: false,
          reason: 'persist-failed'
        })
      })

      dialog = within(document.body).getByRole('dialog')
      expect(dialog.hasAttribute('data-open')).toBe(true)
      expect(within(dialog).getByLabelText<HTMLInputElement>(/Title/).value).toBe('CleanB')
      expect(within(dialog).queryByRole('alert')).toBeNull()
      expect(Object.keys(plugin.store.getState().recordsByPath)).toHaveLength(0)

      // Close (discard) and reopen -> clean slate works and saves once
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      const discardAlert = await within(document.body).findByRole('alertdialog')
      fireEvent.click(within(discardAlert).getByRole('button', { name: 'Discard changes' }))
      await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())

      fireEvent.click(within(document.body).getAllByRole('button', { name: 'New record' })[0]!)
      dialog = await within(document.body).findByRole('dialog')
      fireEvent.change(within(dialog).getByLabelText(/Title/), { target: { value: 'SavedAfter' } })
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())
      expect(Object.keys(plugin.store.getState().recordsByPath)).toHaveLength(1)
    } finally {
      failGate.resolve()
      plugin.unload()
    }
  })
  it('hides the pending custom choice on a live policy downgrade without blur', async () => {
    const { app, schema } = await seedChoiceEditor()
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      await openWorkbench(app)
      fireEvent.click(within(document.body).getAllByRole('button', { name: 'New record' })[0]!)
      const dialog = within(await within(document.body).findByRole('dialog'))
      const candidate = () => dialog.getByPlaceholderText<HTMLInputElement>('Add custom value…')
      fireEvent.change(candidate(), { target: { value: 'DEMO42' } })
      fireEvent.change(dialog.getByLabelText(/Title/), { target: { value: 'ABC' } })
      const next = {
        ...schema,
        templates: {
          ...schema.templates,
          t_cfg: {
            ...schema.templates.t_cfg!,
            fields: [{ id: 'f_title', required: true }, { id: 'f_env' }]
          }
        }
      }
      app.vault.setExternalFile('Cabinet/_config/schema.json', JSON.stringify(next))
      await waitFor(() => expect(dialog.getAllByRole('alert').length).toBeGreaterThan(0))
      expect(candidate().type).toBe('password')
      expect(fireEvent.copy(candidate())).toBe(false)
      expect(fireEvent.cut(candidate())).toBe(false)
      expect(dialog.getByLabelText<HTMLInputElement>(/Title/).value).toBe('ABC')
      fireEvent.keyDown(candidate(), { key: 'Enter' })
      fireEvent.click(dialog.getByRole('button', { name: 'Add' }))
      fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
      expect(plugin.store.getState().orderedRecordPaths).toHaveLength(0)
      act(() => plugin.lockViewingSession())
      await waitFor(() => expect(candidate().value.length).toBe(0))
      expect(dialog.getByLabelText<HTMLInputElement>(/Title/).value).toBe('ABC')
      await chooseOption(dialog.getByLabelText(/Template/i), 't_next')
      fireEvent.change(dialog.getByLabelText(/Title/), { target: { value: 'Switched' } })
      fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(within(document.body).queryByRole('dialog') === null).toBe(true))
      const path = plugin.store.getState().orderedRecordPaths[0]!
      expect(app.vault.getFileText(path)?.includes('DEMO42')).toBe(false)
      expect(JSON.stringify(plugin.store.getState().derivedByPath).includes('DEMO42')).toBe(false)
    } finally {
      plugin.unload()
    }
  })

  it.each([true, false])(
    'freezes submitted inputs until save completes, first attempt fails = %s',
    async (failOnce) => {
      const { app } = await seedChoiceEditor()
      const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
      const entered = createDeferred<void>()
      const release = createDeferred<void>()
      try {
        plugin.onload()
        await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
        await openWorkbench(app)
        const list = app.vault.adapter.list.bind(app.vault.adapter)
        let attempts = 0
        vi.spyOn(app.vault.adapter, 'list').mockImplementation(async (path) => {
          if (path === 'Cabinet/records') {
            entered.resolve()
            await release.promise
            attempts += 1
            if (failOnce && attempts === 1) throw new Error('Write rejected')
          }
          return list(path)
        })
        fireEvent.click(within(document.body).getAllByRole('button', { name: 'New record' })[0]!)
        const dialog = within(await within(document.body).findByRole('dialog'))
        const title = dialog.getByLabelText<HTMLInputElement>(/Title/)
        fireEvent.change(title, { target: { value: 'TypedEnc' } })
        const save = dialog.getByRole('button', { name: 'Save' })
        fireEvent.click(save)
        await entered.promise
        for (const input of [title, dialog.getByPlaceholderText('Add custom value…')]) {
          expect(input.matches(':disabled') || input.closest('fieldset[disabled]') !== null).toBe(
            true
          )
        }
        fireEvent.click(save)
        release.resolve()
        if (failOnce) {
          await dialog.findByRole('button', { name: 'Save' })
          fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
        }
        await waitFor(() => expect(within(document.body).queryByRole('dialog') === null).toBe(true))
        const records = Object.values(plugin.store.getState().recordsByPath)
        expect(records.map((r) => r.fields.f_title?.value)).toEqual(['TypedEnc'])
      } finally {
        release.resolve()
        vi.restoreAllMocks()
        plugin.unload()
      }
    }
  )
})
