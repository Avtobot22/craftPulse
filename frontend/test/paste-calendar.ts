import { fireEvent } from '@testing-library/react'

// Gravity edits the date in segments and reads a complete date from the clipboard.
export function pasteCalendar(input: HTMLElement, text: string) {
  fireEvent.paste(input, { clipboardData: { getData: () => text } })
}
