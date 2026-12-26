// @vitest-environment happy-dom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ConfigManager } from '@/ConfigManager'
import { createCabinetI18n } from '@/i18n'
import zhCNLocale from '@/locales/zh-CN.json'
import { CabinetSettingsPanel } from '@/settings'
import type { CabinetSettingsController } from '@/settings'
import { createCabinetStore } from '@/store'
import type { SystemAuthProvider } from '@/system-auth'
import { Workbench } from '@/Workbench'
import type { WorkbenchActions } from '@/Workbench'

import { cleanupWorkbench, findDetailRow, openRecordDetail } from './fixtures'

afterEach(cleanupWorkbench)

function makeSupportedSystemAuth(): SystemAuthProvider {
  return {
    getCapability: vi.fn<SystemAuthProvider['getCapability']>(() =>
      Promise.resolve({
        supported: true,
        platform: 'darwin',
        reason: 'available',
        biometryType: 'touch-id'
      })
    ),
    authenticate: vi.fn<SystemAuthProvider['authenticate']>(() => Promise.resolve({ ok: true }))
  }
}

describe('Workbench status and settings', () => {
  it('shows the unconfigured directory guidance without diagnostic chrome or toggles', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const i18n = createCabinetI18n('en')
      const store = createCabinetStore()
      store.getState().setOpenPaneCount(1)
      const onLockSession = vi.fn<() => void>()
      const onOpenSettings = vi.fn<() => void>()

      const { container, unmount } = render(
        <I18nextProvider i18n={i18n}>
          <div className="cb-root">
            <Workbench
              store={store}
              onLockSession={onLockSession}
              onOpenSettings={onOpenSettings}
            />
          </div>
        </I18nextProvider>
      )

      expect(screen.getByRole('heading', { name: /Cabinet/i })).toBeTruthy()
      expect(screen.getByText('Storage directory status')).toBeTruthy()
      expect(screen.getByText('New directory')).toBeTruthy()
      expect(screen.getByText('Existing directory')).toBeTruthy()
      expect(
        screen.getByText(/Enter the path to the Cabinet folder containing _config and records/)
      ).toBeTruthy()

      expect(screen.queryByText(/open pane/i)).toBeNull()
      expect(screen.queryByText(/Main window/)).toBeNull()
      expect(screen.queryByText(/Test system authentication/)).toBeNull()
      expect(screen.queryByRole('button', { name: 'Directory and verification' })).toBeNull()

      expect(screen.queryByRole('switch')).toBeNull()
      expect(screen.queryByRole('checkbox')).toBeNull()
      expect(container.querySelector('input[type="checkbox"]')).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: 'More' }))
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Settings' }))
      expect(onOpenSettings).toHaveBeenCalledTimes(1)

      await act(async () => {
        await i18n.changeLanguage('zh-CN')
      })
      const card = zhCNLocale.workbench.directoryCard
      expect(screen.getByText(card.title)).toBeTruthy()
      expect(screen.getByText(card.newDirectory)).toBeTruthy()
      expect(screen.getByText(card.existingDirectory)).toBeTruthy()

      unmount()
      expect(consoleErrorSpy).not.toHaveBeenCalled()
    } finally {
      consoleErrorSpy.mockRestore()
    }
  })

  it('keeps the ready header silent when authorized & locked, and surfaces lock/recovery actions only when needed', () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const store = createCabinetStore()
      store.getState().setOpenPaneCount(2)
      store.getState().setDirectoryLoaded({
        directoryPath: 'Cabinet',
        schema: {
          format: 'template-records',
          version: 1,
          options: {},
          lists: {},
          fields: {},
          templates: {}
        },
        views: { version: 1, defaultView: 'all', views: [] },
        settings: { version: 1, language: 'en', requireSystemAuth: true },
        settingsRaw: '{"version":1,"language":"en","requireSystemAuth":true}\n',
        vaultKeyMeta: { keyId: '0123456789abcdef0123456789abcdef', mtime: 100 },
        recordsByPath: {},
        snapshotsByPath: {},
        hasEncryptedData: false,
        deviceAuthorized: true,
        viewVerified: false
      })

      const onLockSession = vi.fn<() => void>()
      const onOpenSettings = vi.fn<() => void>()

      const { container, unmount } = render(
        <I18nextProvider i18n={createCabinetI18n('en')}>
          <div className="cb-root">
            <Workbench
              store={store}
              onLockSession={onLockSession}
              onOpenSettings={onOpenSettings}
            />
          </div>
        </I18nextProvider>
      )

      // Normal authorized & locked state stays silent without diagnostic badges
      expect(screen.getByRole('heading', { name: 'Cabinet' })).toBeTruthy()
      expect(screen.queryByText('Authorized')).toBeNull()
      expect(screen.queryByText(/Pop-out window/)).toBeNull()
      expect(screen.queryByText(/Main window/)).toBeNull()
      expect(screen.queryByText(/open pane/i)).toBeNull()
      expect(screen.queryByText(/0 records/)).toBeNull()
      expect(screen.queryByRole('button', { name: 'Directory and verification' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Test system authentication' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Lock viewing session' })).toBeNull()

      // Still zero switches/checkboxes in Workbench
      expect(screen.queryByRole('switch')).toBeNull()
      expect(screen.queryByRole('checkbox')).toBeNull()
      expect(container.querySelector('input[type="checkbox"]')).toBeNull()

      // Active verified session surfaces the lock button
      act(() => {
        store.getState().setProtectionFlags({ viewVerified: true })
      })
      fireEvent.click(screen.getByRole('button', { name: 'Lock viewing session' }))
      expect(onLockSession).toHaveBeenCalledTimes(1)

      // Unauthorized device surfaces clickable recovery trigger to Settings
      act(() => {
        store.getState().setProtectionFlags({ deviceAuthorized: false, viewVerified: false })
      })
      fireEvent.click(screen.getByRole('button', { name: 'Device not authorized' }))
      expect(onOpenSettings).toHaveBeenCalledTimes(1)

      unmount()
      expect(consoleErrorSpy).not.toHaveBeenCalled()
    } finally {
      consoleErrorSpy.mockRestore()
    }
  })

  it('renders clean English header actions across normal, verified, and unauthorized states', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const store = createCabinetStore()
      store.getState().setDirectoryLoaded({
        directoryPath: 'Cabinet',
        schema: {
          format: 'template-records',
          version: 1,
          options: {},
          lists: {},
          fields: {},
          templates: {}
        },
        views: { version: 1, defaultView: 'all', views: [] },
        settings: { version: 1, language: 'en', requireSystemAuth: true },
        settingsRaw: '{"version":1,"language":"en","requireSystemAuth":true}\n',
        vaultKeyMeta: { keyId: '0123456789abcdef0123456789abcdef', mtime: 100 },
        recordsByPath: {},
        snapshotsByPath: {},
        hasEncryptedData: false,
        deviceAuthorized: true,
        viewVerified: false
      })

      const onLockSession = vi.fn<() => void>()
      const onOpenSettings = vi.fn<() => void>()
      const { unmount } = render(
        <I18nextProvider i18n={createCabinetI18n('en')}>
          <div className="cb-root">
            <Workbench
              store={store}
              onLockSession={onLockSession}
              onOpenSettings={onOpenSettings}
            />
          </div>
        </I18nextProvider>
      )

      expect(screen.getByRole('heading', { name: 'Cabinet' })).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'More' }))
      expect(await screen.findByRole('menuitem', { name: 'Settings' })).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'More' }))
      expect(screen.queryByText('Authorized')).toBeNull()
      expect(screen.queryByText('Main window')).toBeNull()
      expect(screen.queryByText(/open pane/i)).toBeNull()
      expect(screen.queryByRole('button', { name: 'Directory and verification' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Test system authentication' })).toBeNull()

      act(() => {
        store.getState().setProtectionFlags({ viewVerified: true })
      })
      fireEvent.click(screen.getByRole('button', { name: 'Lock viewing session' }))
      expect(onLockSession).toHaveBeenCalledTimes(1)

      act(() => {
        store.getState().setProtectionFlags({ deviceAuthorized: false, viewVerified: false })
      })
      fireEvent.click(screen.getByRole('button', { name: 'Device not authorized' }))
      expect(onOpenSettings).toHaveBeenCalledTimes(1)

      unmount()
      expect(consoleErrorSpy).not.toHaveBeenCalled()
    } finally {
      consoleErrorSpy.mockRestore()
    }
  })

  it('invalidates revealed plaintext on ciphertext change, recordId swap, deletion, and requireSystemAuth tightening, but preserves on language change', async () => {
    const store = createCabinetStore()
    const schema = {
      format: 'template-records' as const,
      version: 1 as const,
      options: {},
      lists: {},
      fields: {
        f_title: { name: 'Title', kind: 'text' as const, property: 'title' },
        f_pw: { name: 'Password', kind: 'password' as const, property: 'pw' }
      },
      templates: {
        t_login: {
          name: 'Login',
          enabled: true,
          fields: [{ id: 'f_title' }, { id: 'f_pw' }]
        }
      }
    }
    const path = 'Cabinet/records/r1.md'
    const makeRecord = (recordId: string, cipher: string) => ({
      path,
      recordId,
      recordType: 'record' as const,
      recordVersion: 1 as const,
      templateId: 't_login',
      fields: {
        f_title: { fieldId: 'f_title', state: 'public' as const, value: 'Demo' },
        f_pw: { fieldId: 'f_pw', state: 'encrypted' as const, encrypted: cipher }
      },
      unknownProperties: {},
      localFields: [],
      issues: []
    })
    const makeSnap = (recordId: string, cipher: string, raw: string) => ({
      path,
      mtime: 1,
      rawContent: raw,
      recordId,
      recordType: 'record',
      recordVersion: 1,
      templateId: 't_login',
      encryptedValues: { f_pw: cipher },
      localEncryptedValues: {}
    })
    const cipher1 = 'cb1:0123456789abcdef0123456789abcdef:AAAA:BBBB'
    const cipher2 = 'cb1:0123456789abcdef0123456789abcdef:CCCC:DDDD'

    let currentSecret = 'SECRET-ONE'
    const decryptField = vi.fn<WorkbenchActions['decryptField']>(() =>
      Promise.resolve({ ok: true as const, data: currentSecret })
    )
    const actions: WorkbenchActions = {
      saveSchema: () => Promise.resolve({ ok: true }),
      createRecord: () => Promise.resolve({ ok: false, reason: 'persist-failed' }),
      updateRecord: () => Promise.resolve({ ok: false, reason: 'persist-failed' }),
      encryptPendingField: () => Promise.resolve({ ok: false, reason: 'persist-failed' }),
      deleteRecord: () => Promise.resolve({ ok: false, reason: 'persist-failed' }),
      decryptField,
      openRecordNote: () => Promise.resolve()
    }
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })

    store.getState().setDirectoryLoaded({
      directoryPath: 'Cabinet',
      schema,
      views: { version: 1, defaultView: 'all', views: [] },
      settings: { version: 1, language: 'en', requireSystemAuth: false },
      settingsRaw: '{"version":1,"language":"en","requireSystemAuth":false}\n',
      vaultKeyMeta: { keyId: '0123456789abcdef0123456789abcdef', mtime: 100 },
      recordsByPath: { [path]: makeRecord('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', cipher1) },
      snapshotsByPath: { [path]: makeSnap('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', cipher1, 'r1') },
      hasEncryptedData: true,
      deviceAuthorized: true,
      viewVerified: false
    })

    render(
      <I18nextProvider i18n={createCabinetI18n('en')}>
        <div className="cb-root">
          <Workbench
            store={store}
            actions={actions}
            onLockSession={vi.fn<() => void>()}
            onOpenSettings={vi.fn<() => void>()}
          />
        </div>
      </I18nextProvider>
    )

    // Open detail drawer and reveal initial secret
    await openRecordDetail()
    fireEvent.click(screen.getByRole('button', { name: 'Show Password' }))
    await waitFor(() => expect(screen.getByText('SECRET-ONE')).toBeTruthy())
    expect(decryptField).toHaveBeenCalledTimes(1)

    // Language switch does NOT clear revealed value
    act(() => {
      store
        .getState()
        .setSettings(
          { version: 1, language: 'zh-CN', requireSystemAuth: false },
          '{"version":1,"language":"zh-CN","requireSystemAuth":false}\n'
        )
    })
    expect(screen.getByText('SECRET-ONE')).toBeTruthy()

    // Ciphertext change invalidates cache immediately and forces re-decrypt on copy
    currentSecret = 'SECRET-TWO'
    act(() => {
      store
        .getState()
        .updateRecord(
          makeRecord('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', cipher2),
          makeSnap('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', cipher2, 'r2')
        )
    })
    await waitFor(() => expect(screen.queryByText('SECRET-ONE')).toBeNull())
    const pwRow = findDetailRow('Password')
    fireEvent.click(pwRow.querySelector('button[aria-label="Copy"]')!)
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith('SECRET-TWO'))
    expect(decryptField).toHaveBeenCalledTimes(2)

    // Reveal again, then swap recordId at same path -> invalidated immediately
    fireEvent.click(screen.getByRole('button', { name: 'Show Password' }))
    await waitFor(() => expect(screen.getByText('SECRET-TWO')).toBeTruthy())
    currentSecret = 'SECRET-THREE'
    act(() => {
      store
        .getState()
        .updateRecord(
          makeRecord('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', cipher2),
          makeSnap('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', cipher2, 'r3')
        )
    })
    await waitFor(() => expect(screen.queryByText('SECRET-TWO')).toBeNull())

    // Reveal again, then delete record -> invalidated immediately
    fireEvent.click(screen.getByRole('button', { name: 'Show Password' }))
    await waitFor(() => expect(screen.getByText('SECRET-THREE')).toBeTruthy())
    act(() => {
      store.getState().removeRecord(path)
    })
    await waitFor(() => expect(screen.queryByText('SECRET-THREE')).toBeNull())

    // Restore record, reveal again, then tighten requireSystemAuth: false -> true via ready->loading->ready
    act(() => {
      store
        .getState()
        .updateRecord(
          makeRecord('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', cipher2),
          makeSnap('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', cipher2, 'r3')
        )
    })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Show Password' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Show Password' }))
    await waitFor(() => expect(screen.getByText('SECRET-THREE')).toBeTruthy())
    act(() => {
      store.getState().setLoading('Cabinet')
      store.getState().setDirectoryLoaded({
        directoryPath: 'Cabinet',
        schema,
        views: { version: 1, defaultView: 'all', views: [] },
        settings: { version: 1, language: 'en', requireSystemAuth: true },
        settingsRaw: '{"version":1,"language":"en","requireSystemAuth":true}\n',
        vaultKeyMeta: { keyId: '0123456789abcdef0123456789abcdef', mtime: 100 },
        recordsByPath: { [path]: makeRecord('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', cipher2) },
        snapshotsByPath: { [path]: makeSnap('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', cipher2, 'r3') },
        hasEncryptedData: true,
        deviceAuthorized: true,
        viewVerified: false
      })
    })
    await waitFor(() => expect(screen.queryByText('SECRET-THREE')).toBeNull())
  })

  it('standalone settings panel hides recovery credential on blur/visibilitychange and ignores late reveal/copy results', async () => {
    const store = createCabinetStore()
    store.getState().setDirectoryLoaded({
      directoryPath: 'Cabinet',
      schema: {
        format: 'template-records',
        version: 1,
        options: {},
        lists: {},
        fields: {},
        templates: {}
      },
      views: { version: 1, defaultView: 'all', views: [] },
      settings: { version: 1, language: 'en', requireSystemAuth: true },
      settingsRaw: '{"version":1,"language":"en","requireSystemAuth":true}\n',
      vaultKeyMeta: { keyId: '0123456789abcdef0123456789abcdef', mtime: 100 },
      recordsByPath: {},
      snapshotsByPath: {},
      hasEncryptedData: false,
      deviceAuthorized: true,
      viewVerified: false
    })

    let resolveReveal:
      | ((res: { readonly ok: true; readonly credential: string }) => void)
      | undefined
    const revealRecoveryCredential = vi.fn<CabinetSettingsController['revealRecoveryCredential']>(
      () =>
        new Promise((resolve) => {
          resolveReveal = resolve
        })
    )
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })

    const controller: CabinetSettingsController = {
      store,
      systemAuth: makeSupportedSystemAuth(),
      i18n: createCabinetI18n('en'),
      confirmDirectory: () => Promise.resolve({ kind: 'invalid-path' }),
      initializeDirectory: () => Promise.resolve({ ok: false, reason: 'invalid-path' }),
      updateDirectoryLanguage: () => Promise.resolve({ ok: true, language: 'en' }),
      refreshHostLanguage: () => {},
      recoverDirectory: () => Promise.resolve({ ok: false, reason: 'invalid-credential' }),
      dismissRecoveryPrompt: () => {},
      toggleRequireSystemAuth: () => Promise.resolve({ ok: false, reason: 'cancelled' }),
      disableRequireSystemAuthAfterRecovery: () =>
        Promise.resolve({ ok: false, reason: 'not-eligible' }),
      keepRequireSystemAuthAfterRecovery: () => {},
      reverifyCredentialForUnsupportedOsDisable: () =>
        Promise.resolve({ ok: false, reason: 'invalid-credential' }),
      notifyWindowBlur: () => store.getState().notifyWindowBlur(),
      revealRecoveryCredential
    }

    render(
      <I18nextProvider i18n={controller.i18n}>
        <div className="cb-root">
          <CabinetSettingsPanel controller={controller} />
        </div>
      </I18nextProvider>
    )

    // Start deferred Copy while user switches away (window blur) before auth completes
    fireEvent.click(screen.getByRole('button', { name: 'Copy credential' }))
    expect(revealRecoveryCredential).toHaveBeenCalledTimes(1)
    act(() => {
      window.dispatchEvent(new Event('blur'))
    })
    await act(async () => {
      resolveReveal?.({ ok: true, credential: 'CAB1-FAKE-FAKE-FAKE' })
      await Promise.resolve()
    })
    expect(writeText).not.toHaveBeenCalled()
    expect(screen.queryByText('CAB1-FAKE-FAKE-FAKE')).toBeNull()

    // Reveal credential, then verify visibilitychange hides it immediately
    revealRecoveryCredential.mockImplementationOnce(() =>
      Promise.resolve({ ok: true as const, credential: 'CAB1-FAKE-VIS-HIDE' })
    )
    fireEvent.click(screen.getByRole('button', { name: 'Reveal credential' }))
    await waitFor(() => expect(screen.getByText('CAB1-FAKE-VIS-HIDE')).toBeTruthy())
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    try {
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await waitFor(() => expect(screen.queryByText('CAB1-FAKE-VIS-HIDE')).toBeNull())
    } finally {
      Object.defineProperty(document, 'hidden', { configurable: true, value: false })
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    }
  })

  it('displays keyMismatch, syncError, viewsCorrupt, unreadable banners, disables ConfigManager delete on unreadable records, and surfaces device-auth-failed', async () => {
    const store = createCabinetStore()
    const schema = {
      format: 'template-records' as const,
      version: 1 as const,
      options: {},
      lists: {},
      fields: { f_unused: { name: 'Unused Field', kind: 'text' as const, property: 'unused' } },
      templates: { t_empty: { name: 'Empty Tpl', enabled: true, fields: [] } }
    }
    store.getState().setDirectoryLoaded({
      directoryPath: 'Cabinet',
      schema,
      views: { version: 1, defaultView: 'all', views: [] },
      viewsRaw: null,
      viewsCorruptDetail: 'Unexpected token in views.json',
      keyMismatchPaths: ['Cabinet/records/mismatched.md'],
      unreadableRecordPaths: ['Cabinet/records/unreadable.md'],
      settings: { version: 1, language: 'en', requireSystemAuth: false },
      settingsRaw: '{"version":1,"language":"en","requireSystemAuth":false}\n',
      vaultKeyMeta: { keyId: '0123456789abcdef0123456789abcdef', mtime: 100 },
      recordsByPath: {},
      snapshotsByPath: {},
      hasEncryptedData: false,
      deviceAuthorized: true,
      viewVerified: false
    })
    store.getState().setSyncError('Disk read failed')

    const recheckDirectory = vi.fn<() => Promise<void>>(() => Promise.resolve())
    const openConfigFile = vi.fn<(relPath: string) => Promise<void>>(() => Promise.resolve())
    const actions: WorkbenchActions = {
      saveSchema: () => Promise.resolve({ ok: true }),
      createRecord: () => Promise.resolve({ ok: false, reason: 'persist-failed' }),
      updateRecord: () => Promise.resolve({ ok: false, reason: 'persist-failed' }),
      encryptPendingField: () => Promise.resolve({ ok: false, reason: 'persist-failed' }),
      deleteRecord: () => Promise.resolve({ ok: false, reason: 'persist-failed' }),
      decryptField: () => Promise.resolve({ ok: false, reason: 'persist-failed' }),
      openRecordNote: () => Promise.resolve(),
      recheckDirectory,
      openConfigFile
    }

    const i18n = createCabinetI18n('en')
    const { unmount } = render(
      <I18nextProvider i18n={i18n}>
        <div className="cb-root">
          <Workbench
            store={store}
            actions={actions}
            onLockSession={vi.fn<() => void>()}
            onOpenSettings={vi.fn<() => void>()}
          />
        </div>
      </I18nextProvider>
    )

    expect(screen.getByText('Vault key mismatch detected')).toBeTruthy()
    expect(screen.getByText(/mismatched\.md/)).toBeTruthy()
    expect(screen.getByText('views.json is corrupt — read-safe mode active')).toBeTruthy()
    expect(screen.getByText('Some record files could not be read')).toBeTruthy()
    expect(screen.getByText('External sync failed')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Open _config/views.json' }))
    expect(openConfigFile).toHaveBeenCalledWith('_config/views.json')
    fireEvent.click(screen.getAllByRole('button', { name: 'Re-check directory' })[0]!)
    expect(recheckDirectory).toHaveBeenCalledTimes(1)
    act(() => {
      store.getState().setDirectoryError({
        directoryPath: 'Cabinet',
        error: { code: 'unsupported-version', detail: '_config/views.json — version 2 ≠ 1' }
      })
    })
    expect(screen.getByRole('alert').textContent).toContain('Unsupported Cabinet data format')
    expect(screen.getByRole('alert').textContent).toContain('_config/views.json')
    expect(screen.queryByText(/views.json is corrupt/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Re-check directory' }))
    expect(recheckDirectory).toHaveBeenCalledTimes(2)
    unmount()

    // ConfigManager disables permanent delete on unreadable records
    const { unmount: unmountCfg } = render(
      <I18nextProvider i18n={i18n}>
        <div className="cb-root">
          <ConfigManager
            open={true}
            onOpenChange={vi.fn<(open: boolean) => void>()}
            schema={schema}
            recordsByPath={{}}
            unreadableRecordPaths={['Cabinet/records/unreadable.md']}
            iconAssetsById={{}}
            onSaveSchema={() => Promise.resolve({ ok: true })}
            onDeleteSharedField={() => Promise.resolve({ ok: true })}
            onDeleteTemplate={() => Promise.resolve({ ok: true })}
            onApplyStarterPresets={() => Promise.resolve({ ok: true })}
            onImportIconAsset={() => Promise.resolve({ ok: false, reason: 'invalid-icon' })}
            onOpenTemplateBuilder={vi.fn<() => void>()}
            onViewTemplateRecords={vi.fn<() => void>()}
          />
        </div>
      </I18nextProvider>
    )
    const deleteTplBtn = screen.getByRole<HTMLButtonElement>('button', { name: 'Delete' })
    expect(deleteTplBtn.disabled).toBe(true)
    expect(screen.getByText(/Cannot confirm references.*unreadable\.md/)).toBeTruthy()
    unmountCfg()

    // Settings panel surfaces device-auth-failed without claiming authorization succeeded
    const settingsStore = createCabinetStore()
    const controller: CabinetSettingsController = {
      store: settingsStore,
      systemAuth: makeSupportedSystemAuth(),
      i18n,
      confirmDirectory: () => Promise.resolve({ kind: 'empty', rootDir: 'NewCab' }),
      initializeDirectory: () =>
        Promise.resolve({ ok: false, reason: 'device-auth-failed', detail: 'keychain denied' }),
      updateDirectoryLanguage: () => Promise.resolve({ ok: true, language: 'en' }),
      refreshHostLanguage: () => {},
      recoverDirectory: () => Promise.resolve({ ok: false, reason: 'invalid-credential' }),
      dismissRecoveryPrompt: () => {},
      toggleRequireSystemAuth: () => Promise.resolve({ ok: false, reason: 'cancelled' }),
      disableRequireSystemAuthAfterRecovery: () =>
        Promise.resolve({ ok: false, reason: 'not-eligible' }),
      keepRequireSystemAuthAfterRecovery: () => {},
      reverifyCredentialForUnsupportedOsDisable: () =>
        Promise.resolve({ ok: false, reason: 'invalid-credential' }),
      notifyWindowBlur: () => {},
      revealRecoveryCredential: () => Promise.resolve({ ok: false, reason: 'cancelled' })
    }
    render(
      <I18nextProvider i18n={i18n}>
        <div className="cb-root">
          <CabinetSettingsPanel controller={controller} />
        </div>
      </I18nextProvider>
    )
    fireEvent.change(screen.getByLabelText('Vault-relative directory path'), {
      target: { value: 'NewCab' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Use this directory' }))
    const initBtn = await screen.findByRole('button', { name: 'Initialize new Cabinet directory' })
    fireEvent.click(initBtn)
    expect(
      await screen.findByText(/Authorization is NOT active on this device.*keychain denied/i)
    ).toBeTruthy()
  })

  it('allows re-entry recovery credential verification on explicitly unsupported OS (and blocks on macOS temporary unavailable)', async () => {
    const i18n = createCabinetI18n('en')
    const store = createCabinetStore()
    store.getState().setDirectoryLoaded({
      directoryPath: 'Cabinet',
      schema: {
        format: 'template-records',
        version: 1,
        options: {},
        lists: {},
        fields: {},
        templates: {}
      },
      views: { version: 1, defaultView: 'all', views: [] },
      settings: { version: 1, language: 'en', requireSystemAuth: true },
      settingsRaw: '{"version":1,"language":"en","requireSystemAuth":true}\n',
      vaultKeyMeta: { keyId: '0123456789abcdef0123456789abcdef', mtime: 100 },
      recordsByPath: {},
      snapshotsByPath: {},
      hasEncryptedData: false,
      deviceAuthorized: true,
      viewVerified: false,
      unsupportedOsRecoveryEligible: false
    })

    const reverify = vi.fn<CabinetSettingsController['reverifyCredentialForUnsupportedOsDisable']>(
      (cred) => {
        if (cred === 'CAB1-VALID') {
          store.getState().setProtectionFlags({ unsupportedOsRecoveryEligible: true })
          return Promise.resolve({ ok: true, unsupportedOsRecoveryEligible: true })
        }
        return Promise.resolve({ ok: false, reason: 'invalid-credential' })
      }
    )

    const unsupportedAuth: SystemAuthProvider = {
      getCapability: () =>
        Promise.resolve({
          supported: false,
          platform: 'linux',
          reason: 'unsupported-platform'
        }),
      authenticate: () => Promise.resolve({ ok: false, reason: 'unsupported' })
    }

    const controller: CabinetSettingsController = {
      store,
      systemAuth: unsupportedAuth,
      i18n,
      confirmDirectory: () => Promise.resolve({ kind: 'invalid-path' }),
      initializeDirectory: () => Promise.resolve({ ok: false, reason: 'invalid-path' }),
      updateDirectoryLanguage: () => Promise.resolve({ ok: true, language: 'en' }),
      refreshHostLanguage: () => {},
      recoverDirectory: () => Promise.resolve({ ok: false, reason: 'invalid-credential' }),
      dismissRecoveryPrompt: () => {},
      toggleRequireSystemAuth: () => Promise.resolve({ ok: false, reason: 'cancelled' }),
      disableRequireSystemAuthAfterRecovery: () =>
        Promise.resolve({ ok: false, reason: 'not-eligible' }),
      keepRequireSystemAuthAfterRecovery: () => {},
      reverifyCredentialForUnsupportedOsDisable: reverify,
      notifyWindowBlur: () => {},
      revealRecoveryCredential: () => Promise.resolve({ ok: false, reason: 'cancelled' })
    }

    const { unmount } = render(
      <I18nextProvider i18n={i18n}>
        <div className="cb-root">
          <CabinetSettingsPanel controller={controller} />
        </div>
      </I18nextProvider>
    )

    // Re-entry input appears for explicitly unsupported OS
    const input = await screen.findByLabelText<HTMLInputElement>(
      'Enter recovery credential to authorize this device'
    )
    fireEvent.change(input, { target: { value: 'CAB1-WRONG' } })
    fireEvent.click(screen.getByRole('button', { name: 'Verify credential' }))
    await waitFor(() => {
      expect(reverify).toHaveBeenCalledWith('CAB1-WRONG')
      expect(screen.getByText(/Invalid recovery credential/i)).toBeTruthy()
    })
    expect(input.value).toBe('')
    expect(screen.queryByRole('button', { name: /Disable viewing verification/i })).toBeNull()

    // Valid credential unlocks Keep / Disable choice
    fireEvent.change(input, { target: { value: 'CAB1-VALID' } })
    fireEvent.click(screen.getByRole('button', { name: 'Verify credential' }))
    expect(
      await screen.findByRole('button', { name: /Disable viewing verification/i })
    ).toBeTruthy()
    unmount()

    // macOS temporary 'unavailable' MUST NOT show re-entry or disable button
    store.getState().setProtectionFlags({ unsupportedOsRecoveryEligible: true })
    const tempUnavailableAuth: SystemAuthProvider = {
      getCapability: () =>
        Promise.resolve({ supported: false, platform: 'darwin', reason: 'unavailable' }),
      authenticate: () => Promise.resolve({ ok: false, reason: 'unavailable' })
    }
    render(
      <I18nextProvider i18n={i18n}>
        <div className="cb-root">
          <CabinetSettingsPanel controller={{ ...controller, systemAuth: tempUnavailableAuth }} />
        </div>
      </I18nextProvider>
    )
    await waitFor(() => {
      expect(screen.getByText(/System authentication is not available/i)).toBeTruthy()
    })
    expect(screen.queryByRole('button', { name: 'Verify credential' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Disable viewing verification/i })).toBeNull()
  })
})
