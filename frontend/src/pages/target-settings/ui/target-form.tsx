import { Button } from '@gravity-ui/uikit'
import type { SubmitEventHandler, RefObject } from 'react'
import { durationInputs } from '../model/target-settings'
import type {
  FormIssue,
  HistoricalBasis,
  TargetInput,
} from '../model/target-settings'
import { SingleSelect } from '@/shared/ui'

interface TargetFormProps {
  formRef: RefObject<HTMLFormElement | null>
  issues: FormIssue[]
  input: TargetInput | null
  historical: HistoricalBasis | null
  disabled: boolean
  onSubmit: SubmitEventHandler<HTMLFormElement>
  edit: (change: Partial<TargetInput>) => void
  refreshBaseline: () => void
}

export function TargetForm({
  formRef,
  issues,
  input,
  historical,
  disabled,
  onSubmit,
  edit,
  refreshBaseline,
}: TargetFormProps) {
  const durationError = issues.find(({ field }) => field === 'target-days')
  const basisError = issues.find(({ field }) => field === 'target-basis')
  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate>
      {issues.length > 0 && (
        <div role="alert" className="cp-targets__errors" tabIndex={-1}>
          <strong>Проверьте срок</strong>
          <ul>
            {issues.map(({ field, message }) => (
              <li key={message}>
                {field ? <a href={`#${field}`}>{message}</a> : message}
              </li>
            ))}
          </ul>
        </div>
      )}
      <fieldset>
        <legend>Новая версия</legend>
        <div className="cp-targets__fields">
          <label>
            Сутки
            <input
              id="target-days"
              inputMode="numeric"
              value={input?.days ?? ''}
              onChange={(event) => {
                edit({ days: event.target.value })
              }}
              aria-invalid={Boolean(durationError)}
              aria-describedby={
                durationError ? 'target-duration-error' : 'target-duration-help'
              }
            />
          </label>
          <label>
            Часы
            <input
              id="target-hours"
              inputMode="decimal"
              value={input?.hours ?? ''}
              onChange={(event) => {
                edit({ hours: event.target.value })
              }}
              aria-invalid={Boolean(durationError)}
              aria-describedby={
                durationError ? 'target-duration-error' : 'target-duration-help'
              }
            />
          </label>
        </div>
        <p id="target-duration-help">
          1 сутки = 24 часа. Дробные часы округляются до целой секунды.
        </p>
        {durationError && (
          <p id="target-duration-error" className="cp-targets__errors">
            {durationError.message}
          </p>
        )}
        <label htmlFor="target-basis">Основание</label>
        <SingleSelect
          id="target-basis"
          value={input?.historical ? 'historical_p85' : 'manual'}
          aria-invalid={Boolean(basisError)}
          aria-describedby={
            basisError ? 'target-basis-error' : 'target-basis-help'
          }
          onValueChange={(value) => {
            if (value === 'manual') edit({ historical: null })
            else if (historical)
              edit({ ...durationInputs(historical.seconds), historical })
          }}
          options={[
            { value: 'manual', content: 'Вручную' },
            {
              value: 'historical_p85',
              content: 'Исторический p85',
              disabled: !historical,
            },
          ]}
        />
        <p id="target-basis-help">
          {input?.historical?.lowSample || historical?.lowSample
            ? 'Малая выборка. Проверьте выбранный срок перед сохранением.'
            : !historical
              ? 'Для этой группы исторический p85 недоступен.'
              : 'При выборе p85 срок заполняется по ориентиру.'}
        </p>
        {basisError && (
          <div id="target-basis-error" className="cp-targets__errors">
            <p>{basisError.message}</p>
            <Button
              size="xl"
              onClick={() => {
                edit({ historical: null })
                refreshBaseline()
              }}
            >
              Обновить ориентир
            </Button>
          </div>
        )}
        <Button size="xl" view="normal" type="submit" disabled={disabled}>
          Сохранить срок
        </Button>
      </fieldset>
    </form>
  )
}
