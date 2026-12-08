import { Button } from '@gravity-ui/uikit'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import type { SubmitEvent } from 'react'
import { ApiError, projectSprints, readRetroExperiment } from '@/shared/api'
import type {
  ApiClient,
  RetroExperimentInput,
  RetroPeriodInput,
  SprintRow,
} from '@/shared/api'
import { SingleSelect, LoadingState } from '@/shared/ui'

export interface RetroEvidenceSelection {
  id: string
  title: string
}

interface Period {
  mode: 'dates' | 'sprint'
  from: string
  to: string
  sprint: string
}
const emptyPeriod: Period = { mode: 'dates', from: '', to: '', sprint: '' }

function periodValue(value: Period): RetroPeriodInput {
  if (value.mode === 'sprint') return { sprint_id: value.sprint }
  return {
    from: new Date(value.from + 'Z').toISOString(),
    to: new Date(value.to + 'Z').toISOString(),
  }
}

export function RetroCreate({
  api,
  project,
  evidence,
  onCancel,
  onSaved,
}: {
  api: ApiClient
  project: string
  evidence: RetroEvidenceSelection
  onCancel: () => void
  onSaved: () => void
}) {
  const updateKey = useRef<{ body: string; key: string } | undefined>(undefined)
  const [change, setChange] = useState('')
  const [hypothesis, setHypothesis] = useState('')
  const [baseline, setBaseline] = useState(emptyPeriod)
  const [followUp, setFollowUp] = useState(emptyPeriod)
  const sprints = useQuery(
    projectSprints(
      api,
      project,
      {},
      baseline.mode === 'sprint' || followUp.mode === 'sprint',
    ),
  )
  const available = sprints.isError
    ? []
    : (sprints.data?.data ?? []).filter(({ start, end }) => start && end)
  const create = useMutation({
    mutationFn: (body: RetroExperimentInput) => {
      const current = JSON.stringify(body)
      if (updateKey.current?.body !== current) {
        updateKey.current = { body: current, key: crypto.randomUUID() }
      }
      return api.createRetroExperiment(
        project,
        body,
        readRetroExperiment,
        updateKey.current.key,
      )
    },
    onSuccess: onSaved,
  })

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    create.mutate({
      evidence_mr_id: evidence.id,
      change,
      hypothesis,
      baseline: periodValue(baseline),
      follow_up: periodValue(followUp),
    })
  }

  return (
    <form className="cp-retro__form cp-surface" onSubmit={submit}>
      <h3>Новый эксперимент</h3>
      <p>Основание — {evidence.title}</p>
      <label>
        Что меняем в процессе ревью
        <textarea
          required
          maxLength={400}
          value={change}
          onChange={(event) => {
            setChange(event.target.value)
          }}
        />
      </label>
      <label>
        Какой результат ожидаем
        <textarea
          required
          maxLength={1000}
          value={hypothesis}
          onChange={(event) => {
            setHypothesis(event.target.value)
          }}
        />
      </label>
      <div className="cp-retro__periods">
        <PeriodFields
          label="Базовый период"
          value={baseline}
          onChange={setBaseline}
          sprints={available}
        />
        <PeriodFields
          label="Период проверки"
          value={followUp}
          onChange={setFollowUp}
          sprints={available}
        />
      </div>
      {(baseline.mode === 'sprint' || followUp.mode === 'sprint') &&
        (sprints.isPending ? (
          <LoadingState />
        ) : sprints.isError ? (
          <p role="alert">
            Спринты не загрузились. Повторите выбор или задайте даты.
          </p>
        ) : available.length === 0 ? (
          <p role="status">
            В проекте нет доступных спринтов с плановыми датами.
          </p>
        ) : null)}
      <p>
        Граница окончания не входит в период. Спринт использует плановые даты.
      </p>
      {create.isError && <p role="alert">{createFailure(create.error)}</p>}
      <div className="cp-retro__actions">
        <Button type="submit" view="action" loading={create.isPending}>
          {create.isPending ? 'Сохраняем эксперимент…' : 'Создать эксперимент'}
        </Button>
        <Button type="button" onClick={onCancel} disabled={create.isPending}>
          Отмена
        </Button>
      </div>
    </form>
  )
}

function createFailure(error: unknown) {
  if (!(error instanceof ApiError)) return 'Не удалось сохранить эксперимент.'
  const status = error.problem?.status
  if (status === 403 || status === 404) {
    return 'Доступ к эксперименту, MR или выбранному спринту изменился.'
  }
  if (status === 409) {
    return 'MR больше не в очереди ожидания. Обновите очередь и выберите основание.'
  }
  if (status === 422) {
    return 'Базовый период должен завершиться, а период проверки — начаться после него. Заполните гипотезу и изменение.'
  }
  return 'Не удалось сохранить эксперимент. Можно повторить отправку.'
}

function PeriodFields({
  label,
  value,
  onChange,
  sprints,
}: {
  label: string
  value: Period
  onChange: (value: Period) => void
  sprints: SprintRow[]
}) {
  return (
    <fieldset className="cp-retro__period">
      <legend>{label}</legend>
      <label>
        Как задать период
        <SingleSelect
          value={value.mode}
          onValueChange={(selectedValue) => {
            onChange({
              ...value,
              mode: selectedValue === 'sprint' ? 'sprint' : 'dates',
            })
          }}
          options={[
            { value: 'dates', content: 'Даты и время' },
            { value: 'sprint', content: 'Спринт' },
          ]}
        />
      </label>
      {value.mode === 'sprint' ? (
        <label>
          Спринт
          <SingleSelect
            required
            value={value.sprint}
            onValueChange={(selectedValue) => {
              onChange({ ...value, sprint: selectedValue })
            }}
            options={[
              { value: '', content: 'Выберите спринт' },
              ...sprints.map((sprint) => ({
                value: sprint.id,
                content: `${sprint.name} · ${sprint.start?.slice(0, 10) ?? ''} – ${sprint.end?.slice(0, 10) ?? ''}`,
              })),
            ]}
          />
        </label>
      ) : (
        <>
          <label>
            Начало (UTC)
            <input
              required
              type="datetime-local"
              value={value.from}
              onChange={(event) => {
                onChange({ ...value, from: event.target.value })
              }}
            />
          </label>
          <label>
            Окончание (UTC)
            <input
              required
              type="datetime-local"
              value={value.to}
              onChange={(event) => {
                onChange({ ...value, to: event.target.value })
              }}
            />
          </label>
        </>
      )}
    </fieldset>
  )
}
