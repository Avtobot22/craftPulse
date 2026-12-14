import { useState } from 'react'
import { FilterPanel, FilterRow, FormField, SingleSelect } from '@/shared/ui'
import { waitGroups, waitSorts } from '../model/queue-search'

const groupChoices = [
  { value: '', content: 'Обе группы' },
  ...Object.entries(waitGroups).map(([value, content]) => ({ value, content })),
]
const sortChoices = Object.entries(waitSorts).map(([value, content]) => ({
  value,
  content,
}))

export function QueueFilters({
  group,
  sort,
  onApply,
}: {
  group: string
  sort: string
  onApply: (group: string, sort: string) => void
}) {
  const [draftGroup, setDraftGroup] = useState(group)
  const [draftSort, setDraftSort] = useState(sort)
  return (
    <FilterPanel
      label="Фильтры очереди ревью"
      onApply={() => {
        if (draftGroup !== group || draftSort !== sort)
          onApply(draftGroup, draftSort)
      }}
      resetDisabled={
        !group && sort === '-wait' && !draftGroup && draftSort === '-wait'
      }
      onReset={() => {
        setDraftGroup('')
        setDraftSort('-wait')
        if (group || sort !== '-wait') onApply('', '-wait')
      }}
    >
      <FilterRow>
        <FormField label="Вид ожидания">
          {(id) => (
            <SingleSelect
              id={id}
              value={draftGroup}
              options={groupChoices}
              onValueChange={setDraftGroup}
            />
          )}
        </FormField>
        <FormField label="Сортировка">
          {(id) => (
            <SingleSelect
              id={id}
              value={draftSort}
              options={sortChoices}
              onValueChange={setDraftSort}
            />
          )}
        </FormField>
      </FilterRow>
    </FilterPanel>
  )
}
