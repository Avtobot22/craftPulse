import { fireEvent, screen, within } from '@testing-library/react'

export async function openRecords(label: string) {
  const summary = await screen.findByText(
    (text) => text.startsWith(label + ' ('),
    { selector: 'summary' },
  )
  const panel = summary.closest('details')
  if (!panel) throw new Error(label)
  if (!panel.open) fireEvent.click(summary)
  return within(panel)
}
