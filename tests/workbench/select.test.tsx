// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, expect, it } from 'vitest'

import { ChoiceSelect } from '@/components/ui/select'
import { createCabinetI18n } from '@/i18n'

afterEach(cleanup)

function Choices() {
  const [value, setValue] = useState(['Legacy'])
  return (
    <ChoiceSelect
      aria-label="Environments"
      multiple
      sensitive
      items={['Prod', 'Stage', 'Legacy'].map((label) => ({ value: label, label }))}
      value={value}
      onValueChange={setValue}
    />
  )
}

it('keeps historical choices and selection order while toggling multiple values by keyboard', async () => {
  render(
    <I18nextProvider i18n={createCabinetI18n('en')}>
      <Choices />
    </I18nextProvider>
  )
  const trigger = screen.getByRole('combobox', { name: 'Environments' })
  fireEvent.keyDown(trigger, { key: 'ArrowDown' })
  const stage = await screen.findByRole('option', { name: 'Stage' })
  fireEvent.keyDown(stage, { key: 'Enter' })
  fireEvent.keyDown(screen.getByRole('option', { name: 'Prod' }), { key: 'Enter' })
  expect(trigger.textContent).toBe('Legacy, Stage, Prod')
  fireEvent.keyDown(stage, { key: 'Enter' })
  expect(trigger.textContent).toBe('Legacy, Prod')
  fireEvent.keyDown(stage, { key: 'Escape' })
  await waitFor(() => expect(trigger.getAttribute('aria-expanded')).not.toBe('true'))
})
