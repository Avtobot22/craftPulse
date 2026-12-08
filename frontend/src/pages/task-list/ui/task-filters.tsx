import { Button, Label, Select } from '@gravity-ui/uikit'
import { useState } from 'react'
import { FormField } from '@/shared/ui'
import { statusOptions, taskStatusLabel } from '../model/task-list-search'

interface TaskFiltersProps {
  status: string
  overTarget: string
  onApply: (status: string, overTarget: string) => void
}

const deadlineOptions = [
  ['true', 'Срок превышен'],
  ['false', 'Срок не превышен'],
] as const

const statusChoices = [
  { value: '', content: 'Все статусы' },
  ...statusOptions.map(([value, content]) => ({ value, content })),
]
const deadlineChoices = [
  { value: '', content: 'Все задачи' },
  ...deadlineOptions.map(([value, content]) => ({ value, content })),
]

export function TaskFilters({ status, overTarget, onApply }: TaskFiltersProps) {
  const [draftStatus, setDraftStatus] = useState(status)
  const [draftDeadline, setDraftDeadline] = useState(overTarget)
  const appliedDeadline = deadlineOptions.find(
    ([value]) => value === overTarget,
  )?.[1]
  return (
    <form
      className="cp-filter-panel cp-task-list__filter-panel"
      aria-label="Фильтры задач"
      onSubmit={(event) => {
        event.preventDefault()
        onApply(draftStatus, draftDeadline)
      }}
    >
      <div className="cp-task-list__filters">
        <FormField label="Смысл статуса">
          {(id) => (
            <Select
              id={id}
              width="max"
              value={[draftStatus]}
              options={statusChoices}
              onUpdate={([value = '']) => {
                setDraftStatus(value)
              }}
            />
          )}
        </FormField>
        <FormField label="Превышение срока">
          {(id) => (
            <Select
              id={id}
              width="max"
              value={[draftDeadline]}
              options={deadlineChoices}
              onUpdate={([value = '']) => {
                setDraftDeadline(value)
              }}
            />
          )}
        </FormField>
        <Button size="xl" view="action" type="submit">
          Применить
        </Button>
        <Button
          size="xl"
          view="outlined"
          disabled={!status && !overTarget && !draftStatus && !draftDeadline}
          onClick={() => {
            setDraftStatus('')
            setDraftDeadline('')
            onApply('', '')
          }}
        >
          Сбросить
        </Button>
      </div>
      {(status || appliedDeadline) && (
        <div
          className="cp-task-list__applied"
          role="group"
          aria-label="Применённые фильтры"
        >
          <span className="cp-task-list__applied-label">Применено</span>
          {status && <Label size="m">{taskStatusLabel(status)}</Label>}
          {appliedDeadline && <Label size="m">{appliedDeadline}</Label>}
        </div>
      )}
    </form>
  )
}
