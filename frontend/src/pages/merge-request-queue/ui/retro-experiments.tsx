import { Button } from '@gravity-ui/uikit'
import { useInfiniteQuery, useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import type { SubmitEvent } from 'react'
import { generatePath, useLocation, useSearchParams } from 'react-router'
import { ActivityTime } from '@/entities/activity'
import { workDuration } from '@/entities/metric'
import { RestrictedResults } from '@/entities/result-access'
import { ApiError, readRetroExperiment, retroExperiments } from '@/shared/api'
import type {
  ApiClient,
  RetroDecisionInput,
  RetroExperiment,
} from '@/shared/api'
import { routePaths, technicalScope } from '@/shared/config'
import {
  SingleSelect,
  ErrorState,
  InspectionLink,
  LoadingState,
  EmptyState,
  SectionTitle,
  SectionHeader,
} from '@/shared/ui'
import { waitGroups } from '../model/queue-search'
import { RetroCreate } from './retro-create'
import type { RetroEvidenceSelection } from './retro-create'

const outcomes = {
  keep: 'Сохранить изменение',
  change: 'Скорректировать подход',
  stop: 'Остановить эксперимент',
} satisfies Record<RetroDecisionInput['outcome'], string>

const coverageLabels: Record<string, string> = {
  available: 'Достаточная история',
  partial: 'Частичное покрытие',
  missing: 'Нет измерений',
  pending: 'Наблюдение продолжается',
}

const percent = new Intl.NumberFormat('ru', {
  style: 'percent',
  maximumFractionDigits: 1,
})
const percentagePoints = new Intl.NumberFormat('ru', {
  signDisplay: 'exceptZero',
  maximumFractionDigits: 1,
})

export function RetroExperiments({
  api,
  project,
  evidence,
  onClearEvidence,
}: {
  api: ApiClient
  project: string
  evidence: RetroEvidenceSelection | undefined
  onClearEvidence: () => void
}) {
  const section = useRef<HTMLElement>(null)
  const { hash } = useLocation()
  const [expanded, setExpanded] = useState(false)
  const [saved, setSaved] = useState('')
  const anchored = hash === '#retro-experiments'
  const open = expanded || anchored || evidence !== undefined
  const query = useInfiniteQuery(retroExperiments(api, project, open))
  const pages =
    query.isError || !query.isFetchedAfterMount ? [] : (query.data?.pages ?? [])
  const first = pages[0]
  const experiments = pages.flatMap(({ data }) => data)

  useEffect(() => {
    if (anchored || evidence) {
      section.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [anchored, evidence])

  function recordCreation() {
    setExpanded(true)
    setSaved('Эксперимент сохранён.')
    onClearEvidence()
    void query.refetch()
  }

  return (
    <section
      className="cp-mr-queue__group cp-retro"
      id="retro-experiments"
      tabIndex={-1}
      ref={section}
      aria-labelledby="retro-heading"
    >
      <SectionHeader
        titleId="retro-heading"
        title="Эксперименты ретроспективы"
        actions={
          !anchored &&
          !evidence && (
            <div>
              <Button
                aria-expanded={open}
                aria-controls="retro-content"
                onClick={() => {
                  setExpanded(!expanded)
                }}
              >
                {open ? 'Свернуть эксперименты' : 'Показать эксперименты'}
              </Button>
            </div>
          )
        }
      />
      {open && (
        <div id="retro-content" className="cp-retro__content">
          {saved && <p role="status">{saved}</p>}
          {query.isPending ? (
            <LoadingState />
          ) : query.isError ? (
            <ErrorState
              reason="Не удалось загрузить эксперименты проекта"
              onRetry={() => void query.refetch()}
              retrying={query.isFetching}
            />
          ) : (
            first && (
              <>
                <RestrictedResults
                  access_limited={pages.some(({ limited }) => limited)}
                />
                {evidence && first.canManage ? (
                  <RetroCreate
                    key={evidence.id}
                    api={api}
                    project={project}
                    evidence={evidence}
                    onSaved={recordCreation}
                    onCancel={() => {
                      setExpanded(true)
                      onClearEvidence()
                    }}
                  />
                ) : evidence ? (
                  <div>
                    <p role="status">
                      Для этого проекта доступен просмотр экспериментов.
                    </p>
                    <Button onClick={onClearEvidence}>Отмена</Button>
                  </div>
                ) : (
                  first.canManage && (
                    <p className="cp-surface">
                      Чтобы запланировать изменение, выберите «Создать
                      эксперимент» у MR в очереди.
                    </p>
                  )
                )}
                {experiments.length ? (
                  experiments.map((entry) => (
                    <RetroCard
                      key={entry.id}
                      entry={entry}
                      api={api}
                      project={project}
                      canManage={first.canManage}
                      refresh={() => {
                        void query.refetch()
                      }}
                    />
                  ))
                ) : (
                  <EmptyState title="Доступных экспериментов пока нет." />
                )}
                {query.hasNextPage && (
                  <div>
                    <Button
                      loading={query.isFetchingNextPage}
                      onClick={() => void query.fetchNextPage()}
                    >
                      Ещё эксперименты
                    </Button>
                  </div>
                )}
              </>
            )
          )}
        </div>
      )}
    </section>
  )
}

function RetroCard({
  api,
  project,
  entry,
  canManage,
  refresh,
}: {
  api: ApiClient
  project: string
  entry: RetroExperiment
  canManage: boolean
  refresh: () => void
}) {
  const [params] = useSearchParams()
  const search = new URLSearchParams(technicalScope(params))
  search.set('head_sha', entry.evidence.sha)
  const target = {
    pathname: generatePath(routePaths.mergeRequestSummary, {
      mr: entry.evidence.id,
    }),
    search: search.toString(),
  }
  const waits: Record<string, string> = waitGroups
  const c = entry.comparison
  const canDecide =
    c && Date.parse(c.measuredAt) >= Date.parse(c.observationEndsAt)
  return (
    <article
      className="cp-retro__card cp-surface"
      aria-labelledby={`retro-${entry.id}`}
    >
      <SectionTitle as="h3" id={`retro-${entry.id}`}>
        {entry.change}
      </SectionTitle>
      <p className="cp-retro__text">Гипотеза — {entry.hypothesis}</p>
      <p>
        <InspectionLink id={`retro-evidence-${entry.id}`} to={target}>
          {entry.evidence.title || 'Запрос на слияние'}
        </InspectionLink>
        {' · '}
        {waits[entry.evidence.kind] ?? 'Ожидание ревью'}
        {' · '}
        {workDuration(entry.evidence.wait)} на{' '}
        <ActivityTime instant={entry.evidence.observedAt} />.
        {entry.evidence.fallback && ' Ожидание считалось от открытия MR.'}
      </p>
      <div className="cp-retro__periods">
        <PeriodCaption label="Базовый период" period={entry.baseline} />
        <PeriodCaption label="Период проверки" period={entry.followUp} />
      </div>
      {c ? (
        <Comparison data={c} />
      ) : (
        <p role="status">
          Результат недоступен при текущих правах на репозиторий.
        </p>
      )}
      {entry.decision ? (
        <div className="cp-retro__result">
          <h4>Решение</h4>
          <p>
            {outcomeLabel(entry.decision.outcome)} ·{' '}
            <ActivityTime instant={entry.decision.at} />
          </p>
          <p className="cp-retro__text">{entry.decision.reason}</p>
        </div>
      ) : canDecide && canManage ? (
        <RetroDecisionForm
          api={api}
          project={project}
          id={entry.id}
          refresh={refresh}
        />
      ) : c && !canDecide ? (
        <p>
          Решение можно принять после{' '}
          <ActivityTime instant={c.observationEndsAt} />.
        </p>
      ) : null}
    </article>
  )
}

function PeriodCaption({
  label,
  period,
}: {
  label: string
  period: RetroExperiment['baseline']
}) {
  return (
    <div>
      <h4>{label}</h4>
      {period.sprint && <p>{period.sprint}</p>}
      <p>
        <ActivityTime instant={period.from} /> —{' '}
        <ActivityTime instant={period.to} />
      </p>
    </div>
  )
}

function Comparison({
  data,
}: {
  data: NonNullable<RetroExperiment['comparison']>
}) {
  const hours = data.observationSeconds / 3600
  return (
    <div className="cp-retro__comparison">
      <h4>Ожидание первого ответа</h4>
      <p>
        В обоих периодах учитываются MR этого репозитория, ставшие готовы к
        ревью за период. Наблюдение длится {hours} ч с готовности каждого MR.{' '}
        {data.responseKind === 'external_comment'
          ? 'Ответ — внешний комментарий человека.'
          : 'Ответ — ревью или одобрение другого участника.'}
      </p>
      <div className="cp-retro__table">
        <table>
          <thead>
            <tr>
              <th scope="col">Показатель</th>
              <th scope="col">Базовый период</th>
              <th scope="col">Период проверки</th>
              <th scope="col">Изменение</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Покрытие</th>
              <td>{coverageText(data.baseline)}</td>
              <td>{coverageText(data.followUp)}</td>
              <td>—</td>
            </tr>
            <tr>
              <th scope="row">MR с ответом за {hours} ч</th>
              <td>
                {data.baseline.response !== undefined && (
                  <meter
                    min={0}
                    max={1}
                    value={data.baseline.response}
                    aria-label="Доля ответов в базовом периоде"
                  />
                )}{' '}
                {responseText(data.baseline)}
              </td>
              <td>
                {data.followUp.response !== undefined && (
                  <meter
                    min={0}
                    max={1}
                    value={data.followUp.response}
                    aria-label="Доля ответов в периоде проверки"
                  />
                )}{' '}
                {responseText(data.followUp)}
              </td>
              <td>
                {data.responseDelta === undefined
                  ? '—'
                  : `${percentagePoints.format(data.responseDelta * 100)} п. п.`}
              </td>
            </tr>
            <tr>
              <th scope="row">Медиана ожидания среди MR с ответом</th>
              <td>{duration(data.baseline.medianSeconds)}</td>
              <td>{duration(data.followUp.medianSeconds)}</td>
              <td>
                {data.medianDelta !== undefined && data.medianDelta > 0
                  ? '+'
                  : ''}
                {duration(data.medianDelta)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      {data.lowSample && (
        <p>Малая выборка. Оценку нужно читать вместе с покрытием.</p>
      )}
    </div>
  )
}

type Sample = NonNullable<RetroExperiment['comparison']>['baseline']

function coverageText(sample: Sample) {
  const label = coverageLabels[sample.coverage] ?? 'Покрытие неизвестно'
  const counts = [
    `измерено ${String(sample.measured)} из ${String(sample.eligible)}`,
  ]
  if (sample.missing) counts.push(`нет данных по ${String(sample.missing)}`)
  if (sample.pending) counts.push(`наблюдаются ${String(sample.pending)}`)
  if (sample.incomplete) counts.push('история источника неполна')
  return `${label} · ${counts.join(', ')}`
}

function responseText(sample: Sample) {
  if (sample.response !== undefined)
    return `${percent.format(sample.response)} · ${String(sample.responded)} из ${String(sample.measured)}`
  return sample.responded ? `${String(sample.responded)} подтверждено` : '—'
}

function duration(seconds: number | undefined) {
  return seconds === undefined ? '—' : workDuration(seconds)
}

function outcomeLabel(value: string) {
  if (value === 'keep' || value === 'change' || value === 'stop')
    return outcomes[value]
  return 'Решение сохранено'
}

function RetroDecisionForm({
  api,
  project,
  id,
  refresh,
}: {
  api: ApiClient
  project: string
  id: string
  refresh: () => void
}) {
  const [outcome, setOutcome] = useState<RetroDecisionInput['outcome'] | ''>('')
  const [reason, setReason] = useState('')
  const write = useMutation({
    mutationFn: (body: RetroDecisionInput) =>
      api.decideRetroExperiment(project, id, body, readRetroExperiment),
    onSuccess: refresh,
  })
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (outcome) write.mutate({ outcome, reason })
  }

  if (write.data) {
    return (
      <div className="cp-retro__result" role="status">
        <h4>Решение сохранено</h4>
        <p>{outcomeLabel(write.data.data.decision?.outcome ?? '')}</p>
        <p className="cp-retro__text">{write.data.data.decision?.reason}</p>
      </div>
    )
  }
  return (
    <form className="cp-retro__decision" onSubmit={submit}>
      <h4>Решение после эксперимента</h4>
      <label>
        Что делаем дальше
        <SingleSelect
          required
          value={outcome}
          onValueChange={(selectedValue) => {
            const value = selectedValue
            setOutcome(
              value === 'keep' || value === 'change' || value === 'stop'
                ? value
                : '',
            )
          }}
          options={[
            { value: '', content: 'Выберите решение' },
            { value: 'keep', content: outcomes.keep },
            { value: 'change', content: outcomes.change },
            { value: 'stop', content: outcomes.stop },
          ]}
        />
      </label>
      <label>
        Причина решения
        <textarea
          required
          maxLength={1000}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value)
          }}
        />
      </label>
      {write.isError && (
        <p role="alert">
          {write.error instanceof ApiError &&
          write.error.problem?.status === 409
            ? 'Состояние эксперимента изменилось. Обновите результаты.'
            : 'Не удалось сохранить решение. Проверьте доступ и повторите отправку.'}
        </p>
      )}
      <div>
        <Button type="submit" view="normal" loading={write.isPending}>
          Зафиксировать решение
        </Button>
        {write.isError && (
          <Button onClick={refresh}>Обновить результаты</Button>
        )}
      </div>
    </form>
  )
}
