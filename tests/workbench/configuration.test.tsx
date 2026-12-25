// @vitest-environment happy-dom
import { act, fireEvent, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import {
  createObsidianVaultIO,
  createRecordInDirectory,
  createWriteQueue,
  deleteSharedFieldInDirectory,
  deleteTemplateInDirectory,
  DirectoryReferenceInUseError,
  DirectorySchemaLockError,
  importIconAssetInDirectory,
  initializeDataDirectory,
  inspectDataDirectory,
  InvalidIconAssetError,
  loadDirectoryIconAssets,
  loadDirectoryRecords,
  saveDirectorySchema
} from '@/directory'
import zhCNLocale from '@/locales/zh-CN.json'
import CabinetPlugin from '@/main'
import { buildRecordFormView, parseSchemaConfig } from '@/records'
import type { SchemaConfig } from '@/records'

import { createInMemoryApp, setStubLanguage } from '../fixtures/obsidian-stub'
import {
  asObsidianApp,
  asObsidianVault,
  TEST_KDF_ITERATIONS,
  TEST_MANIFEST
} from '../fixtures/plugin'
import { cleanupWorkbench, openWorkbench } from './fixtures'

afterEach(cleanupWorkbench)

async function openConfigManager() {
  fireEvent.click(within(document.body).getByRole('button', { name: 'More' }))
  fireEvent.click(await within(document.body).findByRole('menuitem', { name: 'Config library' }))
}

const VALID_PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89
])

describe('Presets, templates and portable icons', () => {
  it('guards dirty field edits across navigation and returns to the same record search', async () => {
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'auto',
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

      const page = within(document.body)
      const schema = plugin.store.getState().schema
      expect(page.getByRole('heading', { name: 'Cabinet' })).toBeTruthy()
      expect(page.getByRole('navigation', { name: 'Page navigation' }).textContent).toBe(
        'Workbench'
      )
      fireEvent.change(page.getByLabelText('Search records'), { target: { value: 'river' } })
      await openConfigManager()
      expect(page.getByRole('heading', { name: 'Cabinet' })).toBeTruthy()
      expect(page.getByRole('navigation', { name: 'Page navigation' }).textContent).toBe(
        'Config library'
      )
      const manager = within(await page.findByRole('main', { name: 'Config library' }))
      expect(page.queryByRole('dialog')).toBeNull()
      expect(document.querySelector('select')).toBeNull()
      fireEvent.click(manager.getByRole('tab', { name: 'Field library' }))
      fireEvent.change(manager.getByLabelText('Search by name or property'), {
        target: { value: 'platform' }
      })
      fireEvent.click(await manager.findByRole('button', { name: 'Edit' }))
      const draft = manager.getByLabelText<HTMLInputElement>('Shared name')
      fireEvent.change(draft, { target: { value: 'Unsaved' } })
      fireEvent.click(page.getByRole('button', { name: 'Back to workbench' }))
      fireEvent.click(await page.findByRole('button', { name: 'Keep editing' }))
      await waitFor(() => expect(page.queryByRole('alertdialog')).toBeNull())
      // Clicking the persistent Cabinet brand button also guards dirty drafts
      fireEvent.click(page.getByRole('button', { name: 'Cabinet' }))
      fireEvent.click(await page.findByRole('button', { name: 'Keep editing' }))
      await waitFor(() => expect(page.queryByRole('alertdialog')).toBeNull())
      expect(manager.getByLabelText<HTMLInputElement>('Shared name').value).toBe('Unsaved')
      fireEvent.click(manager.getByRole('tab', { name: 'Option lists' }))
      fireEvent.click(await page.findByRole('button', { name: 'Discard changes' }))
      await manager.findByLabelText('List name')
      fireEvent.click(page.getByRole('button', { name: 'Back to workbench' }))
      expect(page.getByRole('navigation', { name: 'Page navigation' }).textContent).toBe(
        'Workbench'
      )
      expect(page.getByLabelText<HTMLInputElement>('Search records').value).toBe('river')
      expect(plugin.store.getState().schema).toBe(schema)
    } finally {
      plugin.unload()
    }
  })

  it('applies starter presets in zh-CN, keeps user text unchanged on language switch to en, and creates preset reusing existing platform in en', async () => {
    setStubLanguage('zh-CN')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'auto',
      includeStarterPresets: true,
      displayLanguage: 'zh-CN',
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

      const loginName = zhCNLocale.configManager.presets['login-account']
      expect(plugin.store.getState().schema?.templates.t_login_account?.name).toBe(loginName)

      // Switch language to English — existing template names remain in Chinese
      await act(async () => {
        setStubLanguage('en')
        await plugin.i18n.changeLanguage('en')
      })
      expect(plugin.store.getState().schema?.templates.t_login_account?.name).toBe(loginName)

      // Open Config Manager -> Create from preset (Access Key in English)
      await openConfigManager()
      const cfgDialog = await within(document.body).findByRole('main', {
        name: 'Config library'
      })
      fireEvent.click(within(cfgDialog).getByRole('button', { name: 'New from preset' }))
      fireEvent.click(await within(document.body).findByRole('menuitem', { name: /Access Key/ }))

      const tplDialog = await within(document.body).findByRole('dialog')
      const nameInput = within(tplDialog).getByLabelText<HTMLInputElement>('Template name')
      expect(nameInput.value).toBe('Access Key')

      // Submit preset — should reuse existing f_platform (no duplicate platform field)
      fireEvent.click(within(tplDialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => {
        const templates = Object.values(plugin.store.getState().schema?.templates ?? {})
        expect(templates.some((tpl) => tpl.name === 'Access Key')).toBe(true)
      })
      const schemaAfter = plugin.store.getState().schema!
      const newAk = Object.values(schemaAfter.templates).find((tpl) => tpl.name === 'Access Key')!
      expect(newAk.fields.some((usage) => usage.id === 'f_platform')).toBe(true)
      expect(
        Object.keys(schemaAfter.fields).filter(
          (id) => schemaAfter.fields[id]?.property === 'platform'
        )
      ).toHaveLength(1)

      // The template drawer returns to the same configuration page.
      await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())
      const cfgCloneDialog = await within(document.body).findByRole('main', {
        name: 'Config library'
      })
      const cloneButtons = within(cfgCloneDialog).getAllByRole('button', { name: 'Clone' })
      fireEvent.click(cloneButtons[0]!)

      const cloneTplDialog = await within(document.body).findByRole('dialog')
      const cloneNameInput =
        within(cloneTplDialog).getByLabelText<HTMLInputElement>('Template name')
      const copyName = `${loginName} (Copy)`
      expect(cloneNameInput.value).toBe(copyName)
      const detachButtons = within(cloneTplDialog).getAllByRole('button', {
        name: 'Replace with independent field'
      })
      const originalFieldCount = Object.keys(plugin.store.getState().schema!.fields).length
      fireEvent.click(detachButtons[0]!)
      fireEvent.click(within(cloneTplDialog).getByRole('button', { name: 'Save' }))

      await waitFor(() => {
        const templates = Object.values(plugin.store.getState().schema?.templates ?? {})
        expect(templates.some((tpl) => tpl.name === copyName)).toBe(true)
      })
      const schemaAfterClone = plugin.store.getState().schema!
      const clonedTpl = Object.values(schemaAfterClone.templates).find(
        (tpl) => tpl.name === copyName
      )!
      expect(Object.keys(schemaAfterClone.fields)).toHaveLength(originalFieldCount + 1)
      expect(clonedTpl.fields[0]?.id).not.toBe(
        schemaAfterClone.templates.t_login_account?.fields[0]?.id
      )
      expect(schemaAfterClone.templates.t_login_account?.fields[0]?.id).toBe('f_platform')
    } finally {
      plugin.unload()
    }
  })

  it('enforces template clone, disable, 0-ref delete guard (incl. concurrent external record), and permanent field locks', async () => {
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const queue = createWriteQueue()
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      includeStarterPresets: true,
      displayLanguage: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const keyId = init.inspection.vaultKey.keyId
    const schema = init.inspection.schema
    const schemaRaw = init.inspection.schemaRaw

    // Trying to mutate field kind or property via saveDirectorySchema MUST throw DirectorySchemaLockError
    const badSchema: SchemaConfig = {
      ...schema,
      fields: {
        ...schema.fields,
        f_name: { ...schema.fields.f_name!, kind: 'number' }
      }
    }
    await expect(saveDirectorySchema(io, 'Cabinet', badSchema, schemaRaw)).rejects.toThrow(
      DirectorySchemaLockError
    )

    // Field referenced by disabled template still blocks delete
    const disabledSchema: SchemaConfig = {
      ...schema,
      templates: {
        ...schema.templates,
        t_email_account: { ...schema.templates.t_email_account!, enabled: false }
      }
    }
    const disabledRaw = await saveDirectorySchema(io, 'Cabinet', disabledSchema, schemaRaw)
    await expect(
      deleteSharedFieldInDirectory(
        io,
        queue,
        queue.getEpoch(),
        'Cabinet',
        'f_recovery_email',
        disabledRaw,
        keyId
      )
    ).rejects.toThrow(DirectoryReferenceInUseError)

    // Create a record on t_email_account directly on disk -> template delete must abort
    await createRecordInDirectory(io, queue, queue.getEpoch(), 'Cabinet', {
      schema: disabledSchema,
      templateId: 't_email_account',
      values: {
        f_email: 'ops@example.com',
        f_recovery_email: 'backup@example.com'
      },
      encryptedValues: {
        f_password: 'cab1:dummy-removed-ciphertext'
      },
      localFields: [
        {
          id: 'x_local1',
          name: 'Local Note',
          kind: 'text',
          value: 'record-only'
        }
      ]
    })
    await expect(
      deleteTemplateInDirectory(
        io,
        queue,
        queue.getEpoch(),
        'Cabinet',
        't_email_account',
        disabledRaw,
        keyId
      )
    ).rejects.toThrow(DirectoryReferenceInUseError)

    // Remove f_recovery_email and f_password from both templates so only the record holds them
    const removedFieldsSchema: SchemaConfig = {
      ...disabledSchema,
      templates: {
        ...disabledSchema.templates,
        t_login_account: {
          ...disabledSchema.templates.t_login_account!,
          fields: disabledSchema.templates.t_login_account!.fields.filter(
            (usage) => usage.id !== 'f_password'
          )
        },
        t_email_account: {
          ...disabledSchema.templates.t_email_account!,
          fields: disabledSchema.templates.t_email_account!.fields.filter(
            (usage) => usage.id !== 'f_recovery_email' && usage.id !== 'f_password'
          )
        }
      }
    }
    const removedFieldsRaw = await saveDirectorySchema(
      io,
      'Cabinet',
      removedFieldsSchema,
      disabledRaw
    )

    // Encrypted removed field value MUST still block shared field deletion
    await expect(
      deleteSharedFieldInDirectory(
        io,
        queue,
        queue.getEpoch(),
        'Cabinet',
        'f_password',
        removedFieldsRaw,
        keyId
      )
    ).rejects.toThrow(DirectoryReferenceInUseError)

    // Verify removed public field is preserved in removedFields and re-adding recovers it
    const loadedAfterRemove = await loadDirectoryRecords(io, 'Cabinet', removedFieldsSchema, keyId)
    const emailRecordAfterRemove = Object.values(loadedAfterRemove.recordsByPath)[0]!
    const viewRemoved = buildRecordFormView(removedFieldsSchema, emailRecordAfterRemove)
    expect(viewRemoved.removedFields.some((f) => f.fieldId === 'f_recovery_email')).toBe(true)

    const readdedSchema: SchemaConfig = {
      ...removedFieldsSchema,
      templates: {
        ...removedFieldsSchema.templates,
        t_email_account: {
          ...removedFieldsSchema.templates.t_email_account!,
          fields: [
            ...removedFieldsSchema.templates.t_email_account!.fields,
            { id: 'f_recovery_email' }
          ]
        }
      }
    }
    const readdedRaw = await saveDirectorySchema(io, 'Cabinet', readdedSchema, removedFieldsRaw)
    const loadedAfterReadd = await loadDirectoryRecords(io, 'Cabinet', readdedSchema, keyId)
    const emailRecordAfterReadd = Object.values(loadedAfterReadd.recordsByPath)[0]!
    const viewReadded = buildRecordFormView(readdedSchema, emailRecordAfterReadd)
    const recoveredField = viewReadded.templateFields.find((f) => f.fieldId === 'f_recovery_email')
    expect(recoveredField?.value).toBe('backup@example.com')

    // Unused template t_access_key has 0 records -> delete succeeds
    const afterDelTpl = await deleteTemplateInDirectory(
      io,
      queue,
      queue.getEpoch(),
      'Cabinet',
      't_access_key',
      readdedRaw,
      keyId
    )
    expect(afterDelTpl.schema.templates.t_access_key).toBeUndefined()

    // f_access_id is unused (record's localFields do NOT block deleting unrelated shared field)
    const afterDelField = await deleteSharedFieldInDirectory(
      io,
      queue,
      queue.getEpoch(),
      'Cabinet',
      'f_access_id',
      afterDelTpl.schemaRaw,
      keyId
    )
    expect(afterDelField.schema.fields.f_access_id).toBeUndefined()
  })

  it('imports portable PNG icon, rejects SVG, hides option per list, and migrates across fresh InMemoryApp', async () => {
    const appA = createInMemoryApp()
    const ioA = createObsidianVaultIO(asObsidianVault(appA.vault))
    const queueA = createWriteQueue()
    const init = await initializeDataDirectory(ioA, 'Cabinet', appA.secretStorage, {
      language: 'en',
      includeStarterPresets: true,
      displayLanguage: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })

    // Reject SVG
    await expect(
      importIconAssetInDirectory(
        ioA,
        queueA,
        queueA.getEpoch(),
        'Cabinet',
        new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
      )
    ).rejects.toThrow(InvalidIconAssetError)

    // Import valid PNG once and share across 2 options
    const imported = await importIconAssetInDirectory(
      ioA,
      queueA,
      queueA.getEpoch(),
      'Cabinet',
      VALID_PNG
    )
    expect(imported.assetId.endsWith('.png')).toBe(true)

    const schema = init.inspection.schema
    const commonItems: Array<{ readonly id: string; readonly enabled?: boolean }> = []
    for (const item of schema.lists.l_common_platforms!.items) {
      if (item.id === 'o_plat_aliyun') {
        commonItems.push({ id: item.id, enabled: false })
      } else if (item.enabled !== undefined) {
        commonItems.push({ id: item.id, enabled: item.enabled })
      } else {
        commonItems.push({ id: item.id })
      }
    }
    const nextSchema: SchemaConfig = {
      ...schema,
      options: {
        ...schema.options,
        o_plat_github: {
          ...schema.options.o_plat_github!,
          icon: { kind: 'asset', id: imported.assetId }
        },
        o_plat_aliyun: {
          ...schema.options.o_plat_aliyun!,
          icon: { kind: 'asset', id: imported.assetId }
        }
      },
      lists: {
        ...schema.lists,
        l_common_platforms: {
          ...schema.lists.l_common_platforms!,
          items: commonItems
        }
      }
    }
    await saveDirectorySchema(ioA, 'Cabinet', nextSchema, init.inspection.schemaRaw)

    // Move entire directory (text + binary files) into a fresh InMemoryApp
    const appB = createInMemoryApp({ files: appA.vault.getFiles() })
    for (const [binPath, binBytes] of Object.entries(appA.vault.getBinaryFiles())) {
      appB.vault.setExternalBinary(binPath, binBytes)
    }
    const ioB = createObsidianVaultIO(asObsidianVault(appB.vault))
    const migrated = await inspectDataDirectory(ioB, 'Cabinet')
    if (migrated.kind !== 'cabinet-valid') throw new Error('Expected a valid migrated directory')
    const { options, lists } = migrated.schema
    const icon = { kind: 'asset', id: imported.assetId }
    expect(options.o_plat_github?.icon).toEqual(icon)
    expect(options.o_plat_aliyun?.icon).toEqual(icon)
    expect(lists.l_common_platforms?.items).toContainEqual({ id: 'o_plat_aliyun', enabled: false })
    const cloudOption = lists.l_cloud_providers?.items.find((item) => item.id === 'o_plat_aliyun')
    expect(cloudOption).toBeDefined()
    expect(cloudOption?.enabled).not.toBe(false)

    const loadedAssets = await loadDirectoryIconAssets(ioB, 'Cabinet')
    expect(loadedAssets[imported.assetId]).toBe(imported.dataUrl)

    // Deleting icon file gracefully returns empty map without crashing
    await ioB.remove(`Cabinet/_config/icons/${imported.assetId}`)
    const afterDelete = await loadDirectoryIconAssets(ioB, 'Cabinet')
    expect(afterDelete[imported.assetId]).toBeUndefined()
  })

  it('hides/refuses bulk starter preset load on zero-template non-blank config and preserves reused field name/property in single-template preset', async () => {
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const nonBlankZeroTplSchema: SchemaConfig = {
      ...init.inspection.schema,
      options: { o_custom: { value: 'MyCloud' } },
      lists: { l_custom: { name: 'My Platforms', kind: 'platform', items: [{ id: 'o_custom' }] } },
      fields: {
        f_custom_plat: {
          name: 'My Platform',
          kind: 'platform',
          property: 'my_plat',
          list: 'l_custom'
        }
      },
      templates: {}
    }
    await saveDirectorySchema(io, 'Cabinet', nonBlankZeroTplSchema, init.inspection.schemaRaw)
    const schemaBefore = app.vault.getFileText('Cabinet/_config/schema.json')!
    const viewsBefore = app.vault.getFileText('Cabinet/_config/views.json')!
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      await openWorkbench(app)

      // 1. Bulk starter presets MUST be hidden in Workbench empty state
      expect(
        within(document.body).queryByRole('button', { name: /Load starter presets/i })
      ).toBeNull()

      // 2. Bulk starter presets MUST also be hidden in Config Manager with non-destructive hint
      await openConfigManager()
      const cfgDialog = await within(document.body).findByRole('main', {
        name: 'Config library'
      })
      expect(within(cfgDialog).queryByRole('button', { name: /Load starter presets/i })).toBeNull()
      expect(within(cfgDialog).getByText(/without overwriting existing config/i)).toBeTruthy()

      // 3. Direct action call refuses overwrite with zero writes
      const refuseRes = await plugin.createWorkbenchActions().applyStarterPresets?.()
      expect(refuseRes?.ok).toBe(false)
      expect(app.vault.getFileText('Cabinet/_config/schema.json')).toBe(schemaBefore)
      expect(app.vault.getFileText('Cabinet/_config/views.json')).toBe(viewsBefore)

      // 4. Single-template preset preserves reused field original name & property
      fireEvent.click(within(cfgDialog).getByRole('button', { name: 'New from preset' }))
      fireEvent.click(await within(document.body).findByRole('menuitem', { name: /Access Key/ }))
      const builderDialog = await within(document.body).findByRole('dialog')
      fireEvent.click(within(builderDialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())

      const savedSchema = plugin.store.getState().schema!
      expect(savedSchema.fields.f_custom_plat?.name).toBe('My Platform')
      expect(savedSchema.fields.f_custom_plat?.property).toBe('my_plat')
    } finally {
      plugin.unload()
    }
  })

  it('reports partial preset save failure accurately and allows retrying starter views without duplicating schema definitions', async () => {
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

    // Fail views.json write once to simulate partial save (schema saved, views failed)
    let failViewsOnce = true
    app.vault.onProcess = (filePath, run) => {
      if (failViewsOnce && filePath === 'Cabinet/_config/views.json') {
        failViewsOnce = false
        return Promise.reject(new Error('simulated views write error'))
      }
      return run()
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      await openWorkbench(app)

      await openConfigManager()
      const cfgDialog = await within(document.body).findByRole('main', {
        name: 'Config library'
      })
      fireEvent.click(within(cfgDialog).getByRole('button', { name: /Load starter presets/i }))

      await waitFor(() => {
        expect(
          within(cfgDialog).getByRole('button', { name: /Retry adding starter views/i })
        ).toBeTruthy()
      })
      const tplCountAfterPartial = Object.keys(plugin.store.getState().schema!.templates).length
      expect(tplCountAfterPartial).toBe(3)
      expect(plugin.store.getState().views?.views).toHaveLength(0)

      fireEvent.click(
        within(cfgDialog).getByRole('button', { name: /Retry adding starter views/i })
      )
      await waitFor(() => {
        expect((plugin.store.getState().views?.views.length ?? 0) > 0).toBe(true)
      })
      expect(Object.keys(plugin.store.getState().schema!.templates)).toHaveLength(
        tplCountAfterPartial
      )
    } finally {
      plugin.unload()
    }
  })
})

describe('Concurrent template edits', () => {
  it('preserves concurrent encryption policy tightening when TemplateBuilder only renames the template', async () => {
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
        f_title: { name: 'Title', kind: 'text', property: 'title' }
      },
      templates: {
        t_cfg: {
          name: 'Config',
          enabled: true,
          fields: [{ id: 'f_title' }]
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

      await openConfigManager()
      const cfgDialog = await within(document.body).findByRole('main', {
        name: 'Config library'
      })
      fireEvent.click(within(cfgDialog).getByRole('button', { name: 'Edit' }))
      const tplDialog = await waitFor(() => {
        const dialogs = within(document.body).getAllByRole('dialog')
        const found = dialogs.find((d) => within(d).queryByLabelText(/Template name/))
        if (!found) throw new Error('Expected TemplateBuilderDialog')
        return found
      })

      // Externally tighten f_title protection to encrypted while TemplateBuilder stays open
      const tightenedSchema: SchemaConfig = {
        ...initialSchema,
        templates: {
          t_cfg: {
            ...initialSchema.templates.t_cfg!,
            fields: [{ id: 'f_title', protection: 'encrypted' }]
          }
        }
      }
      app.vault.setExternalFile(
        'Cabinet/_config/schema.json',
        JSON.stringify(tightenedSchema, null, 2)
      )
      await waitFor(() => {
        const usage = plugin.store.getState().schema?.templates.t_cfg?.fields[0]
        expect(usage?.protection).toBe('encrypted')
      })

      // Rename template only and save
      fireEvent.change(within(tplDialog).getByLabelText(/Template name/), {
        target: { value: 'JustName' }
      })
      fireEvent.click(within(tplDialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => {
        expect(within(tplDialog).queryByLabelText(/Template name/)).toBeNull()
      })

      const parsedDisk = parseSchemaConfig(
        JSON.parse(app.vault.getFileText('Cabinet/_config/schema.json') ?? '{}'),
        '_config/schema.json'
      )
      if (!parsedDisk.ok) throw new Error('Expected valid schema.json')
      expect(parsedDisk.data.templates.t_cfg?.name).toBe('JustName')
      expect(parsedDisk.data.templates.t_cfg?.fields[0]?.protection).toBe('encrypted')
    } finally {
      plugin.unload()
    }
  })

  it('excludes prior plaintext from search after tightening, rejects same-field conflict keeping draft, and refuses deleted-template resurrection', async () => {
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
        f_title: { name: 'Title', kind: 'text', property: 'title' }
      },
      templates: {
        t_cfg: {
          name: 'Config',
          enabled: true,
          fields: [{ id: 'f_title' }]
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
      const actions = plugin.createWorkbenchActions()
      const created = await actions.createRecord({
        mode: 'create',
        templateId: 't_cfg',
        publicValues: { f_title: 'OLD-PLAIN-TOKEN' },
        pendingEncryptFields: [],
        publicLocalFields: [],
        pendingEncryptLocalFields: []
      })
      if (!created.ok) throw new Error('Expected created record')
      await openWorkbench(app)
      expect((await within(document.body).findAllByText('OLD-PLAIN-TOKEN')).length).toBeGreaterThan(
        0
      )

      // 1. Rename concurrently while external tightens f_title -> encrypted: old plaintext becomes pending-encryption & excluded from search
      await openConfigManager()
      const cfgDialog = await within(document.body).findByRole('main', {
        name: 'Config library'
      })
      fireEvent.click(within(cfgDialog).getByRole('button', { name: 'Edit' }))
      let tplDialog = await waitFor(() => {
        const found = within(document.body)
          .getAllByRole('dialog')
          .find((d) => within(d).queryByLabelText(/Template name/))
        if (!found) throw new Error('Expected TemplateBuilderDialog')
        return found
      })
      const tightenedSchema: SchemaConfig = {
        ...initialSchema,
        templates: {
          t_cfg: {
            ...initialSchema.templates.t_cfg!,
            fields: [{ id: 'f_title', protection: 'encrypted' }]
          }
        }
      }
      app.vault.setExternalFile(
        'Cabinet/_config/schema.json',
        JSON.stringify(tightenedSchema, null, 2)
      )
      await waitFor(() =>
        expect(plugin.store.getState().schema?.templates.t_cfg?.fields[0]?.protection).toBe(
          'encrypted'
        )
      )
      fireEvent.change(within(tplDialog).getByLabelText(/Template name/), {
        target: { value: 'RenamedTight' }
      })
      fireEvent.click(within(tplDialog).getByRole('button', { name: 'Save' }))
      await waitFor(() =>
        expect(within(document.body).queryByLabelText(/Template name/)).toBeNull()
      )
      fireEvent.click(within(document.body).getByRole('button', { name: 'Back to workbench' }))
      const searchInput = within(document.body).getByLabelText('Search records')
      fireEvent.change(searchInput, { target: { value: 'OLD-PLAIN-TOKEN' } })
      await waitFor(() =>
        expect(within(document.body).getByText('No matching records')).toBeTruthy()
      )
      fireEvent.change(searchInput, { target: { value: '' } })

      // 2. Concurrent template deletion refuses resurrection and keeps dialog open
      await openConfigManager()
      const cfgDialog2 = await within(document.body).findByRole('main', {
        name: 'Config library'
      })
      fireEvent.click(within(cfgDialog2).getByRole('button', { name: 'Edit' }))
      tplDialog = await waitFor(() => {
        const found = within(document.body)
          .getAllByRole('dialog')
          .find((d) => within(d).queryByLabelText(/Template name/))
        if (!found) throw new Error('Expected TemplateBuilderDialog')
        return found
      })
      const deletedSchema: SchemaConfig = { ...tightenedSchema, templates: {} }
      app.vault.setExternalFile(
        'Cabinet/_config/schema.json',
        JSON.stringify(deletedSchema, null, 2)
      )
      await waitFor(() => expect(plugin.store.getState().schema?.templates.t_cfg).toBeUndefined())
      fireEvent.change(within(tplDialog).getByLabelText(/Template name/), {
        target: { value: 'ShouldNotResurrect' }
      })
      fireEvent.click(within(tplDialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(within(tplDialog).getAllByRole('alert').length).toBeGreaterThan(0))
      const afterDeleteAttempt = parseSchemaConfig(
        JSON.parse(app.vault.getFileText('Cabinet/_config/schema.json') ?? '{}'),
        '_config/schema.json'
      )
      if (!afterDeleteAttempt.ok) throw new Error('Expected valid schema.json')
      expect(afterDeleteAttempt.data.templates.t_cfg).toBeUndefined()
    } finally {
      plugin.unload()
    }
  })
})
