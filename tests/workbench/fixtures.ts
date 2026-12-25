import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, vi } from 'vitest'

import { resetStubLanguage } from '../fixtures/obsidian-stub'
import type { InMemoryApp } from '../fixtures/obsidian-stub'

export function cleanupWorkbench() {
  cleanup()
  resetStubLanguage()
  vi.restoreAllMocks()
  vi.useRealTimers()
  document.body.replaceChildren()
}

export async function openWorkbench(app: InMemoryApp) {
  const leaf = app.workspace.getLeaf('tab')
  await leaf.setViewState({ type: 'cabinet-workbench', active: true })
  const view = leaf.view
  if (!view) throw new Error('Expected workbench view')
  document.body.appendChild(view.contentEl)
  await waitFor(() => {
    expect(view.contentEl.querySelector('main')).toBeTruthy()
  })
  return { leaf, view }
}

export async function openRecordDetail(container: HTMLElement = document.body, index = 0) {
  const btn = await waitFor(() => {
    const buttons = container.querySelectorAll<HTMLButtonElement>(
      'tbody tr button[data-slot="record-select-btn"]'
    )
    const target = buttons[index]
    if (!target) throw new Error(`Expected record row button at index ${index}`)
    return target
  })
  fireEvent.click(btn)
  await waitFor(() => {
    expect(container.querySelector('[data-slot="drawer-content"][data-open]')).toBeTruthy()
  })
}

export function findDetailRow(label: string): HTMLElement {
  const term = screen.getAllByText(label).find((node) => node.closest('dt'))
  const row = term?.closest('div')
  if (!row) throw new Error('Missing detail row for ' + label)
  return row
}
