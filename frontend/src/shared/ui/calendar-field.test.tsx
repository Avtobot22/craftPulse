import { Provider } from '@gravity-ui/uikit'
import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { pasteCalendar } from '../../../test/paste-calendar'
import { CalendarField } from './calendar-field'

it('передаёт месяц, часы и точное время без смещения часового пояса', () => {
  render(
    <Provider lang="ru">
      <form aria-label="Период">
        <CalendarField label="Месяц" name="month" kind="month" />
        <CalendarField label="Время" name="time" kind="time" />
        <CalendarField
          label="Начало"
          name="start"
          kind="datetime"
          precision="millisecond"
        />
        <CalendarField label="Конец" name="end" kind="date" disabled />
      </form>
    </Provider>,
  )
  pasteCalendar(screen.getByLabelText('Месяц'), '03.2026')
  pasteCalendar(screen.getByLabelText('Время'), '09:45')
  pasteCalendar(screen.getByLabelText('Начало'), '15.03.2026 00:01:02.321')
  const form = screen.getByRole<HTMLFormElement>('form')
  expect(Object.fromEntries(new FormData(form))).toEqual({
    month: '2026-03',
    time: '09:45',
    start: '2026-03-15T00:01:02.321',
  })
})

it('не отправляет пустую обязательную дату и дату за пределами периода', () => {
  render(
    <Provider lang="ru">
      <form aria-label="Период">
        <CalendarField
          label="Дата"
          name="date"
          kind="date"
          min="2026-10-01"
          max="2026-10-31"
          required
        />
      </form>
    </Provider>,
  )
  const form = screen.getByRole<HTMLFormElement>('form')
  expect(form).toBeInvalid()
  pasteCalendar(screen.getByLabelText('Дата'), '01.11.2026')
  expect(form).toBeInvalid()
  pasteCalendar(screen.getByLabelText('Дата'), '31.10.2026')
  expect(form).toBeValid()
  expect(new FormData(form).get('date')).toBe('2026-10-31')
})
