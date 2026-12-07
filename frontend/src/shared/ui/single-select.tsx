import { Select } from '@gravity-ui/uikit'
import { useState } from 'react'
import type { AriaAttributes } from 'react'
import './single-select.css'

interface Choice {
  value: string | number
  content: string | number
  disabled?: boolean
}

interface SingleSelectProps extends AriaAttributes {
  options: Choice[]
  value?: string | number | undefined
  defaultValue?: string | number | undefined
  onValueChange?: (value: string) => void
  id?: string | undefined
  name?: string
  className?: string
  disabled?: boolean
  required?: boolean
  size?: 'm' | 'xl'
  width?: 'max' | 'auto'
}

export function SingleSelect({
  options,
  value,
  defaultValue,
  onValueChange,
  className,
  disabled,
  required,
  size = 'xl',
  width = 'max',
  'aria-invalid': invalid,
  ...props
}: SingleSelectProps) {
  const [draft, setDraft] = useState(defaultValue)
  const [showRequired, setShowRequired] = useState(false)
  const current = value ?? draft
  const selected =
    options.find((option) => String(option.value) === String(current)) ??
    options.find((option) => !option.disabled)
  const key = selected ? String(selected.value) : ''
  const missing = Boolean(required && !disabled && !key)

  return (
    <>
      <Select
        {...props}
        className={
          className ? 'cp-single-select ' + className : 'cp-single-select'
        }
        popupClassName="cp-select-popup"
        disabled={disabled ?? false}
        title={selected ? String(selected.content) : ''}
        size={size}
        width={width}
        options={options.map((option) => ({
          ...option,
          value: String(option.value),
        }))}
        value={selected ? [key] : []}
        onUpdate={([next = '']) => {
          setDraft(next)
          setShowRequired(false)
          onValueChange?.(next)
        }}
        aria-required={required}
        {...(invalid === true || invalid === 'true' || (missing && showRequired)
          ? { validationState: 'invalid' }
          : {})}
        errorMessage={
          missing && showRequired ? 'Выберите значение.' : undefined
        }
      />
      {required && (
        <input
          aria-hidden="true"
          className="cp-single-select__validity"
          tabIndex={-1}
          required
          disabled={disabled}
          value={key}
          onChange={() => {}}
          onInvalid={(event) => {
            event.preventDefault()
            setShowRequired(true)
          }}
        />
      )}
    </>
  )
}
