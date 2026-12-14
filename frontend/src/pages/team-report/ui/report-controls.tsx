import { ChartLine } from '@gravity-ui/icons'
import { Select, TextInput } from '@gravity-ui/uikit'
import { useId, useState } from 'react'
import {
  CalendarRangeField,
  FilterPanel,
  FilterRow,
  FormField,
  PageHeading,
} from '@/shared/ui'
import type { ReactNode } from 'react'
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
  function submit() {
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

  const badges = [
    ...(draft.size.trim()
      ? [
          `Размер: ${draft.size.trim() === 'unknown' ? 'Без размера' : draft.size.trim()}`,
        ]
      : []),
    draft.groupBy ? groupLabels[draft.groupBy] : 'Без разбиения',
  ]

  return (
    <section className="cp-team-report__controls" aria-label="Период и фильтры">
      <PageHeading
        title="Отчёт команды"
        icon={ChartLine}
        description="Поток задач, сроки и результаты работы команды за выбранный период."
        actions={saveActions}
      />
      <FilterPanel
        label="Фильтры отчёта"
        noValidate
        onApply={submit}
        onReset={() => {
          setEdit(undefined)
          setInvalidDraft(undefined)
          onReset()
        }}
        additional={{
          expanded,
          onToggle: () => {
            setExpanded(!expanded)
          },
          badges,
          fields: (
            <FilterRow>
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
            </FilterRow>
          ),
        }}
        footer={
          error && (
            <p className="cp-form-field__error" id={errorId} role="alert">
              {error}
            </p>
          )
        }
      >
        <FilterRow>
          <CalendarRangeField
            label="Период (UTC)"
            from={localTime(draft.from)}
            to={localTime(draft.to)}
            errorId={error ? errorId : undefined}
            onUpdate={(from, to) => {
              setDraft({
                ...draft,
                from: fromLocalTime(from, applied.from),
                to: fromLocalTime(to, applied.to),
              })
            }}
          />
          <FormField label="Масштаб">
            {(id) => (
              <Select<unknown, ReportParams['step']>
                id={id}
                width="max"
                value={[applied.step]}
                onUpdate={([step]) => {
                  if (step && step !== applied.step) onStep(step)
                }}
                options={[
                  { value: 'day', content: 'День' },
                  { value: 'week', content: 'Неделя' },
                  { value: 'month', content: 'Месяц' },
                ]}
              />
            )}
          </FormField>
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
                      draft.projects.length >= 50 &&
                      !draft.projects.includes(id),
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
        </FilterRow>
      </FilterPanel>
    </section>
  )
}
