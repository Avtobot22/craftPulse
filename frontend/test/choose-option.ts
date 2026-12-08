import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect } from 'vitest'

export async function openSelect(control: HTMLElement) {
  await waitFor(() => {
    expect(control).toBeEnabled()
  })
  fireEvent.click(control)
  return within(await screen.findByRole('listbox'))
}

export async function chooseOption(
  control: HTMLElement,
  name: string | RegExp,
) {
  const options = await openSelect(control)
  fireEvent.click(await options.findByRole('option', { name }))
  await waitFor(() => {
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  })
}
