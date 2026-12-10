import { PageHeading } from '@/shared/ui'
import { ChartLine, ChevronDown, ChevronUp } from '@gravity-ui/icons'
import {
  Button,
  Icon,
  Label,
  SegmentedRadioGroup,
  Select,
  TextInput,
} from '@gravity-ui/uikit'
import { useId, useState } from 'react'
import { FormField } from '@/shared/ui'
import type { ReactNode, SubmitEvent } from 'react'
import type { TeamReportScope } from '@/shared/config'
import { isDateTime } from '@/shared/api'
import { periodError } from '@/shared/config'
import type { ReportParams } from '@/shared/config'

type GroupBy = ReportParams['groupBy']

type Project = TeamReportScope['projects'][number]

function localTime(value: string) {
  return isDateTime(value) ? new Date(value).toISOString().slice(0, -1) : ''
}

function fromLocalTime(value: string, previous: string) {
  if (value === localTime(previous)) return previous
  const instant = new Date(value + 'Z')
  return Number.isFinite(instant.getTime()) ? instant.toISOString() : ''
}

const groupLabels = {
  task_type: 'По типу задачи',
  size_label: 'По размеру задачи',
}

export function ReportControls({
  applied,
  saveActions,
  projects,
  scopeProject,
  onApply,
  onReset,
  onStep,
}: {
  applied: ReportParams
  saveActions: ReactNode
  projects: readonly Project[]
  scopeProject: Project | undefined
  onApply: (params: ReportParams) => void
  onReset: () => void
  onStep: (step: ReportParams['step']) => void
}) {
  const formId = useId()
  const errorId = formId + '-error'
  const sizeOptions = formId + '-sizes'
  const [expanded, setExpanded] = useState(false)
  const appliedKey = JSON.stringify([
    applied.from,
    applied.to,
    applied.projects,
    applied.taskType,
    applied.size,
    applied.groupBy,
  ])
  const [edit, setEdit] = useState<{ key: string; draft: ReportParams }>()
  const draft = edit?.key === appliedKey ? edit.draft : applied
  const [invalidDraft, setInvalidDraft] = useState<ReportParams>()
  const error = invalidDraft === draft ? periodError(draft) : undefined
  function setDraft(next: ReportParams) {
    setEdit({ key: appliedKey, draft: next })
    setInvalidDraft(undefined)
  }
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const next = {
      ...draft,
      step: applied.step,
      taskType: draft.taskType.trim(),
      size: draft.size.trim(),
    }
    const validation = periodError(next)
    setInvalidDraft(validation ? draft : undefined)
    if (!validation) {
      setEdit(undefined)
      onApply(next)
    }
  }

  const appliedProjects = scopeProject
    ? []
    : applied.projects.map(
        (id) =>
          projects.find((project) => project.id === id)?.name ??
          'Недоступный проект',
      )
  const labels = [
    ...appliedProjects.map((name) => `Проект: ${name}`),
    ...(applied.taskType ? [`Тип: ${applied.taskType}`] : []),
    ...(applied.size
      ? [`Размер: ${applied.size === 'unknown' ? 'Без размера' : applied.size}`]
      : []),
    ...(applied.groupBy ? [groupLabels[applied.groupBy]] : []),
  ]

  return (
    <section className="cp-team-report__controls" aria-label="Период и фильтры">
      <PageHeading
        title="Отчёт команды"
        icon={ChartLine}
        description="Поток задач, сроки и результаты работы команды за выбранный период."
        actions={
          <div className="cp-team-report__local-controls">
            <fieldset className="cp-team-report__steps">
              <legend>Масштаб</legend>
              <SegmentedRadioGroup<ReportParams['step']>
                name="report-step"
                size="m"
                value={applied.step}
                onUpdate={onStep}
                options={[
                  { value: 'day', content: 'День' },
                  { value: 'week', content: 'Неделя' },
                  { value: 'month', content: 'Месяц' },
                ]}
              />
            </fieldset>
            <div className="cp-team-report__filter-toggle">
              <Button
                size="xl"
                view="outlined"
                aria-controls={formId}
                aria-expanded={expanded}
                onClick={() => {
                  setExpanded(!expanded)
                }}
              >
                <Icon data={expanded ? ChevronUp : ChevronDown} />
                {expanded ? 'Скрыть фильтры' : 'Показать фильтры'}
                {labels.length > 0 && ` (${String(labels.length)})`}
              </Button>
            </div>
          </div>
        }
      />
      <form
        className="cp-surface cp-team-report__panel cp-team-report__filters"
        id={formId}
        data-expanded={expanded}
        onSubmit={submit}
        noValidate
      >
        <fieldset className="cp-team-report__period">
          <legend>Период</legend>
          <div className="cp-team-report__dates">
            {(
              [
                ['from', 'Начало периода (UTC, включительно)'],
                ['to', 'Конец периода (UTC, исключительно)'],
              ] as const
            ).map(([field, label]) => (
              <FormField key={field} label={label}>
                {(id) => (
                  <input
                    className="cp-form-field__calendar"
                    id={id}
                    type="datetime-local"
                    step="any"
                    required
                    value={localTime(draft[field])}
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? errorId : undefined}
                    onChange={(event) => {
                      setDraft({
                        ...draft,
                        [field]: fromLocalTime(
                          event.currentTarget.value,
                          applied[field],
                        ),
                      })
                    }}
                  />
                )}
              </FormField>
            ))}
          </div>
          <p className="cp-form-field__error" id={errorId} role="alert">
            {error}
          </p>
        </fieldset>
        {!scopeProject && (
          <FormField label="Проекты отчёта">
            {(id) => (
              <Select
                id={id}
                multiple
                width="max"
                hasCounter={draft.projects.length > 0}
                filterable={projects.length > 10}
                value={draft.projects}
                placeholder={
                  projects.length ? 'Все проекты' : 'Нет доступных проектов'
                }
                options={projects.map(({ id, name }) => ({
                  value: id,
                  content: name,
                  disabled:
                    draft.projects.length >= 50 && !draft.projects.includes(id),
                }))}
                onUpdate={(values) => {
                  setDraft({ ...draft, projects: values.slice(0, 50) })
                }}
                disabled={projects.length === 0}
              />
            )}
          </FormField>
        )}
        <FormField label="Тип задачи">
          {(id) => (
            <TextInput
              id={id}
              controlProps={{ maxLength: 200 }}
              value={draft.taskType}
              onUpdate={(taskType) => {
                setDraft({ ...draft, taskType })
              }}
            />
          )}
        </FormField>
        <FormField label="Размер задачи">
          {(id) => (
            <TextInput
              id={id}
              controlProps={{ maxLength: 200, list: sizeOptions }}
              value={draft.size}
              onUpdate={(size) => {
                setDraft({ ...draft, size })
              }}
            />
          )}
        </FormField>
        <datalist id={sizeOptions}>
          <option value="unknown">Без размера</option>
        </datalist>
        <FormField label="Разбиение">
          {(id) => (
            <Select<unknown, GroupBy>
              id={id}
              width="max"
              value={[draft.groupBy]}
              options={[
                { value: '', content: 'Без разбиения' },
                { value: 'task_type', content: groupLabels.task_type },
                { value: 'size_label', content: groupLabels.size_label },
              ]}
              onUpdate={([groupBy = '']) => {
                setDraft({ ...draft, groupBy })
              }}
            />
          )}
        </FormField>
        <div className="cp-team-report__actions">
          <Button type="submit" view="normal" size="xl">
            Применить
          </Button>
          <Button
            size="xl"
            view="outlined"
            onClick={() => {
              setEdit(undefined)
              setInvalidDraft(undefined)
              onReset()
            }}
          >
            Сбросить
          </Button>
        </div>
      </form>
      {saveActions}
      {labels.length > 0 && (
        <ul className="cp-team-report__chips" aria-label="Применённые фильтры">
          {labels.map((label, index) => (
            <li key={`${label}-${String(index)}`}>
              <Label>{label}</Label>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
