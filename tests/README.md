# Cabinet testing guide

## Running tests

After installing dependencies, run these commands from the repository root. The bundle smoke tests build the release in a temporary directory and clean it up afterward. You can run them while `pnpm dev` is watching for changes.

```sh
pnpm check
pnpm test
```

To verify the release files in `dist/`, build them first.

```sh
pnpm build:release
pnpm verify:release
```

When debugging, filter tests by file or behavior. The following commands check record writes, protected fields in the workbench, and window focus after system authentication, respectively.

```sh
pnpm exec vitest run tests/markdown.test.ts
pnpm exec vitest run tests/workbench/protected-fields.test.tsx
pnpm exec vitest run tests/workbench -t 'originating window|regains focus'
```

## Where to add tests

Name each test after the condition that triggers the behavior and the observable result. When fixing a bug, add a regression test at the narrowest level that reproduces it.

| Area of change                                                      | Test files                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fields, templates, search, views, and form state                    | [Records](records.test.ts), [Presets](presets.test.ts), [Views](views.test.ts), [Record forms](record-form.test.ts)                                                                                                                                                 |
| File formats, lossless edits, external changes, and version checks  | [Markdown](markdown.test.ts), [Data directories](directory.test.ts)                                                                                                                                                                                                 |
| Device authorization, viewing verification, and one-time codes      | [Field protection](protection.test.ts), [System authentication](system-auth.test.ts), [TOTP](totp.test.ts)                                                                                                                                                          |
| User actions and interactions across panes                          | [Record editing](workbench/records.test.tsx), [Configuration](workbench/configuration.test.tsx), [Revealing and copying values](workbench/protected-fields.test.tsx), [Views](workbench/views.test.tsx), [Workbench status and settings](workbench/status.test.tsx) |
| Following the host language, switching languages, and formatting    | [Internationalization](i18n.test.ts)                                                                                                                                                                                                                                |
| Three-file release, style isolation, offline loading, and unloading | [Release bundle](smoke/bundle.test.ts)                                                                                                                                                                                                                              |

### Test data

- The [sample record](fixtures/examples/records/7f3a9c2d84b6.md) uses template `t2` from the [schema](fixtures/examples/_config/schema.json) and appears in the [Cloud Services view](fixtures/examples/_config/views.json). Its ciphertext is a placeholder. These three files support [parsing tests](fixtures/examples.ts). They lack the key and settings required to open a storage directory.
- For read and write tests, use the [Obsidian stub](fixtures/obsidian-stub.ts) to create an in-memory vault and a separate `SecretStorage` instance. Initialize the directory with `initializeDataDirectory`. Use only fictional records and credentials. Open panes with the [workbench helpers](workbench/fixtures.ts) and clear window state after each test.
- For concurrency tests, use [`createDeferred`](fixtures/plugin.ts) to pause a read or commit. Trigger an external edit, lock the session, or switch directories before resuming the operation. Check the file contents, the current view, and the result of the delayed operation. Avoid fixed delays that assume a particular execution order.

### Performance

`pnpm bench` uses 5,050 synthetic records. First verify that startup and confirmation of an existing directory both produce zero writes, editing one record rebuilds only its index entry, and incremental updates match a full scan. To compare performance, run the benchmark several times on the same machine and record the median and 95th percentile.

## Manual checks in Obsidian

For changes involving Obsidian integration, system authentication, or release compatibility, use a separate directory of synthetic data in a test vault. Record the plugin, Obsidian, and operating system versions. Mark each check as passed, failed, or untested. Keep credentials, passwords, TOTP seeds, and one-time codes out of logs and screenshots.

- [ ] **Offline installation and restart** — Install only the three release files. Open the workbench from both the command palette and the ribbon. Create a record, search for it, and open its source note. Restart Obsidian and verify that the directory selection and device authorization persist and the viewing session is locked. Unload the plugin and check that its commands, panes, and overlays are gone.
- [ ] **Saving edits and handling conflicts** — Edit only the memo. Verify that `9007199254740993`, text with leading zeros, unknown properties, ciphertext, and the note body retain their original values. While editing, change the same field externally. Saving should report a conflict and preserve the external change. Switch directories and check that previous drafts and dialogs disappear.
- [ ] **System authentication and window focus** — On macOS, test Touch ID, the login password, cancellation, and timeout separately. If the system prompt takes focus, a reveal or copy action may proceed only when the originating window regains focus and the action is still valid. If you switch records, close the pane, or lock the session, a late success callback must never reveal or copy the value. Automated tests simulate the native bridge and cannot verify system prompts or actual focus timing.
- [ ] **Multiple panes and the clipboard** — Panes in the same directory share a viewing session. Each pane controls which values it reveals. Verify that losing focus hides plaintext and regaining focus leaves it hidden. Locking the session or closing the last pane should require verification again. Revealing the recovery credential in Settings requires separate verification. Use a test clipboard to check that copying a TOTP value delivers only the current code and that cancellation leaves the clipboard unchanged.
- [ ] **Device migration and format compatibility** — Open a complete copy of the directory on an unauthorized device and verify that it requires the separately stored recovery credential. Test both temporary authentication failure and a device that explicitly reports no support for system authentication. On an unsupported device, restoring authorization should let you keep or disable viewing verification. In the copy, simulate unsupported newer versions of the configuration, record, and ciphertext formats one at a time. Verify that Cabinet stops writing and identifies the affected files.
- [ ] **Desktop compatibility** — Test the minimum Obsidian version specified in the [manifest](../manifest.json), devices without fingerprint readers, Windows, and Linux. Start with two panes in one window and move a pane to a pop-out window and back. Check the native icon picker, light and dark themes, narrow panes, third-party themes, keyboard navigation, and screen reader support. Scroll through the middle and end of long tables and check variable row heights, selection, and column widths.

Restore the original directory and settings when finished. Remove only the synthetic data and corresponding device authorization created during this run.
