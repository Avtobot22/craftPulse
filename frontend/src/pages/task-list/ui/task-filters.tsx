import type { ReactNode } from 'react'
import { Select } from '@gravity-ui/uikit'
import { useState } from 'react'
import { FilterPanel, FilterRow, FormField } from '@/shared/ui'
import { statusOptions } from '../model/task-list-search'

interface TaskFiltersProps {
  context: ReactNode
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

export function TaskFilters({
  status,
  overTarget,
  onApply,
  context,
}: TaskFiltersProps) {
  const [draftStatus, setDraftStatus] = useState(status)
  const [draftDeadline, setDraftDeadline] = useState(overTarget)
  return (
    <FilterPanel
      label="Фильтры задач"
      summary={context}
      onApply={() => {
        onApply(draftStatus, draftDeadline)
      }}
      resetDisabled={!status && !overTarget && !draftStatus && !draftDeadline}
      onReset={() => {
        setDraftStatus('')
        setDraftDeadline('')
        onApply('', '')
      }}
    >
      <FilterRow>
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
      </FilterRow>
    </FilterPanel>
  )
}
