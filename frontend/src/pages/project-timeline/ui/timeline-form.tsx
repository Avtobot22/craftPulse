import { Text } from '@gravity-ui/uikit'
import { useContext, useState } from 'react'
import { DisplayTimeFormatter } from '@/shared/lib/display-time-zone'
import { localInstant } from '../model/timeline-clock'
import { pipelineCompletionLabels } from '@/shared/config'
import {
  actors,
  dayWindow,
  nextDate,
  objects,
  pageSizes,
  uuid,
} from '../model/timeline-search'
import type { TimelineSearch } from '../model/timeline-search'
import {
  CalendarField,
  CalendarRangeField,
  FilterPanel,
  FilterRow,
  SingleSelect,
} from '@/shared/ui'

const actorOptions = Object.entries(actors).map(([value, content]) => ({
  value,
  content,
}))
const outcomeOptions = [
  { value: '', content: 'Любой исход' },
  ...Object.entries(pipelineCompletionLabels).map(([value, content]) => ({
    value,
    content,
  })),
]

export function TimelineForm({
  draft,
  issue,
  apply,
}: Pick<TimelineSearch, 'draft' | 'issue'> & {
  apply: (values: Record<string, string>) => void
}) {
  const clock = useContext(DisplayTimeFormatter)
  const [mode, setMode] = useState<'day' | 'interval'>(draft.mode)
  const [error, setError] = useState(issue)
  const [expanded, setExpanded] = useState(Boolean(issue && draft.revision))
  const [revisionInput, setRevisionInput] = useState(draft.revision)
  const [limit, setLimit] = useState(draft.limit)
  const [pickedActor, setPickedActor] = useState<string>(draft.actor)
  const [pickedObject, setPickedObject] = useState<string>(draft.object)
  const [pickedOutcome, setPickedOutcome] = useState<string>(draft.outcome)
  const badges = [
    `Событий за запрос: ${limit}`,
    uuid.test(revisionInput.trim()) && `Ревизия: ${revisionInput.trim()}`,
  ].filter((badge): badge is string => Boolean(badge))

  function submit(form: FormData, reset = false) {
    const get = (name: string) => {
      const value = form.get(name)
      return typeof value === 'string' ? value.trim() : ''
    }
    const date = get('date')
    const from = localInstant(get('from'), clock, draft.originalFrom)
    const to = localInstant(get('to'), clock, draft.originalTo)
    const period =
      mode === 'day'
        ? dayWindow(date, clock)
        : from && to && from < to
          ? { from: from.toISOString(), to: to.toISOString() }
          : undefined
    if (!period) {
      setError(
        mode === 'day'
          ? 'Укажите существующую дату.'
          : 'Укажите начало и конец интервала. Конец должен быть позже начала.',
      )
      return
    }
    const revision = reset ? '' : get('revision_id').toLowerCase()
    if (revision && !uuid.test(revision)) {
      setExpanded(true)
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
      limit: reset || limit === '25' ? '' : limit,
    })
    if (reset) {
      setLimit('25')
      setPickedObject('')
      setPickedOutcome('')
      setPickedActor('')
      setRevisionInput('')
    }
  }

  return (
    <FilterPanel
      label="Фильтры"
      additional={{
        expanded,
        onToggle: () => {
          setExpanded(!expanded)
        },
        badges,
        fields: (
          <FilterRow>
            <label>
              Событий за запрос
              <SingleSelect
                name="limit"
                value={limit}
                onValueChange={setLimit}
                options={pageSizes.map((size) => ({
                  value: size,
                  content: size,
                }))}
              />
            </label>
            <label className="cp-timeline__revision">
              Ревизия (UUID)
              <input
                type="text"
                name="revision_id"
                value={revisionInput}
                onChange={(event) => {
                  setRevisionInput(event.target.value)
                }}
              />
            </label>
          </FilterRow>
        ),
      }}
      noValidate
      onApply={submit}
      onReset={(form) => {
        submit(form, true)
      }}
      footer={
        error && (
          <Text as="p" role="alert" color="danger">
            {error}
          </Text>
        )
      }
    >
      <FilterRow>
        <label className="cp-timeline__period">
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
          <CalendarField
            label="Дата"
            kind="date"
            name="date"
            defaultValue={draft.date}
            required
          />
        ) : (
          <CalendarRangeField
            label="Дата и время"
            from={draft.from || (draft.date && draft.date + 'T00:00')}
            to={
              draft.to ||
              (nextDate(draft.date) && nextDate(draft.date) + 'T00:00')
            }
          />
        )}
        <label className="cp-timeline__object">
          Вид объекта
          <SingleSelect
            name="object_kind"
            value={pickedObject}
            onValueChange={(value) => {
              setPickedObject(value)
              if (value !== 'pipeline') setPickedOutcome('')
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
        <label className="cp-timeline__actor">
          Вид участника
          <SingleSelect
            name="actor_kind"
            value={pickedActor}
            onValueChange={setPickedActor}
            options={[{ value: '', content: 'Все участники' }, ...actorOptions]}
          />
        </label>
        <label>
          Исход сборки
          <SingleSelect
            name="pipeline_outcome"
            disabled={pickedObject !== '' && pickedObject !== 'pipeline'}
            value={pickedOutcome}
            onValueChange={(value) => {
              setPickedOutcome(value)
              if (value) setPickedObject('pipeline')
            }}
            options={outcomeOptions}
          />
        </label>
      </FilterRow>
    </FilterPanel>
  )
}
