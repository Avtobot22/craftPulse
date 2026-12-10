import { Button } from '@gravity-ui/uikit'
import { useState } from 'react'
import type { ApiClient } from '@/shared/api'
import { FilteredDocuments } from './filtered-documents'

export function WikiReview({
  api,
  project,
}: {
  api: ApiClient
  project: string
}) {
  const [cutoff, setCutoff] = useState<string>()
  const [date, setDate] = useState(() =>
    new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10),
  )
  return (
    <section className="cp-wiki-review" aria-label="Ревью страниц Confluence">
      <h3>Какие страницы Confluence пора перечитать?</h3>
      <p>
        Выберите дату. В список попадут страницы, у которых текущая версия вышла
        раньше начала этого дня по UTC. Давно написанная инструкция всё ещё
        может быть актуальна.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (date) setCutoff(date)
        }}
      >
        <label>
          Последнее изменение до{' '}
          <input
            required
            type="date"
            max="9999-12-31"
            value={date}
            onChange={(event) => {
              setDate(event.currentTarget.value)
            }}
          />
        </label>
        <Button view="normal" size="m" type="submit">
          Показать страницы
        </Button>
      </form>
      {cutoff && (
        <FilteredDocuments
          api={api}
          project={project}
          filter={{
            doc_format: 'confluence',
            modified_before: cutoff + 'T00:00:00Z',
          }}
          title={
            'Версии до ' +
            new Intl.DateTimeFormat('ru-RU', {
              dateStyle: 'long',
              timeZone: 'UTC',
            }).format(new Date(cutoff + 'T00:00:00Z'))
          }
          onClose={() => {
            setCutoff(undefined)
          }}
        />
      )}
    </section>
  )
}
