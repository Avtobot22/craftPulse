import { DatePicker, RangeDatePicker } from '@gravity-ui/date-components'
import { dateTime } from '@gravity-ui/date-utils'
import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import './calendar-field.css'

const formats = {
  date: ['DD.MM.YYYY', 'YYYY-MM-DD'],
  datetime: ['DD.MM.YYYY HH:mm', 'YYYY-MM-DDTHH:mm'],
  month: ['MM.YYYY', 'YYYY-MM'],
  time: ['HH:mm', 'HH:mm'],
} as const

type Kind = keyof typeof formats
interface CalendarFieldProps {
  kind: Kind
  precision?: 'millisecond'
  label?: ReactNode
  id?: string
  name?: string
  value?: string
  defaultValue?: string
  onUpdate?: (value: string) => void
  min?: string
  max?: string
  required?: boolean
  disabled?: boolean
  className?: string
  'aria-invalid'?: boolean
  'aria-describedby'?: string | undefined
}

// The form owns the time zone. Use UTC as a neutral carrier for the displayed
// calendar fields so the browser cannot apply its own offset a second time.
function calendarValue(kind: Kind, value?: string) {
  if (!value) return null
  const input = {
    date: value + 'T00:00Z',
    month: value + '-01T00:00Z',
    time: '2000-01-01T' + value + 'Z',
    datetime: value + 'Z',
  }[kind]
  const parsed = dateTime({ input, timeZone: 'UTC', lang: 'ru' })
  return parsed.isValid() ? parsed : null
}

export function CalendarField({
  kind,
  precision,
  label,
  id,
  name,
  value,
  defaultValue = '',
  onUpdate,
  min,
  max,
  required,
  disabled = false,
  className,
  'aria-invalid': invalid,
  'aria-describedby': description,
}: CalendarFieldProps) {
  const generatedId = useId()
  const inputId = id ?? generatedId
  const [draft, setDraft] = useState(defaultValue)
  const [missing, setMissing] = useState(false)
  const current = value ?? draft
  const [display, output] =
    precision === 'millisecond'
      ? (['DD.MM.YYYY HH:mm:ss.SSS', 'YYYY-MM-DDTHH:mm:ss.SSS'] as const)
      : formats[kind]
  const minValue = calendarValue(kind, min)
  const maxValue = calendarValue(kind, max)
  const selected = calendarValue(kind, current)
  const tooEarly = Boolean(selected && minValue && selected.isBefore(minValue))
  const tooLate = Boolean(selected && maxValue && selected.isAfter(maxValue))
  const outOfRange = tooEarly || tooLate
  const invalidValue = outOfRange || Boolean(required && !selected)
  return (
    <div
      className={
        className ? 'cp-calendar-field ' + className : 'cp-calendar-field'
      }
    >
      {label && <label htmlFor={inputId}>{label}</label>}
      <DatePicker
        id={inputId}
        size="xl"
        popupClassName="cp-calendar-popup"
        format={display}
        timeZone="UTC"
        disabled={disabled}
        hasClear={!required}
        value={selected}
        {...(minValue && { minValue })}
        {...(maxValue && { maxValue })}
        {...(description && { 'aria-describedby': description })}
        {...((Boolean(invalid) || outOfRange || (missing && invalidValue)) && {
          validationState: 'invalid',
        })}
        onUpdate={(date) => {
          const next = date?.timeZone('UTC').format(output) ?? ''
          setDraft(next)
          setMissing(false)
          onUpdate?.(next)
        }}
      />
      {name && (
        <input type="hidden" name={name} value={current} disabled={disabled} />
      )}
      {!disabled && invalidValue && (
        <input
          className="cp-calendar-field__validity"
          aria-hidden="true"
          tabIndex={-1}
          required
          defaultValue=""
          onInvalid={(event) => {
            event.preventDefault()
            setMissing(true)
          }}
        />
      )}
    </div>
  )
}

function calendarRange(from: string, to: string) {
  const start = calendarValue('datetime', from)
  const end = calendarValue('datetime', to)
  return start && end ? { start, end } : null
}

export function CalendarRangeField({
  label,
  from,
  to,
  onUpdate,
  errorId,
}: {
  label: string
  from: string
  to: string
  onUpdate?: (from: string, to: string) => void
  errorId?: string | undefined
}) {
  const id = useId()
  const [draft, setDraft] = useState(() => calendarRange(from, to))
  const range = onUpdate ? calendarRange(from, to) : draft
  // Keep the exact bounds from a link until edited. Gravity rounds the end
  // to the last millisecond of the visible minute, but our API excludes it.
  const [display] = formats.datetime
  const exact = 'YYYY-MM-DDTHH:mm:ss.SSS'
  return (
    <div className="cp-calendar-field cp-calendar-field_range">
      <label htmlFor={id}>{label}</label>
      <RangeDatePicker
        id={id}
        size="xl"
        popupClassName="cp-calendar-popup"
        format={display}
        timeZone="UTC"
        value={range}
        {...(errorId && {
          'aria-describedby': errorId,
          validationState: 'invalid',
        })}
        onUpdate={(next) => {
          const edited = next
            ? {
                start: next.start.timeZone('UTC').startOf('minute'),
                end: next.end.timeZone('UTC').startOf('minute'),
              }
            : null
          if (onUpdate)
            onUpdate(
              edited?.start.format(exact) ?? '',
              edited?.end.format(exact) ?? '',
            )
          else setDraft(edited)
        }}
      />
      <input
        type="hidden"
        name="from"
        value={range?.start.format(exact) ?? ''}
      />
      <input type="hidden" name="to" value={range?.end.format(exact) ?? ''} />
    </div>
  )
}
