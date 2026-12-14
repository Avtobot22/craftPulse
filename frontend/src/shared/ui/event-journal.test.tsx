import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { expect, it } from 'vitest'
import { VisualMode } from '../lib/visual-mode'
import { EventJournal, JournalPlot } from './event-journal'
const observations = Array.from({ length: 21 }, (_, i) => ({
  id: String(i),
  title: 'Запись ' + String(i + 1),
  state: i === 0 ? 'Ошибка' : 'Завершено',
  at: new Date(Date.UTC(2026, 1, i + 1)).toISOString(),
}))

it('показывает новые записи справа, позволяет перейти за пределы окна с клавиатуры', () => {
  render(<JournalPlot label="Журнал" entries={[...observations].reverse()} />)
  const strip = within(
    screen.getByRole('group', { name: /По порядку событий/ }),
  )
  expect(strip.getAllByRole('button')).toHaveLength(20)
  expect(screen.getByText('Запись 21')).toBeVisible()
  fireEvent.keyDown(strip.getByRole('button', { pressed: true }), {
    key: 'Home',
  })
  expect(screen.getByText('Запись 1')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Следующая запись' }))
  expect(screen.getByText('Запись 2')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Ошибка 1' }))
  expect(screen.getByText('Запись 1')).toBeVisible()
  expect(screen.queryByRole('group', { name: /По порядку событий/ })).toBeNull()
})

it('не создаёт временную шкалу для записей без даты, сохраняет все строки после фильтрации', () => {
  const entries = observations
    .slice(0, 3)
    .map((e, i) => ({ ...e, at: i === 0 ? null : e.at }))
  render(
    <MemoryRouter>
      <VisualMode value={true}>
        <EventJournal id="test" label="Результаты" entries={entries}>
          <ol>
            {entries.map((e) => (
              <li key={e.id}>{e.id}</li>
            ))}
          </ol>
        </EventJournal>
      </VisualMode>
    </MemoryRouter>,
  )
  expect(screen.queryByRole('group', { name: /По порядку событий/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Завершено 2' }))
  expect(screen.queryByRole('group', { name: /По порядку событий/ })).toBeNull()
  const summary = screen.getByText('Таблица событий (3)')
  expect(summary.closest('details')).not.toHaveAttribute('open')
  fireEvent.click(summary)
  expect(screen.getAllByRole('listitem')).toHaveLength(3)
})
