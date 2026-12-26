// @vitest-environment happy-dom
import { fireEvent, render, waitFor, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createObsidianVaultIO,
  createRecordInDirectory,
  createWriteQueue,
  initializeDataDirectory,
  saveDirectorySchema,
  saveDirectoryViews
} from '@/directory'
import { createCabinetI18n } from '@/i18n'
import CabinetPlugin from '@/main'
import * as recordsModule from '@/records'
import type { ParsedRecord, SchemaConfig, ViewsConfig } from '@/records'
import { parseJsonConfig, parseViewsConfig, SCHEMA_FORMAT, SCHEMA_VERSION } from '@/records'
import { RecordsDataTable } from '@/RecordsDataTable'
import type { IndexedTableRecord } from '@/RecordsDataTable'
import * as viewsModule from '@/views'

import { createInMemoryApp, setStubLanguage } from '../fixtures/obsidian-stub'
import {
  asObsidianApp,
  asObsidianVault,
  TEST_KDF_ITERATIONS,
  TEST_MANIFEST
} from '../fixtures/plugin'
import { chooseOption } from '../fixtures/select'
import { cleanupWorkbench, openRecordDetail, openWorkbench } from './fixtures'

afterEach(cleanupWorkbench)

function readViewsJson(app: ReturnType<typeof createInMemoryApp>): ViewsConfig {
  const raw = app.vault.getFileText('Cabinet/_config/views.json')
  if (!raw) throw new Error('Expected views.json')
  const parsed = parseJsonConfig(raw, parseViewsConfig, '_config/views.json')
  if (!parsed.ok) throw new Error('Expected valid views.json')
  return parsed.data
}

function makeCloudFixtures(): { readonly schema: SchemaConfig; readonly views: ViewsConfig } {
  const schema: SchemaConfig = {
    format: SCHEMA_FORMAT,
    version: SCHEMA_VERSION,
    options: {
      o_ali: { value: 'Aliyun' },
      o_ten: { value: 'Tencent Cloud' },
      o_prod: { value: 'Production', color: 'orange' },
      o_test: { value: 'Test', color: 'blue' }
    },
    lists: {
      l_common: {
        name: 'Common Platforms',
        kind: 'platform',
        items: [{ id: 'o_ali' }, { id: 'o_ten' }]
      },
      l_cloud: {
        name: 'Cloud Providers',
        kind: 'platform',
        items: [{ id: 'o_ali' }, { id: 'o_ten' }]
      },
      l_env: { name: 'Environment', kind: 'choice', items: [{ id: 'o_prod' }, { id: 'o_test' }] }
    },
    fields: {
      p7: { name: 'Platform', kind: 'platform', property: 'platform', list: 'l_common' },
      u8: { name: 'Username', kind: 'text', property: 'username' },
      a2: { name: 'Access ID', kind: 'text', property: 'access_id' },
      e4: {
        name: 'Environment',
        kind: 'choice',
        property: 'environment',
        multiple: true,
        list: 'l_env'
      },
      n1: { name: 'Port', kind: 'number', property: 'port' },
      s1: { name: 'Secret', kind: 'password' }
    },
    templates: {
      t1: {
        name: 'Login Account',
        enabled: true,
        fields: [{ id: 'p7' }, { id: 'u8' }]
      },
      t2: {
        name: 'Access Key',
        enabled: true,
        fields: [
          { id: 'p7', label: 'Cloud Platform', list: 'l_cloud' },
          { id: 'a2' },
          { id: 'e4' },
          { id: 'n1' },
          { id: 's1', protection: 'encrypted' }
        ]
      }
    }
  }

  const views: ViewsConfig = {
    version: 1,
    defaultView: 'v_cloud',
    views: [
      {
        id: 'v_cloud',
        name: 'Cloud Services',
        templates: ['t1', 't2'],
        tables: {
          t1: { columns: ['p7', 'u8'] },
          t2: { columns: ['p7', 'a2', 'e4', 'n1', 's1'], widths: { p7: 160 } }
        },
        merged: {
          columns: ['p7', 'u8', 'a2', 'e4', 'n1', 's1'],
          sort: [{ field: 'p7', direction: 'asc' }]
        }
      }
    ]
  }
  return { schema, views }
}

async function seedCloudApp() {
  setStubLanguage('en')
  const app = createInMemoryApp()
  const io = createObsidianVaultIO(asObsidianVault(app.vault))
  const queue = createWriteQueue()
  const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
    language: 'en',
    kdfIterations: TEST_KDF_ITERATIONS
  })
  const { schema, views } = makeCloudFixtures()
  await saveDirectorySchema(io, 'Cabinet', schema, init.inspection.schemaRaw)
  await saveDirectoryViews(io, 'Cabinet', views, init.inspection.viewsRaw ?? undefined)

  await createRecordInDirectory(io, queue, queue.getEpoch(), 'Cabinet', {
    schema,
    templateId: 't1',
    shortId: '1111aaaa1111',
    recordId: '1111aaaa111100000000000000000000',
    values: { p7: 'Aliyun', u8: 'ops' }
  })
  await createRecordInDirectory(io, queue, queue.getEpoch(), 'Cabinet', {
    schema,
    templateId: 't2',
    shortId: '2222bbbb2222',
    recordId: '2222bbbb222200000000000000000000',
    values: { p7: 'Aliyun', a2: 'DEMO-001', e4: ['Production'], n1: 443 },
    encryptedValues: { s1: `cb1:${init.inspection.vaultKey.keyId}:AAAA:BBBB` },
    localFields: [{ id: 'x_tkt1', name: 'Ticket ID', kind: 'text', value: 'OPS-42' }]
  })
  await createRecordInDirectory(io, queue, queue.getEpoch(), 'Cabinet', {
    schema,
    templateId: 't2',
    shortId: '3333cccc3333',
    recordId: '3333cccc333300000000000000000000',
    values: { p7: 'Tencent Cloud', a2: 'DEMO-002', e4: ['Test'], n1: 80 }
  })

  app.initialData = {
    activeDirectory: 'Cabinet',
    knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
  }
  return { app, io, schema, views }
}

async function findOpenPopover() {
  return waitFor(() => {
    const pop = document.body.querySelector<HTMLElement>('[data-slot="popover-content"][data-open]')
    expect(pop).toBeTruthy()
    return pop!
  })
}

describe('Multi-template views in the workbench', () => {
  it('supports Cloud Services unified view filter -> merge (preserving filter) -> alias tooltip -> search -> resize width -> reopen reset', async () => {
    const { app } = await seedCloudApp()
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const viewsBefore = app.vault.getFileText('Cabinet/_config/views.json')!
      const { leaf, view } = await openWorkbench(app)

      // Default split mode: 2 tables (Login Account · 1, Access Key · 2)
      const splitT1 = view.contentEl.querySelector<HTMLElement>('[data-table-key="split:t1"]')!
      const splitT2 = view.contentEl.querySelector<HTMLElement>('[data-table-key="split:t2"]')!
      expect(within(splitT1).getByRole('heading', { name: 'Login Account · 1' })).toBeTruthy()
      expect(within(splitT2).getByRole('heading', { name: 'Access Key · 2' })).toBeTruthy()

      // Top-level unified Filter filters BOTH split tables to Aliyun -> 1/1 + 1/2 = 2 records; views.json untouched
      const filterBtn = within(view.contentEl).getByRole('button', { name: /^Filter/ })
      fireEvent.click(filterBtn)
      const filterPop = await findOpenPopover()
      fireEvent.click(within(filterPop).getByRole('button', { name: 'Platform' }))
      fireEvent.click(within(filterPop).getByRole('button', { name: 'Aliyun' }))
      fireEvent.click(filterBtn)
      await waitFor(() =>
        expect(document.body.querySelector('[data-slot="popover-content"][data-open]')).toBeNull()
      )
      await waitFor(() => {
        expect(within(splitT1).getByRole('heading', { name: 'Login Account · 1 / 1' })).toBeTruthy()
        expect(within(splitT2).getByRole('heading', { name: 'Access Key · 1 / 2' })).toBeTruthy()
      })
      expect(app.vault.getFileText('Cabinet/_config/views.json')).toBe(viewsBefore)

      // Merge into one table -> preserves active view filter (2 / 3), clearing filter reveals all 3 records
      fireEvent.click(within(view.contentEl).getByRole('button', { name: 'Merge into one table' }))
      const mergedSection = await waitFor(() => {
        const el = view.contentEl.querySelector<HTMLElement>('[data-table-key="merged"]')
        expect(el).toBeTruthy()
        return el!
      })
      expect(within(mergedSection).getByRole('heading', { name: 'Merged · 2 / 3' })).toBeTruthy()
      fireEvent.click(within(view.contentEl).getByRole('button', { name: 'Clear filters' }))
      await waitFor(() => {
        expect(within(mergedSection).getByRole('heading', { name: 'Merged · 3' })).toBeTruthy()
        expect(within(mergedSection).getByText('DEMO-002')).toBeTruthy()
      })
      expect(app.vault.getFileText('Cabinet/_config/views.json')).toBe(viewsBefore)

      // Click alias tooltip button in merged header -> reveals both template names without changing sort
      const aliasBtn = within(mergedSection).getByRole('button', {
        name: 'Column names across templates for Platform'
      })
      fireEvent.click(aliasBtn)
      await waitFor(() => {
        expect(within(document.body).getByText('Cloud Platform')).toBeTruthy()
      })
      expect(app.vault.getFileText('Cabinet/_config/views.json')).toBe(viewsBefore)

      // Search Aliyun ops-42 -> hits ONLY DEMO-001 (public local field searchable)
      fireEvent.change(within(view.contentEl).getByLabelText('Search records'), {
        target: { value: 'Aliyun ops-42' }
      })
      await waitFor(() => {
        expect(within(mergedSection).getByRole('heading', { name: 'Merged · 1 / 3' })).toBeTruthy()
        expect(within(mergedSection).getByText('DEMO-001')).toBeTruthy()
      })

      // Switch back to split -> preserves search, clearing search restores 2 records; resize t2 p7 via keyboard ArrowRight
      fireEvent.click(within(view.contentEl).getByRole('button', { name: 'Split by template' }))
      const splitT2Again = await waitFor(() => {
        const el = view.contentEl.querySelector<HTMLElement>('[data-table-key="split:t2"]')
        expect(el).toBeTruthy()
        return el!
      })
      expect(within(splitT2Again).getByRole('heading', { name: 'Access Key · 1 / 2' })).toBeTruthy()
      fireEvent.click(within(view.contentEl).getByRole('button', { name: 'Clear search' }))
      await waitFor(() => {
        expect(within(splitT2Again).getByRole('heading', { name: 'Access Key · 2' })).toBeTruthy()
      })
      const resizeHandle = within(splitT2Again).getByRole('separator', {
        name: 'Resize Cloud Platform column'
      })
      fireEvent.keyDown(resizeHandle, { key: 'ArrowRight' })

      await waitFor(() => {
        const nextViewsRaw = app.vault.getFileText('Cabinet/_config/views.json')!
        const parsed = readViewsJson(app)
        expect(parsed.views[0]?.tables.t2?.widths?.p7).toBe(176)
        expect(parsed.views[0]?.tables.t1).toEqual({ columns: ['p7', 'u8'] })
        expect(parsed.views[0]?.merged).toEqual({
          columns: ['p7', 'u8', 'a2', 'e4', 'n1', 's1'],
          sort: [{ field: 'p7', direction: 'asc' }]
        })
        expect(nextViewsRaw).not.toContain('Aliyun')
        expect(nextViewsRaw).not.toContain('layoutMode')
      })

      // Close & reopen workbench -> restores unfiltered split mode (1 & 2 records)
      await leaf.detach()
      view.contentEl.remove()
      const reopened = await openWorkbench(app)
      expect(
        within(
          reopened.view.contentEl.querySelector<HTMLElement>('[data-table-key="split:t1"]')!
        ).getByRole('heading', { name: 'Login Account · 1' })
      ).toBeTruthy()
      expect(
        within(
          reopened.view.contentEl.querySelector<HTMLElement>('[data-table-key="split:t2"]')!
        ).getByRole('heading', { name: 'Access Key · 2' })
      ).toBeTruthy()
    } finally {
      plugin.unload()
    }
  })

  it('persists column visibility, 3-state header sort, and auto-prunes sort when hiding sorted column', async () => {
    const { app } = await seedCloudApp()
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const { view } = await openWorkbench(app)

      const splitT2 = view.contentEl.querySelector<HTMLElement>('[data-table-key="split:t2"]')!
      // Encrypted column header has NO sort button
      const secretTh = within(splitT2).getByText('Secret').closest('th')!
      expect(within(secretTh).queryByRole('button', { name: 'Secret' })).toBeNull()

      // Sort by Port asc -> 80 before 443
      const portSortBtn = within(splitT2).getByRole('button', { name: 'Port' })
      fireEvent.click(portSortBtn)
      await waitFor(() => {
        expect(portSortBtn.closest('th')?.getAttribute('aria-sort')).toBe('ascending')
      })
      const ascRows = [...splitT2.querySelectorAll('tbody tr')].map((tr) => tr.textContent ?? '')
      expect(ascRows[0]).toContain('DEMO-002')
      expect(ascRows[1]).toContain('DEMO-001')

      // 2nd click -> Port desc -> 443 before 80
      fireEvent.click(portSortBtn)
      await waitFor(() => {
        expect(portSortBtn.closest('th')?.getAttribute('aria-sort')).toBe('descending')
      })
      const descRows = [...splitT2.querySelectorAll('tbody tr')].map((tr) => tr.textContent ?? '')
      expect(descRows[0]).toContain('DEMO-001')
      expect(descRows[1]).toContain('DEMO-002')

      // Open Settings dropdown -> drill down into Columns -> hide Environment while keeping Port desc
      fireEvent.click(within(splitT2).getByRole('button', { name: 'Table & template settings' }))
      const settingsPop = await findOpenPopover()
      fireEvent.click(within(settingsPop).getByRole('button', { name: /^Columns/ }))
      const envToggle = await within(settingsPop).findByRole('button', {
        name: 'Environment',
        pressed: true
      })
      fireEvent.click(envToggle)

      await waitFor(() => {
        const parsed = readViewsJson(app)
        expect(parsed.views[0]?.tables.t2?.columns).not.toContain('e4')
        expect(parsed.views[0]?.tables.t2?.sort).toEqual([{ field: 'n1', direction: 'desc' }])
      })

      // 3rd click on Port clears sorting back to unsorted
      fireEvent.click(within(splitT2).getByRole('button', { name: 'Port' }))
      await waitFor(() => {
        expect(portSortBtn.closest('th')?.getAttribute('aria-sort')).toBeNull()
        expect(readViewsJson(app).views[0]?.tables.t2?.sort ?? []).toEqual([])
      })
    } finally {
      plugin.unload()
    }
  })

  it('keeps two open workbench panes completely independent for view, layout, and filters', async () => {
    const { app } = await seedCloudApp()
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))

      const pane1 = await openWorkbench(app)
      const pane2 = await openWorkbench(app)

      // Pane 1 switches to the merged table and searches for Tencent Cloud.
      fireEvent.click(
        within(pane1.view.contentEl).getByRole('button', { name: 'Merge into one table' })
      )
      await waitFor(() => {
        expect(pane1.view.contentEl.querySelector('[data-table-key="merged"]')).toBeTruthy()
      })
      fireEvent.change(within(pane1.view.contentEl).getByLabelText('Search records'), {
        target: { value: 'Tencent Cloud' }
      })

      // Pane 2 remains untouched on split layout with unfiltered tables (1 & 2)
      expect(pane2.view.contentEl.querySelector('[data-table-key="merged"]')).toBeNull()
      expect(
        within(
          pane2.view.contentEl.querySelector<HTMLElement>('[data-table-key="split:t1"]')!
        ).getByRole('heading', { name: 'Login Account · 1' })
      ).toBeTruthy()
      expect(
        within(
          pane2.view.contentEl.querySelector<HTMLElement>('[data-table-key="split:t2"]')!
        ).getByRole('heading', { name: 'Access Key · 2' })
      ).toBeTruthy()
    } finally {
      plugin.unload()
    }
  })

  it('supports view CRUD, remove template from view, saved-hidden record jump, and removed-field filter pruning', async () => {
    const { app, schema } = await seedCloudApp()
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const { view } = await openWorkbench(app)

      // Create new custom view with inline required validation, clear buttons, description tooltip, and two-column pinned list
      fireEvent.click(within(view.contentEl).getByRole('button', { name: 'New view' }))
      const viewDialog = await within(document.body).findByRole('dialog')
      const nameInput = within(viewDialog).getByLabelText<HTMLInputElement>(/^Name/)
      expect(nameInput.required).toBe(true)
      fireEvent.click(within(viewDialog).getByRole('button', { name: 'Save' }))
      expect(await within(viewDialog).findByRole('alert')).toBeTruthy()
      expect(nameInput.getAttribute('aria-invalid')).toBe('true')
      fireEvent.change(nameInput, {
        target: { value: 'Temp name' }
      })
      expect(nameInput.getAttribute('aria-invalid')).toBeNull()
      fireEvent.click(within(viewDialog).getByRole('button', { name: 'Clear name' }))
      expect(nameInput.value).toBe('')
      fireEvent.change(nameInput, {
        target: { value: 'Keys only' }
      })
      const descField = within(viewDialog).getByLabelText<HTMLTextAreaElement>('Description')
      expect(descField.tagName).toBe('TEXTAREA')
      expect(descField.placeholder).toBe('Enter view description')
      expect(within(viewDialog).queryByLabelText('Set as default view')).toBeNull()
      fireEvent.change(descField, {
        target: { value: 'Temporary description' }
      })
      fireEvent.click(within(viewDialog).getByRole('button', { name: 'Clear description' }))
      expect(descField.value).toBe('')
      fireEvent.change(descField, {
        target: { value: 'Only access key credentials' }
      })
      fireEvent.click(
        within(viewDialog).getByRole('button', { name: 'Access Key', pressed: false })
      )
      expect(
        within(viewDialog).getByRole('button', { name: 'Access Key', pressed: true })
      ).toBeTruthy()
      fireEvent.click(within(viewDialog).getByRole('button', { name: 'Save' }))
      const keysTab = await waitFor(() =>
        within(view.contentEl).getByRole('tab', { name: 'Keys only' })
      )
      expect(readViewsJson(app).views.find((item) => item.name === 'Keys only')?.description).toBe(
        'Only access key credentials'
      )
      // Active tab suppresses hover/focus tooltip; description is shown inside its dropdown menu
      await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())
      fireEvent.focus(keysTab)
      expect(
        within(document.body).queryByText('Only access key credentials', { selector: 'p' })
      ).toBeNull()
      expect(document.querySelector('[data-slot="tooltip-content"]')).toBeNull()
      fireEvent.blur(keysTab)

      fireEvent.pointerDown(keysTab)
      fireEvent.click(keysTab)
      await waitFor(() => {
        expect(
          within(document.body).getByText('Only access key credentials', { selector: 'p' })
        ).toBeTruthy()
      })
      fireEvent.pointerDown(keysTab)
      fireEvent.click(keysTab)
      await waitFor(() => {
        expect(
          within(document.body).queryByText('Only access key credentials', { selector: 'p' })
        ).toBeNull()
      })

      // Filter view by Tencent Cloud, then create an Aliyun record -> saved-hidden notice + jump
      const viewFilterBtn = within(view.contentEl).getByRole('button', { name: /^Filter/ })
      fireEvent.click(viewFilterBtn)
      const filterPop1 = await findOpenPopover()
      fireEvent.click(within(filterPop1).getByRole('button', { name: 'Cloud Platform' }))
      fireEvent.click(within(filterPop1).getByRole('button', { name: 'Tencent Cloud' }))
      fireEvent.click(viewFilterBtn)
      fireEvent.click(within(view.contentEl).getByRole('button', { name: 'New record' }))
      const recDialog = await within(document.body).findByRole('dialog')
      await chooseOption(within(recDialog).getByLabelText('Cloud Platform'), 'Aliyun')
      fireEvent.change(within(recDialog).getByLabelText('Access ID'), {
        target: { value: 'DEMO-HIDDEN' }
      })
      fireEvent.change(within(recDialog).getByLabelText(/Secret/, { selector: 'input' }), {
        target: { value: 'secret-hidden' }
      })
      fireEvent.click(within(recDialog).getByRole('button', { name: 'Save' }))

      await waitFor(() => {
        expect(
          within(view.contentEl).getByText(/is hidden by the active filter or search/)
        ).toBeTruthy()
      })
      fireEvent.click(within(view.contentEl).getByRole('button', { name: 'View record' }))
      await waitFor(() => {
        expect(within(view.contentEl).getAllByText('DEMO-HIDDEN').length).toBeGreaterThan(0)
      })

      // Apply filter on Platform, then remove Platform from t2 -> filter prunes with notice
      const viewFilterBtn2 = within(view.contentEl).getByRole('button', { name: /^Filter/ })
      fireEvent.click(viewFilterBtn2)
      const filterPop2 = await findOpenPopover()
      fireEvent.click(within(filterPop2).getByRole('button', { name: 'Cloud Platform' }))
      fireEvent.click(within(filterPop2).getByRole('button', { name: 'Aliyun' }))
      fireEvent.click(viewFilterBtn2)
      const actions = plugin.createWorkbenchActions()
      const nextSchema: SchemaConfig = {
        ...schema,
        templates: {
          ...schema.templates,
          t2: {
            ...schema.templates.t2!,
            fields: schema.templates.t2!.fields.filter((u) => u.id !== 'p7')
          }
        }
      }
      await actions.saveSchema(nextSchema)
      await waitFor(() => {
        expect(
          within(view.contentEl).getByText('Cleared filters for fields removed from the template.')
        ).toBeTruthy()
      })

      // Table Settings dropdown does NOT expose destructive remove-from-view action;
      // removing a template from a view is done through Edit view
      fireEvent.click(
        within(view.contentEl).getByRole('button', { name: 'Table & template settings' })
      )
      const settingsPop = await findOpenPopover()
      expect(within(settingsPop).queryByRole('button', { name: /Remove from/ })).toBeNull()
      fireEvent.click(
        within(view.contentEl).getByRole('button', { name: 'Table & template settings' })
      )

      const activeKeysTab = within(view.contentEl).getByRole('tab', {
        name: 'Keys only',
        selected: true
      })
      fireEvent.pointerDown(activeKeysTab)
      fireEvent.click(activeKeysTab)
      fireEvent.click(await within(document.body).findByRole('menuitem', { name: 'Edit view' }))
      const editViewDialog = await within(document.body).findByRole('dialog')
      fireEvent.click(
        within(editViewDialog).getByRole('button', { name: 'Access Key', pressed: true })
      )
      fireEvent.click(within(editViewDialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => {
        expect(within(view.contentEl).getByText('No templates in this view')).toBeTruthy()
      })
      fireEvent.click(within(view.contentEl).getByRole('tab', { name: 'All records' }))
      await waitFor(() => {
        expect(
          within(view.contentEl).getByRole('heading', { name: 'All records · 4' })
        ).toBeTruthy()
      })
    } finally {
      plugin.unload()
    }
  })

  it('shows missing-template record in All Records even with zero templates and disables Edit/Delete', async () => {
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const orphanPath = 'Cabinet/records/orphan123456.md'
    const orphanRaw = [
      '---',
      'record_type: record',
      'record_version: 1',
      'record_id: aabbccddeeff00112233445566778899',
      'record_template: t_deleted',
      '---',
      'orphan body'
    ].join('\n')
    app.vault.setExternalFile(orphanPath, `${orphanRaw}\n`)
    app.initialData = {
      activeDirectory: 'Cabinet',
      knownVaultKeys: { Cabinet: init.inspection.vaultKey.keyId }
    }

    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))

      const leaf = app.workspace.getLeaf('tab')
      await leaf.setViewState({ type: 'cabinet-workbench', active: true })
      const view = leaf.view!
      document.body.appendChild(view.contentEl)

      await openRecordDetail(view.contentEl)
      await waitFor(() => {
        expect(within(view.contentEl).getAllByText(/orphan123456\.md/).length).toBeGreaterThan(0)
      })
      const editBtn = within(view.contentEl).getByRole<HTMLButtonElement>('button', {
        name: 'Edit'
      })
      const deleteBtn = within(view.contentEl).getByRole<HTMLButtonElement>('button', {
        name: 'Delete'
      })
      expect(editBtn.disabled).toBe(true)
      expect(deleteBtn.disabled).toBe(true)
      expect(
        within(view.contentEl).getByRole('button', { name: 'Open note' }).hasAttribute('disabled')
      ).toBe(false)
    } finally {
      plugin.unload()
    }
  })

  it('mounts read-safe All Records when views.json is corrupt without overwriting views.json', async () => {
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const init = await initializeDataDirectory(io, 'Cabinet', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    app.vault.setExternalFile('Cabinet/_config/views.json', '{corrupt-json')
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
      const leaf = app.workspace.getLeaf('tab')
      await leaf.setViewState({ type: 'cabinet-workbench', active: true })
      const view = leaf.view!
      document.body.appendChild(view.contentEl)

      await waitFor(() => {
        expect(within(view.contentEl).getByRole('button', { name: /views\.json/i })).toBeTruthy()
      })
      expect(app.vault.getFileText('Cabinet/_config/views.json')).toBe('{corrupt-json')
    } finally {
      plugin.unload()
    }
  })

  it('supports Shift+Click 3-state multi-column sort, Settings clear sort, and single-commit ownerDocument drag resize', async () => {
    const { app } = await seedCloudApp()
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const { view } = await openWorkbench(app)

      await waitFor(() => {
        expect(view.contentEl.querySelector('[data-table-key="split:t2"]')).toBeTruthy()
      })
      const splitT2 = view.contentEl.querySelector<HTMLElement>('[data-table-key="split:t2"]')!
      const platBtn = within(splitT2).getByRole('button', { name: /Cloud Platform/ })
      const portBtn = within(splitT2).getByRole('button', { name: /Port/ })

      // Shift+Click adds secondary sort rule, toggles desc, and 3rd Shift+Click removes it
      fireEvent.click(platBtn)
      await waitFor(() => expect(readViewsJson(app).views[0]?.tables.t2?.sort).toHaveLength(1))
      fireEvent.click(portBtn, { shiftKey: true })
      await waitFor(() => {
        expect(readViewsJson(app).views[0]?.tables.t2?.sort).toEqual([
          { field: 'p7', direction: 'asc' },
          { field: 'n1', direction: 'asc' }
        ])
      })
      // No standalone Sort button; header displays clearable active sort pill
      expect(within(splitT2).queryByRole('button', { name: /^Sort$/ })).toBeNull()
      expect(within(splitT2).getByRole('button', { name: 'Cloud Platform (2)' })).toBeTruthy()

      // 2nd & 3rd Shift+Click on Port cycles desc -> removes secondary sort rule
      fireEvent.click(portBtn, { shiftKey: true })
      await waitFor(() => {
        expect(readViewsJson(app).views[0]?.tables.t2?.sort).toEqual([
          { field: 'p7', direction: 'asc' },
          { field: 'n1', direction: 'desc' }
        ])
      })
      fireEvent.click(portBtn, { shiftKey: true })
      await waitFor(() => {
        expect(readViewsJson(app).views[0]?.tables.t2?.sort).toEqual([
          { field: 'p7', direction: 'asc' }
        ])
      })

      // Multi-template split cards support collapse & expand
      const collapseBtn = within(splitT2).getByRole('button', { name: 'Collapse table' })
      fireEvent.click(collapseBtn)
      expect(splitT2.querySelector('table')).toBeNull()
      fireEvent.click(within(splitT2).getByRole('button', { name: 'Expand table' }))
      expect(splitT2.querySelector('table')).toBeTruthy()

      // Drag resize commits width once on mouseup; moves after mouseup do nothing
      const handle = within(splitT2).getByRole('separator', { name: /Cloud Platform/ })
      const processSpy = vi.spyOn(app.vault, 'process')
      fireEvent.mouseDown(handle, { clientX: 150 })
      fireEvent.mouseMove(handle.ownerDocument, { clientX: 250 })
      expect(processSpy).not.toHaveBeenCalled()
      fireEvent.mouseUp(handle.ownerDocument, { clientX: 250 })
      await waitFor(() => expect(processSpy).toHaveBeenCalledTimes(1))
      fireEvent.mouseMove(handle.ownerDocument, { clientX: 350 })
      expect(processSpy).toHaveBeenCalledTimes(1)
    } finally {
      plugin.unload()
    }
  })

  it('applies each directory defaultView across live A -> B -> A switches while preserving same-directory active view', async () => {
    setStubLanguage('en')
    const app = createInMemoryApp()
    const io = createObsidianVaultIO(asObsidianVault(app.vault))
    const initA = await initializeDataDirectory(io, 'DirA', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const initB = await initializeDataDirectory(io, 'DirB', app.secretStorage, {
      language: 'en',
      kdfIterations: TEST_KDF_ITERATIONS
    })
    const schemaA: SchemaConfig = {
      ...initA.inspection.schema,
      templates: { t_a: { name: 'TplA', enabled: true, fields: [] } }
    }
    const viewsA: ViewsConfig = {
      version: 1,
      defaultView: 'v_a',
      views: [{ id: 'v_a', name: 'My Accounts', templates: ['t_a'], tables: {} }]
    }
    const schemaB: SchemaConfig = {
      ...initB.inspection.schema,
      templates: { t_b: { name: 'TplB', enabled: true, fields: [] } }
    }
    const viewsB: ViewsConfig = {
      version: 1,
      defaultView: 'v_b',
      views: [{ id: 'v_b', name: 'Cloud Services', templates: ['t_b'], tables: {} }]
    }
    await saveDirectorySchema(io, 'DirA', schemaA, initA.inspection.schemaRaw)
    await saveDirectoryViews(io, 'DirA', viewsA, initA.inspection.viewsRaw ?? undefined)
    await saveDirectorySchema(io, 'DirB', schemaB, initB.inspection.schemaRaw)
    await saveDirectoryViews(io, 'DirB', viewsB, initB.inspection.viewsRaw ?? undefined)

    app.initialData = {
      activeDirectory: 'DirA',
      knownVaultKeys: {
        DirA: initA.inspection.vaultKey.keyId,
        DirB: initB.inspection.vaultKey.keyId
      }
    }
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const { view } = await openWorkbench(app)
      expect(
        within(view.contentEl)
          .getByRole('tab', { name: 'My Accounts' })
          .getAttribute('aria-selected')
      ).toBe('true')

      // Simulate main.ts switching A -> loading -> B
      plugin.store.getState().setLoading('DirB')
      plugin.store.getState().setDirectoryLoaded({
        directoryPath: 'DirB',
        schema: schemaB,
        views: viewsB,
        settings: { version: 1, language: 'en', requireSystemAuth: false },
        settingsRaw: '{"version":1,"language":"en","requireSystemAuth":false}\n',
        vaultKeyMeta: { keyId: initB.inspection.vaultKey.keyId, mtime: 10 },
        recordsByPath: {},
        snapshotsByPath: {},
        hasEncryptedData: false,
        deviceAuthorized: true,
        viewVerified: false
      })
      await waitFor(() => {
        expect(
          within(view.contentEl)
            .getByRole('tab', { name: 'Cloud Services' })
            .getAttribute('aria-selected')
        ).toBe('true')
      })

      // Switch B -> loading -> A
      plugin.store.getState().setLoading('DirA')
      plugin.store.getState().setDirectoryLoaded({
        directoryPath: 'DirA',
        schema: schemaA,
        views: viewsA,
        settings: { version: 1, language: 'en', requireSystemAuth: false },
        settingsRaw: '{"version":1,"language":"en","requireSystemAuth":false}\n',
        vaultKeyMeta: { keyId: initA.inspection.vaultKey.keyId, mtime: 10 },
        recordsByPath: {},
        snapshotsByPath: {},
        hasEncryptedData: false,
        deviceAuthorized: true,
        viewVerified: false
      })
      await waitFor(() => {
        expect(
          within(view.contentEl)
            .getByRole('tab', { name: 'My Accounts' })
            .getAttribute('aria-selected')
        ).toBe('true')
      })
    } finally {
      plugin.unload()
    }
  })

  it('builds formView lazily, decouples sort from width/search, and virtualizes 4000-row table', async () => {
    const formViewSpy = vi.spyOn(recordsModule, 'buildRecordFormView')
    const { app } = await seedCloudApp()
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const { view } = await openWorkbench(app)
      const leaf2 = app.workspace.getLeaf('tab')
      await leaf2.setViewState({ type: 'cabinet-workbench', active: true })
      document.body.appendChild(leaf2.view!.contentEl)
      await waitFor(() => expect(leaf2.view!.contentEl.querySelector('main')).toBeTruthy())

      // Dual-pane initial mount builds formView at most once per pane (<= 2), NOT N*2
      expect(formViewSpy.mock.calls.length).toBeLessThanOrEqual(2)

      // width resize triggers 0 sort / filter-option recomputations; consecutive search triggers 0 sort
      const splitT2 = view.contentEl.querySelector<HTMLElement>('[data-table-key="split:t2"]')!
      const handle = within(splitT2).getByRole('separator', { name: /Cloud Platform/ })
      const otherHandle = await within(leaf2.view!.contentEl).findByRole('separator', {
        name: /Cloud Platform/
      })
      expect(handle.getAttribute('aria-valuenow')).toBe('160')
      expect(otherHandle.getAttribute('aria-valuenow')).toBe('160')
      const sortSpy = vi.spyOn(viewsModule, 'sortRecordsBySpecs')
      const filterOptSpy = vi.spyOn(viewsModule, 'collectColumnFilterOptions')
      fireEvent.keyDown(handle, { key: 'ArrowRight' })
      await waitFor(() => {
        expect(readViewsJson(app).views[0]?.tables.t2?.widths?.p7).toBe(176)
        expect(handle.getAttribute('aria-valuenow')).toBe('176')
        expect(otherHandle.getAttribute('aria-valuenow')).toBe('176')
      })
      expect(sortSpy).not.toHaveBeenCalled()
      expect(filterOptSpy).not.toHaveBeenCalled()

      const searchInput = within(view.contentEl).getByLabelText('Search records')
      fireEvent.change(searchInput, { target: { value: 'Aliyun' } })
      fireEvent.change(searchInput, { target: { value: 'Tencent Cloud' } })
      fireEvent.change(searchInput, { target: { value: '' } })
      expect(sortSpy).not.toHaveBeenCalled()
    } finally {
      plugin.unload()
    }

    // 4,000-row virtualization mounts only viewport + overscan rows and reaches row 3999
    const bigSchema: SchemaConfig = {
      format: SCHEMA_FORMAT,
      version: SCHEMA_VERSION,
      options: {},
      lists: {},
      fields: { f_title: { name: 'Title', kind: 'text', property: 'title' } },
      templates: { t_big: { name: 'Big', enabled: true, fields: [{ id: 'f_title' }] } }
    }
    const bigRows: IndexedTableRecord[] = Array.from({ length: 4000 }, (_, i) => {
      const id = String(i).padStart(32, '0')
      const shortId = `r-${String(i).padStart(4, '0')}`
      const record: ParsedRecord = {
        path: `Cabinet/records/${shortId}.md`,
        recordId: id,
        recordType: 'record',
        recordVersion: 1,
        templateId: 't_big',
        fields: { f_title: { fieldId: 'f_title', state: 'public', value: `Item ${i}` } },
        unknownProperties: {},
        localFields: [],
        issues: []
      }
      return { record, shortId, templateName: 'Big', summary: [`Item ${i}`] }
    })

    const { container, rerender } = render(
      <I18nextProvider i18n={createCabinetI18n('en')}>
        <div className="cb-root">
          <RecordsDataTable
            tableKey="big"
            title="Big Table"
            schema={bigSchema}
            templateIds={['t_big']}
            merged={false}
            showTemplateColumn={false}
            rows={bigRows}
            columnFilters={viewsModule.EMPTY_TABLE_FILTER_STATE}
            iconAssetsById={{}}
            selectedRecordPath={null}
            onSelectRecord={vi.fn<() => void>()}
            onCommitLayout={vi.fn<() => void>()}
          />
        </div>
      </I18nextProvider>
    )

    const tableEl = container.querySelector('table')!
    expect(tableEl.getAttribute('aria-rowcount')).toBe('4001')
    expect(within(container).getByRole('heading', { name: 'Big Table · 4000' })).toBeTruthy()
    const initialDataRows = tableEl.querySelectorAll('tbody tr:not([aria-hidden="true"])')
    expect(initialDataRows.length).toBeGreaterThan(0)
    expect(initialDataRows.length).toBeLessThan(80)

    fireEvent.click(within(tableEl).getByRole('button', { name: 'Title' }))
    const liveOutput = container.querySelector('output')!
    expect(liveOutput.textContent).toContain('4000')

    const scrollEl = tableEl.parentElement!
    scrollEl.scrollTop = 4000 * 52
    fireEvent.scroll(scrollEl)
    await waitFor(() => {
      expect(within(tableEl).getByText('r-3999')).toBeTruthy()
    })

    // Programmatic selection jumps to distant row 2000
    rerender(
      <I18nextProvider i18n={createCabinetI18n('en')}>
        <div className="cb-root">
          <RecordsDataTable
            tableKey="big"
            title="Big Table"
            schema={bigSchema}
            templateIds={['t_big']}
            merged={false}
            showTemplateColumn={false}
            rows={bigRows}
            columnFilters={viewsModule.EMPTY_TABLE_FILTER_STATE}
            iconAssetsById={{}}
            selectedRecordPath="Cabinet/records/r-2000.md"
            onSelectRecord={vi.fn<() => void>()}
            onCommitLayout={vi.fn<() => void>()}
          />
        </div>
      </I18nextProvider>
    )
    await waitFor(() => {
      expect(within(tableEl).getByText('r-2000')).toBeTruthy()
    })
  })

  it('preserves concurrently added view when column drag resize commits on mouseup', async () => {
    const { app, views } = await seedCloudApp()
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const { view } = await openWorkbench(app)

      await waitFor(() => {
        expect(view.contentEl.querySelector('[data-table-key="split:t2"]')).toBeTruthy()
      })
      const splitT2 = view.contentEl.querySelector<HTMLElement>('[data-table-key="split:t2"]')!
      const handle = within(splitT2).getByRole('separator', { name: /Cloud Platform/ })
      const processSpy = vi.spyOn(app.vault, 'process')

      fireEvent.mouseDown(handle, { clientX: 150 })
      fireEvent.mouseMove(handle.ownerDocument, { clientX: 250 })
      expect(processSpy).not.toHaveBeenCalled()

      // Externally append v_late to views.json while drag is in progress
      const lateViews: ViewsConfig = {
        ...views,
        views: [
          ...views.views,
          { id: 'v_late', name: 'Additional view', templates: ['t1'], tables: {} }
        ]
      }
      app.vault.setExternalFile('Cabinet/_config/views.json', JSON.stringify(lateViews, null, 2))
      await waitFor(() => {
        expect(plugin.store.getState().views?.views.map((v) => v.id)).toEqual(['v_cloud', 'v_late'])
      })

      fireEvent.mouseUp(handle.ownerDocument, { clientX: 250 })
      await waitFor(() => expect(processSpy).toHaveBeenCalledTimes(1))

      const persisted = readViewsJson(app)
      expect(persisted.views.map((v) => v.id)).toEqual(['v_cloud', 'v_late'])
      expect(persisted.views[0]?.tables.t2?.widths?.p7).toBe(260)
    } finally {
      plugin.unload()
    }
  })

  it('preserves concurrent sort/defaultView and rejects same-column width conflict and deleted-view drag commit', async () => {
    const { app, views } = await seedCloudApp()
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const actions = plugin.createWorkbenchActions()
      vi.spyOn(plugin, 'createWorkbenchActions').mockReturnValue(actions)
      const { view } = await openWorkbench(app)

      await waitFor(() => {
        expect(view.contentEl.querySelector('[data-table-key="split:t2"]')).toBeTruthy()
      })
      const splitT2 = view.contentEl.querySelector<HTMLElement>('[data-table-key="split:t2"]')!
      const handle = within(splitT2).getByRole('separator', { name: /Cloud Platform/ })

      // 1. Concurrent sort + order + defaultView change preserved when resizing p7
      fireEvent.mouseDown(handle, { clientX: 150 })
      fireEvent.mouseMove(handle.ownerDocument, { clientX: 230 })
      const concurrentViews: ViewsConfig = {
        ...views,
        defaultView: 'v_other',
        views: [
          {
            ...views.views[0]!,
            tables: {
              ...views.views[0]!.tables,
              t2: {
                columns: ['a2', 'p7', 'e4', 'n1', 's1'],
                widths: { p7: 160 },
                sort: [{ field: 'n1', direction: 'desc' }]
              }
            }
          },
          { id: 'v_other', name: 'Other', templates: ['t1'], tables: {} }
        ]
      }
      app.vault.setExternalFile(
        'Cabinet/_config/views.json',
        JSON.stringify(concurrentViews, null, 2)
      )
      await waitFor(() => expect(plugin.store.getState().views?.defaultView).toBe('v_other'))
      fireEvent.mouseUp(handle.ownerDocument, { clientX: 230 })
      await waitFor(() => expect(readViewsJson(app).views[0]?.tables.t2?.widths?.p7).toBe(240))
      const after1 = readViewsJson(app)
      expect(after1.defaultView).toBe('v_other')
      expect(after1.views[0]?.tables.t2?.sort).toEqual([{ field: 'n1', direction: 'desc' }])
      expect(after1.views[0]?.tables.t2?.columns).toEqual(['a2', 'p7', 'e4', 'n1', 's1'])

      // 2. Same-column concurrent width change -> conflict, no overwrite
      const handle2 = within(splitT2).getByRole('separator', { name: /Cloud Platform/ })
      fireEvent.mouseDown(handle2, { clientX: 150 })
      fireEvent.mouseMove(handle2.ownerDocument, { clientX: 260 })
      const sameColConflict: ViewsConfig = {
        ...after1,
        views: [
          {
            ...after1.views[0]!,
            tables: {
              ...after1.views[0]!.tables,
              t2: { ...after1.views[0]!.tables.t2!, widths: { p7: 300 } }
            }
          },
          after1.views[1]!
        ]
      }
      app.vault.setExternalFile(
        'Cabinet/_config/views.json',
        JSON.stringify(sameColConflict, null, 2)
      )
      await waitFor(() =>
        expect(plugin.store.getState().views?.views[0]?.tables.t2?.widths?.p7).toBe(300)
      )
      fireEvent.mouseUp(handle2.ownerDocument, { clientX: 260 })
      await waitFor(() =>
        expect(
          within(view.contentEl)
            .getAllByRole('status')
            .some((el) => el.textContent?.includes('Conflicting data detected'))
        ).toBe(true)
      )
      expect(readViewsJson(app).views[0]?.tables.t2?.widths?.p7).toBe(300)

      // 3. Deleting the view unmounts the table and cancels the drag.
      const commit = vi.spyOn(actions, 'updateViewTableLayout')
      const handle3 = within(splitT2).getByRole('separator', { name: /Cloud Platform/ })
      fireEvent.mouseDown(handle3, { clientX: 150 })
      fireEvent.mouseMove(handle3.ownerDocument, { clientX: 270 })
      const deletedView: ViewsConfig = {
        version: 1,
        defaultView: 'v_other',
        views: [after1.views[1]!]
      }
      app.vault.setExternalFile('Cabinet/_config/views.json', JSON.stringify(deletedView, null, 2))
      await waitFor(() =>
        expect(plugin.store.getState().views?.views.map((v) => v.id)).toEqual(['v_other'])
      )
      await waitFor(() => expect(handle3.isConnected).toBe(false))
      fireEvent.mouseUp(handle3.ownerDocument, { clientX: 270 })
      expect(commit).not.toHaveBeenCalled()
      expect(readViewsJson(app).views.map((v) => v.id)).toEqual(['v_other'])
    } finally {
      plugin.unload()
    }
  })

  it('Settings dropdown supports clear sort, width reset, double-click column width reset, edit template, and Esc/unmount cancels drag with 0 writes', async () => {
    const { app } = await seedCloudApp()
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const { view } = await openWorkbench(app)

      await waitFor(() => {
        expect(view.contentEl.querySelector('[data-table-key="split:t2"]')).toBeTruthy()
      })
      const splitT2 = view.contentEl.querySelector<HTMLElement>('[data-table-key="split:t2"]')!
      const platBtn = within(splitT2).getByRole('button', { name: /Cloud Platform/ })
      const portBtn = within(splitT2).getByRole('button', { name: /Port/ })

      // Add multi-sort via Click + Shift+Click, then clear via Settings dropdown
      fireEvent.click(platBtn)
      await waitFor(() =>
        expect(readViewsJson(app).views[0]?.tables.t2?.sort).toEqual([
          { field: 'p7', direction: 'asc' }
        ])
      )
      fireEvent.click(portBtn, { shiftKey: true })
      await waitFor(() =>
        expect(readViewsJson(app).views[0]?.tables.t2?.sort).toEqual([
          { field: 'p7', direction: 'asc' },
          { field: 'n1', direction: 'asc' }
        ])
      )

      fireEvent.click(within(splitT2).getByRole('button', { name: 'Table & template settings' }))
      const settingsPop = await findOpenPopover()
      fireEvent.click(within(settingsPop).getByRole('button', { name: 'Clear sort (2)' }))
      await waitFor(() => expect(readViewsJson(app).views[0]?.tables.t2?.sort ?? []).toEqual([]))

      // Double-click resize handle resets single column width
      const handle = within(splitT2).getByRole('separator', { name: /Cloud Platform/ })
      fireEvent.doubleClick(handle)
      await waitFor(() => expect(readViewsJson(app).views[0]?.tables.t2?.widths).toBeUndefined())

      // Edit template is directly accessible from multi-template card Settings dropdown
      fireEvent.click(within(splitT2).getByRole('button', { name: 'Table & template settings' }))
      const settingsPop2 = await findOpenPopover()
      fireEvent.click(
        within(settingsPop2).getByRole('button', { name: 'Edit "Access Key" template' })
      )
      const editTplDialog = await within(document.body).findByRole('dialog')
      expect(within(editTplDialog).getByDisplayValue('Access Key')).toBeTruthy()
      fireEvent.click(within(editTplDialog).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())

      // Esc during drag cancels with 0 writes
      const processSpy = vi.spyOn(app.vault, 'process')
      fireEvent.mouseDown(handle, { clientX: 150 })
      fireEvent.mouseMove(handle.ownerDocument, { clientX: 250 })
      fireEvent.keyDown(handle.ownerDocument, { key: 'Escape' })
      fireEvent.mouseUp(handle.ownerDocument, { clientX: 250 })
      expect(processSpy).not.toHaveBeenCalled()

      // Unmount while dragging cleans up listener with 0 writes
      const origDoc = handle.ownerDocument
      fireEvent.mouseDown(handle, { clientX: 150 })
      fireEvent.mouseMove(origDoc, { clientX: 280 })
      await view.onClose()
      fireEvent.mouseUp(origDoc, { clientX: 280 })
      expect(processSpy).not.toHaveBeenCalled()
    } finally {
      plugin.unload()
    }

    // Cross-document portal migration cancels active drag with 0 commits
    const { schema } = makeCloudFixtures()
    const onCommit = vi.fn<() => void>()
    const otherDoc = document.implementation.createHTMLDocument('popout')
    const { container, rerender } = render(
      <I18nextProvider i18n={createCabinetI18n('en')}>
        <div className="cb-root">
          <RecordsDataTable
            tableKey="mig"
            title="Migrate"
            schema={schema}
            templateIds={['t2']}
            merged={false}
            showTemplateColumn={false}
            rows={[]}
            columnFilters={viewsModule.EMPTY_TABLE_FILTER_STATE}
            iconAssetsById={{}}
            selectedRecordPath={null}
            portalContainer={document.body}
            onSelectRecord={vi.fn<() => void>()}
            onCommitLayout={onCommit}
          />
        </div>
      </I18nextProvider>
    )
    const migHandle = within(container).getByRole('separator', { name: /Cloud Platform/ })
    fireEvent.mouseDown(migHandle, { clientX: 150 })
    fireEvent.mouseMove(document, { clientX: 260 })
    rerender(
      <I18nextProvider i18n={createCabinetI18n('en')}>
        <div className="cb-root">
          <RecordsDataTable
            tableKey="mig"
            title="Migrate"
            schema={schema}
            templateIds={['t2']}
            merged={false}
            showTemplateColumn={false}
            rows={[]}
            columnFilters={viewsModule.EMPTY_TABLE_FILTER_STATE}
            iconAssetsById={{}}
            selectedRecordPath={null}
            portalContainer={otherDoc.body}
            onSelectRecord={vi.fn<() => void>()}
            onCommitLayout={onCommit}
          />
        </div>
      </I18nextProvider>
    )
    fireEvent.mouseUp(document, { clientX: 260 })
    expect(onCommit).not.toHaveBeenCalled()
  })
})

describe('Saving view layouts and revisions', () => {
  const viewsPath = 'Cabinet/_config/views.json'
  const other = {
    id: 'v_late',
    name: 'Additional view',
    templates: ['t1'],
    tables: { t1: { columns: ['u8'] } }
  }
  it.each([false, true])(
    'appends only to the original view, removed during creation = %s',
    async (removed) => {
      const { app, views } = await seedCloudApp()
      const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
      let release!: () => void
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      let entered = false
      try {
        plugin.onload()
        await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
        const { view } = await openWorkbench(app)
        app.vault.onProcess = async (p, run) => {
          if (p === 'Cabinet/_config/schema.json') {
            entered = true
            await gate
          }
          return run()
        }
        const allRecords = within(view.contentEl).getByRole('tab', { name: 'All records' })
        const cloudTab = within(view.contentEl).getByRole('tab', {
          name: 'Cloud Services',
          selected: true
        })
        fireEvent.pointerDown(cloudTab)
        fireEvent.click(cloudTab)
        fireEvent.click(
          await within(document.body).findByRole('menuitem', { name: 'New template in view' })
        )
        const dialog = within(await within(document.body).findByRole('dialog'))
        fireEvent.change(dialog.getByLabelText(/Template name/), { target: { value: 'TestNew' } })
        fireEvent.click(
          dialog.getByLabelText(/Add to "Cloud Services" view/, {
            selector: 'input[type="checkbox"]'
          })
        )
        fireEvent.click(allRecords)
        expect(allRecords.getAttribute('aria-selected')).toBe('true')
        fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
        await waitFor(() => expect(entered).toBe(true))
        const concurrent = { ...views, defaultView: 'v_late', views: [...views.views, other] }
        app.vault.setExternalFile(
          viewsPath,
          JSON.stringify(removed ? { ...concurrent, views: [other] } : concurrent)
        )
        await waitFor(() => expect(plugin.store.getState().views?.defaultView).toBe('v_late'))
        release()
        let failedViews: ViewsConfig['views'] | undefined
        if (removed) {
          const retry = await within(view.contentEl).findByRole('button', {
            name: 'Retry adding to view'
          })
          failedViews = readViewsJson(app).views
          app.vault.setExternalFile(viewsPath, JSON.stringify(concurrent))
          fireEvent.click(retry)
        }
        expect(failedViews).toEqual(removed ? [other] : undefined)
        await waitFor(() => expect(readViewsJson(app).views[0]?.templates).toHaveLength(3))
        expect(
          Object.values(plugin.store.getState().schema!.templates).filter(
            (t) => t.name === 'TestNew'
          )
        ).toHaveLength(1)
        const result = readViewsJson(app)
        expect(result.views[1]).toEqual(other)
        expect(result.defaultView).toBe('v_late')
        expect(new Set(result.views[0]?.templates).size).toBe(3)
      } finally {
        release()
        app.vault.onProcess = null
        plugin.unload()
      }
    }
  )

  it('preserves derived columns on first sort and reopen', async () => {
    const { app, views } = await seedCloudApp()
    const cloud = views.views[0]!
    app.vault.setExternalFile(
      viewsPath,
      JSON.stringify({ ...views, views: [{ ...cloud, tables: { t1: cloud.tables.t1 } }] })
    )
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const { leaf, view } = await openWorkbench(app)
      const split = '[data-table-key="split:t2"]'
      const table = view.contentEl.querySelector<HTMLElement>(split)!
      expect(table.querySelectorAll('th')).toHaveLength(6)
      fireEvent.click(within(table).getByRole('button', { name: /Cloud Platform/ }))
      await waitFor(() => expect(readViewsJson(app).views[0]?.tables.t2?.sort).toHaveLength(1))
      expect(readViewsJson(app).views[0]?.tables.t2?.columns).toEqual(cloud.tables.t2?.columns)
      await leaf.detach()
      const reopened = await openWorkbench(app)
      expect(reopened.view.contentEl.querySelectorAll(split + ' th')).toHaveLength(6)
    } finally {
      plugin.unload()
    }
  })

  it.each([false, true])(
    'saves against the move revision, external change = %s',
    async (external) => {
      const { app, views } = await seedCloudApp()
      app.vault.setExternalFile(
        viewsPath,
        JSON.stringify({ ...views, views: [...views.views, other] })
      )
      const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
      try {
        plugin.onload()
        await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
        const { view } = await openWorkbench(app)
        fireEvent.click(
          within(view.contentEl).getByRole('tab', { name: 'Cloud Services', selected: true })
        )
        fireEvent.click(
          await within(document.body).findByRole('menuitem', { name: 'Move tab right' })
        )
        await waitFor(() => {
          expect(readViewsJson(app).views[1]?.id).toBe('v_cloud')
          expect(plugin.store.getState().views?.views[1]?.id).toBe('v_cloud')
        })
        fireEvent.click(
          within(view.contentEl).getByRole('tab', { name: 'Cloud Services', selected: true })
        )
        fireEvent.click(await within(document.body).findByRole('menuitem', { name: 'Edit view' }))
        const dialog = within(await within(document.body).findByRole('dialog'))
        expect(dialog.queryByRole('button', { name: 'Move tab left' })).toBeNull()
        expect(dialog.queryByRole('button', { name: 'Move tab right' })).toBeNull()
        if (external) {
          app.vault.setExternalFile(
            viewsPath,
            JSON.stringify({ ...views, views: [other, { ...views.views[0]!, name: 'Other pane' }] })
          )
        }
        await waitFor(() =>
          expect(plugin.store.getState().views?.views[1]?.name).toBe(
            external ? 'Other pane' : 'Cloud Services'
          )
        )
        fireEvent.change(dialog.getByLabelText(/^Name/), {
          target: { value: 'EditedAfterMove' }
        })
        fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
        if (external) await dialog.findByRole('alert')
        await waitFor(() =>
          expect(Boolean(within(document.body).queryByRole('dialog'))).toBe(external)
        )
        expect(readViewsJson(app).views[1]?.name).toBe(external ? 'Other pane' : 'EditedAfterMove')
        const active = within(document.body).queryByRole('dialog')
        expect(Boolean(active && within(active).queryByDisplayValue('EditedAfterMove'))).toBe(
          external
        )
        await plugin.createWorkbenchActions().recheckDirectory?.()
        expect(plugin.store.getState().views?.views[1]?.name).toBe(
          external ? 'Other pane' : 'EditedAfterMove'
        )
      } finally {
        plugin.unload()
      }
    }
  )

  it('keeps the latest baseline through repeated moves and a confirmed deletion', async () => {
    const { app, views } = await seedCloudApp()
    app.vault.setExternalFile(
      viewsPath,
      JSON.stringify({ ...views, views: [...views.views, other] })
    )
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const { view } = await openWorkbench(app)
      const move = async (name: string, index: number) => {
        fireEvent.click(
          within(view.contentEl).getByRole('tab', { name: 'Cloud Services', selected: true })
        )
        fireEvent.click(await within(document.body).findByRole('menuitem', { name }))
        await waitFor(() => {
          expect(readViewsJson(app).views[index]?.id).toBe('v_cloud')
          expect(plugin.store.getState().views?.views[index]?.id).toBe('v_cloud')
        })
      }
      await move('Move tab right', 1)
      await move('Move tab left', 0)
      await move('Move tab right', 1)
      fireEvent.click(
        within(view.contentEl).getByRole('tab', { name: 'Cloud Services', selected: true })
      )
      fireEvent.click(await within(document.body).findByRole('menuitem', { name: 'Edit view' }))
      const dialog = within(await within(document.body).findByRole('dialog'))
      fireEvent.click(dialog.getByRole('button', { name: 'Delete' }))
      const confirm = within(await within(document.body).findByRole('alertdialog'))
      fireEvent.click(confirm.getByRole('button', { name: 'Delete' }))
      await waitFor(() => expect(readViewsJson(app).views).toEqual([other]))
    } finally {
      plugin.unload()
    }
  })

  it('preserves extensions only for the same sort field', async () => {
    const { app, io, views } = await seedCloudApp()
    const cloud = views.views[0]!
    const withSort = (sort: NonNullable<typeof cloud.merged>['sort']) => ({
      ...views,
      views: [{ ...cloud, tables: { ...cloud.tables, t2: { ...cloud.tables.t2!, sort } } }]
    })
    const original = [
      { field: 'p7', direction: 'asc' as const, foo: 'A' },
      { field: 'n1', direction: 'desc' as const, foo: 'B', nested: { x: 2 } }
    ]
    const raw = JSON.stringify(withSort(original))
    app.vault.setExternalFile(viewsPath, raw)
    const next = withSort([
      { field: 'n1', direction: 'desc' },
      { field: 'a2', direction: 'asc' }
    ])
    const saved = await saveDirectoryViews(io, 'Cabinet', next, raw)
    expect(saved).toBe(app.vault.getFileText(viewsPath))
    expect(JSON.parse(saved)).toEqual(withSort([original[1]!, { field: 'a2', direction: 'asc' }]))
    const reversed = await saveDirectoryViews(
      io,
      'Cabinet',
      withSort([
        { field: 'a2', direction: 'desc' },
        { field: 'n1', direction: 'asc' }
      ]),
      saved
    )
    expect(JSON.parse(reversed)).toEqual(
      withSort([
        { field: 'a2', direction: 'desc' },
        { ...original[1]!, direction: 'asc' }
      ])
    )
    const cleared = await saveDirectoryViews(io, 'Cabinet', withSort([]), reversed)
    const added = await saveDirectoryViews(io, 'Cabinet', next, cleared)
    expect(JSON.parse(added)).toEqual(next)
    const duplicate = withSort([original[0]!, original[0]!])
    await expect(saveDirectoryViews(io, 'Cabinet', duplicate, added)).rejects.toThrow(/duplicate/i)
    const ambiguous = JSON.stringify(duplicate)
    app.vault.setExternalFile(viewsPath, ambiguous)
    await expect(saveDirectoryViews(io, 'Cabinet', next, ambiguous)).rejects.toThrow(/duplicate/i)
    expect(app.vault.getFileText(viewsPath)).toBe(ambiguous)
  })

  it('places ID column last, shows removable filter chips, opens inspector drawer on narrow panes, and surfaces toast status', async () => {
    const { app } = await seedCloudApp()
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const { view } = await openWorkbench(app)

      const splitT2 = view.contentEl.querySelector<HTMLElement>('[data-table-key="split:t2"]')!
      const headerTexts = Array.from(splitT2.querySelectorAll('thead th')).map((th) =>
        (th.textContent ?? '').trim()
      )
      expect(headerTexts.at(-1)).toContain('ID')
      expect(headerTexts[0]).toContain('Cloud Platform')
      const firstRowBtn = splitT2.querySelector<HTMLButtonElement>(
        'tbody tr td:first-child button[data-slot="record-select-btn"]'
      )
      expect(firstRowBtn).toBeTruthy()

      // Top-level Filter popover produces segmented editable pill strip above cards
      const filterBtn = within(view.contentEl).getByRole('button', { name: /^Filter/ })
      fireEvent.click(filterBtn)
      const filterPop = await findOpenPopover()
      fireEvent.click(within(filterPop).getByRole('button', { name: 'Platform' }))
      fireEvent.click(within(filterPop).getByRole('button', { name: 'Aliyun' }))
      fireEvent.click(filterBtn)
      await waitFor(() =>
        expect(within(splitT2).getByRole('heading', { name: 'Access Key · 1 / 2' })).toBeTruthy()
      )
      expect(
        within(view.contentEl).getByRole('button', { name: 'Change condition for Platform' })
      ).toBeTruthy()
      expect(
        within(view.contentEl).getByRole('button', { name: 'Edit filter value for Platform' })
          .textContent
      ).toContain('Aliyun')
      const removeFilterBtn = within(view.contentEl).getByRole('button', {
        name: 'Remove Platform filter'
      })
      fireEvent.click(removeFilterBtn)
      await waitFor(() =>
        expect(within(splitT2).getByRole('heading', { name: 'Access Key · 2' })).toBeTruthy()
      )

      // Hover quick-copy button copies primary value without opening detail drawer
      const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText }
      })
      const quickCopyBtns = within(splitT2).getAllByRole('button', { name: 'Copy primary field' })
      fireEvent.click(quickCopyBtns[0]!)
      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
      expect(view.contentEl.querySelector('[data-slot="drawer-content"][data-open]')).toBeNull()

      // Detail drawer starts closed; row click opens slide-over inspector drawer & supports toast-backed copy
      expect(view.contentEl.querySelector('[data-slot="drawer-content"][data-open]')).toBeNull()
      const liveRowBtn = splitT2.querySelector<HTMLButtonElement>(
        'tbody tr td:first-child button[data-slot="record-select-btn"]'
      )!
      fireEvent.click(liveRowBtn)
      const inspectorDrawer = await waitFor(() => {
        const el = view.contentEl.querySelector<HTMLElement>(
          '[data-slot="drawer-content"][data-open]'
        )
        expect(el).toBeTruthy()
        return el!
      })
      expect(within(inspectorDrawer).getByRole('button', { name: 'Edit' })).toBeTruthy()
      fireEvent.click(within(inspectorDrawer).getAllByRole('button', { name: 'Copy' })[0]!)
      await waitFor(() => {
        const viewport = document.querySelector('[data-slot="toast-viewport"]')
        expect(viewport?.textContent).toContain('Copied')
      })
      expect(document.querySelector('[data-slot="toast-viewport"] [role="dialog"]')).toBeNull()

      fireEvent.click(within(inspectorDrawer).getByRole('button', { name: 'Close' }))
      await waitFor(() =>
        expect(view.contentEl.querySelector('[data-slot="drawer-content"][data-open]')).toBeNull()
      )
    } finally {
      plugin.unload()
    }
  })

  it('opens view actions only on re-clicking the active custom tab and does not open a context menu on right-click', async () => {
    const { app, views } = await seedCloudApp()
    app.vault.setExternalFile(
      viewsPath,
      JSON.stringify({ ...views, views: [...views.views, other] })
    )
    const plugin = new CabinetPlugin(asObsidianApp(app), TEST_MANIFEST)
    try {
      plugin.onload()
      await waitFor(() => expect(plugin.store.getState().status).toBe('ready'))
      const { view } = await openWorkbench(app)

      // Pointer click on an inactive custom tab switches to it without opening the view menu
      const otherTab = within(view.contentEl).getByRole('tab', {
        name: 'Additional view',
        selected: false
      })
      fireEvent.pointerDown(otherTab)
      fireEvent.focus(otherTab)
      fireEvent.click(otherTab)
      await waitFor(() =>
        expect(
          within(view.contentEl).getByRole('tab', { name: 'Additional view', selected: true })
        ).toBeTruthy()
      )
      expect(within(document.body).queryByRole('menuitem', { name: 'Edit view' })).toBeNull()

      // Clicking the already-active custom tab opens its menu (without Delete view) and clicking again closes it
      const activeOtherTab = within(view.contentEl).getByRole('tab', {
        name: 'Additional view',
        selected: true
      })
      fireEvent.pointerDown(activeOtherTab)
      fireEvent.click(activeOtherTab)
      await within(document.body).findByRole('menuitem', { name: 'Edit view' })
      expect(within(document.body).queryByRole('menuitem', { name: 'Delete view' })).toBeNull()

      fireEvent.pointerDown(activeOtherTab)
      fireEvent.click(activeOtherTab)
      await waitFor(() =>
        expect(within(document.body).queryByRole('menuitem', { name: 'Edit view' })).toBeNull()
      )

      // Opening again supports setting default view and direct tab reorder
      fireEvent.pointerDown(activeOtherTab)
      fireEvent.click(activeOtherTab)
      fireEvent.click(
        await within(document.body).findByRole('menuitem', { name: 'Set as default view' })
      )
      await waitFor(() => {
        expect(readViewsJson(app).defaultView).toBe('v_late')
        expect(activeOtherTab.hasAttribute('data-default-view')).toBe(true)
      })

      fireEvent.pointerDown(activeOtherTab)
      fireEvent.click(activeOtherTab)
      fireEvent.click(
        await within(document.body).findByRole('menuitem', { name: 'Remove as default view' })
      )
      await waitFor(() => {
        expect(readViewsJson(app).defaultView).toBe('all')
        expect(activeOtherTab.hasAttribute('data-default-view')).toBe(false)
        expect(
          within(view.contentEl)
            .getByRole('tab', { name: 'All records' })
            .hasAttribute('data-default-view')
        ).toBe(false)
      })

      fireEvent.pointerDown(activeOtherTab)
      fireEvent.click(activeOtherTab)
      fireEvent.click(await within(document.body).findByRole('menuitem', { name: 'Move tab left' }))
      await waitFor(() => expect(readViewsJson(app).views[0]?.id).toBe('v_late'))
      await waitFor(() =>
        expect(document.querySelector('[data-slot="menu-content"][data-open]')).toBeNull()
      )

      // Right-clicking a custom tab does not open a context menu
      const inactiveCloudTab = within(view.contentEl).getByRole('tab', {
        name: 'Cloud Services',
        selected: false
      })
      fireEvent.contextMenu(inactiveCloudTab)
      expect(document.querySelector('[data-slot="context-menu-content"]')).toBeNull()
      expect(document.querySelector('[data-slot="menu-content"][data-open]')).toBeNull()

      // Creating a custom view with zero templates is allowed and renders the empty-view state
      fireEvent.click(within(view.contentEl).getByRole('button', { name: 'New view' }))
      const emptyViewDialog = within(await within(document.body).findByRole('dialog'))
      fireEvent.change(emptyViewDialog.getByLabelText(/^Name/), {
        target: { value: 'Scratch view' }
      })
      fireEvent.click(emptyViewDialog.getByRole('button', { name: 'Save' }))
      await waitFor(() => {
        expect(
          readViewsJson(app).views.find((item) => item.name === 'Scratch view')?.templates
        ).toEqual([])
        expect(within(view.contentEl).getByText('No templates in this view')).toBeTruthy()
      })
    } finally {
      plugin.unload()
    }
  })
})
