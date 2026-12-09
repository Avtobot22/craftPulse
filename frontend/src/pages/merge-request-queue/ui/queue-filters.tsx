import { Button } from '@gravity-ui/uikit'
import { useState } from 'react'
import { FormField, SingleSelect } from '@/shared/ui'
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
    <form
      className="cp-filter-panel cp-mr-queue__controls"
      aria-label="Фильтры очереди ревью"
      onSubmit={(event) => {
        event.preventDefault()
        if (draftGroup !== group || draftSort !== sort)
          onApply(draftGroup, draftSort)
      }}
    >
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
      <Button size="xl" view="action" type="submit">
        Применить
      </Button>
      <Button
        size="xl"
        view="outlined"
        disabled={
          !group && sort === '-wait' && !draftGroup && draftSort === '-wait'
        }
        onClick={() => {
          setDraftGroup('')
          setDraftSort('-wait')
          if (group || sort !== '-wait') onApply('', '-wait')
        }}
      >
        Сбросить
      </Button>
    </form>
  )
}
