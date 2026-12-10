import { Button, Label, Text } from '@gravity-ui/uikit'
import { useState } from 'react'
import { pipelineCompletionLabels } from '@/shared/config'
import {
  actors,
  dayWindow,
  intervalWindow,
  objects,
  pageSizes,
  uuid,
} from '../model/timeline-search'
import type { TimelineSearch } from '../model/timeline-search'
import { SingleSelect } from '@/shared/ui'

export function TimelineForm({
  draft,
  issue,
  apply,
}: Pick<TimelineSearch, 'draft' | 'issue'> & {
  apply: (values: Record<string, string>) => void
}) {
  const [mode, setMode] = useState<'day' | 'interval'>(draft.mode)
  const [error, setError] = useState(issue)
  const [revisionOpen, setRevisionOpen] = useState(Boolean(draft.revision))
  const [pickedActor, setPickedActor] = useState<string>(draft.actor)
  const [pickedObject, setPickedObject] = useState<string>(draft.object)
  const [pickedOutcome, setPickedOutcome] = useState<string>(draft.outcome)
  const actor = draft.actor && actors[draft.actor]
  const object = draft.object && objects[draft.object]
  const outcome = draft.outcome && pipelineCompletionLabels[draft.outcome]
  const appliedRevision = uuid.test(draft.revision) ? draft.revision : ''
  const filterCount = [actor, object, outcome, appliedRevision].filter(
    Boolean,
  ).length

  return (
    <form
      className="cp-timeline__controls"
      aria-label="Период и фильтры"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        const get = (name: string) => {
          const value = form.get(name)
          return typeof value === 'string' ? value.trim() : ''
        }
        const date = get('date')
        const period =
          mode === 'day'
            ? dayWindow(date)
            : intervalWindow(get('from') + 'Z', get('to') + 'Z')
        if (!period) {
          setError(
            mode === 'day'
              ? 'Укажите существующую дату.'
              : 'Укажите начало и конец интервала. Конец должен быть позже начала.',
          )
          return
        }
        const reset =
          event.nativeEvent instanceof SubmitEvent &&
          event.nativeEvent.submitter?.getAttribute('value') === 'reset'
        const revision = reset ? '' : get('revision_id').toLowerCase()
        if (revision && !uuid.test(revision)) {
          setError('Укажите UUID ревизии.')
          return
        }
        setError('')
        apply({
          date: mode === 'day' ? date : '',
          from: mode === 'interval' ? period.from : '',
          to: mode === 'interval' ? period.to : '',
          actor_kind: reset ? '' : get('actor_kind'),
          object_kind: reset ? '' : get('object_kind'),
          pipeline_outcome: reset ? '' : get('pipeline_outcome'),
          revision_id: revision,
          limit: get('limit') === '25' ? '' : get('limit'),
        })
        if (reset) {
          setPickedObject('')
          setPickedOutcome('')
          setPickedActor('')
          const revisionField =
            event.currentTarget.elements.namedItem('revision_id')
          if (revisionField instanceof HTMLInputElement)
            revisionField.value = ''
        }
      }}
    >
      <Text as="p" color="secondary">
        Часовой пояс таймлайна: UTC
      </Text>
      <div className="cp-timeline__fields">
        <label>
          Период
          <SingleSelect
            value={mode}
            onValueChange={(value) => {
              setMode(value === 'interval' ? 'interval' : 'day')
            }}
            options={[
              { value: 'day', content: 'Дата' },
              { value: 'interval', content: 'Интервал' },
            ]}
          />
        </label>
        {mode === 'day' ? (
          <label>
            Дата
            <input type="date" name="date" defaultValue={draft.date} required />
          </label>
        ) : (
          <>
            <label>
              С (включительно)
              <input
                type="datetime-local"
                name="from"
                step="any"
                defaultValue={
                  draft.from || (draft.date && draft.date + 'T00:00')
                }
                required
              />
            </label>
            <label>
              До (исключительно)
              <input
                type="datetime-local"
                name="to"
                step="any"
                defaultValue={
                  draft.to || dayWindow(draft.date)?.to.slice(0, -1)
                }
                required
              />
            </label>
          </>
        )}
      </div>
      <details open>
        <summary>
          Фильтры{filterCount > 0 && ` (${String(filterCount)})`}
        </summary>
        <div className="cp-timeline__fields">
          <label>
            Вид участника
            <SingleSelect
              name="actor_kind"
              value={pickedActor}
              onValueChange={setPickedActor}
              options={[
                { value: '', content: 'Все участники' },
                ...Object.entries(actors).map(([value, name]) => ({
                  value: value,
                  content: name,
                })),
              ]}
            />
          </label>
          <label>
            Вид объекта
            <SingleSelect
              name="object_kind"
              value={pickedObject}
              onValueChange={(value) => {
                const next = value
                setPickedObject(next)
                if (next !== 'pipeline') setPickedOutcome('')
              }}
              options={[
                { value: '', content: 'Все объекты' },
                ...Object.entries(objects).map(([value, name]) => ({
                  value: value,
                  content: name,
                })),
              ]}
            />
          </label>
          <label>
            Исход завершённой сборки
            <SingleSelect
              name="pipeline_outcome"
              value={pickedOutcome}
              onValueChange={(value) => {
                const next = value
                setPickedOutcome(next)
                if (next) setPickedObject('pipeline')
              }}
              options={[
                { value: '', content: 'Любой исход' },
                ...Object.entries(pipelineCompletionLabels).map(
                  ([value, name]) => ({ value: value, content: name }),
                ),
              ]}
            />
          </label>
          <label>
            Событий за запрос
            <SingleSelect
              name="limit"
              defaultValue={draft.limit}
              options={pageSizes.map((size) => ({
                value: size,
                content: size,
              }))}
            />
          </label>
        </div>
        <div className="cp-timeline__revision">
          <Button
            size="xl"
            view="outlined"
            type="button"
            aria-expanded={revisionOpen}
            aria-controls="timeline-revision-field"
            onClick={() => {
              setRevisionOpen(!revisionOpen)
            }}
          >
            Зафиксировать срез отчёта
          </Button>
          <div id="timeline-revision-field" hidden={!revisionOpen}>
            <label>
              Ревизия (UUID)
              <input
                type="text"
                name="revision_id"
                defaultValue={draft.revision}
              />
            </label>
          </div>
        </div>
      </details>
      <div className="cp-timeline__actions">
        <Button size="xl" view="normal" type="submit">
          Применить
        </Button>
        <Button size="xl" type="submit" value="reset">
          Сбросить фильтры
        </Button>
      </div>
      {error && (
        <Text as="p" role="alert" color="danger">
          {error}
        </Text>
      )}
      <div
        className="cp-timeline__applied"
        role="group"
        aria-label="Применённые фильтры"
      >
        {filterCount > 0 ? (
          <>
            {actor && <Label size="m">{actor}</Label>}
            {object && <Label size="m">{object}</Label>}
            {outcome && <Label size="m">{outcome}</Label>}
            {appliedRevision && (
              <Label size="m">Ревизия: {appliedRevision}</Label>
            )}
          </>
        ) : (
          <Text color="secondary">Фильтры не применены</Text>
        )}
      </div>
    </form>
  )
}
