import { fireEvent, waitFor, within } from '@testing-library/react'
import { expect } from 'vitest'

export async function chooseOption(trigger: HTMLElement, value: string) {
  expect(trigger.getAttribute('role')).toBe('combobox')
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  const list = await waitFor(() => {
    const el = trigger.ownerDocument.getElementById(trigger.getAttribute('aria-controls') ?? '')
    if (!el) throw new Error('Expected open select')
    return el
  })
  const item = within(list)
    .getAllByRole('option')
    .find((el) => el.dataset.value === value)
  if (!item) throw new Error('Missing option ' + value)
  fireEvent.keyDown(item, { key: 'Enter' })
  await waitFor(() => expect(trigger.getAttribute('aria-expanded')).not.toBe('true'))
}
