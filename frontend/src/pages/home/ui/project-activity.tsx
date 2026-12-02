import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, generatePath } from 'react-router'
import { getPipeline, listProjectTimeline } from '@/shared/api'
import type { ApiClient, ProjectTimelinePageData } from '@/shared/api'
import { contractLabel, contractLabels, routePaths } from '@/shared/config'
import { activityPeriod, shortDate, weekMs } from '../model/operations'
import type { ScopeLink } from '../model/operations'

const kinds = [
  { key: 'tasks', label: 'Задачи', filter: 'task' },
  { key: 'merge_requests', label: 'Ревью кода', filter: 'merge_request' },
  { key: 'ci', label: 'Сборки и задания CI', filter: 'pipeline' },
  { key: 'documents', label: 'Документы', filter: 'document' },
] as const

function ActivityChart({
  weeks,
  end,
  link,
}: {
  weeks: NonNullable<ProjectTimelinePageData['activity']>
  end: string
  link: ScopeLink
}) {
  const [picked, setPicked] = useState<(typeof kinds)[number]>(kinds[0])
  const max = Math.max(1, ...weeks.map((w) => w[picked.key]))
  return (
    <>
      <div className="cp-ops__series" role="group" aria-label="Вид событий">
        {kinds.map((k) => (
          <button
            type="button"
            key={k.key}
            aria-pressed={picked.key === k.key}
            onClick={() => {
              setPicked(k)
            }}
          >
            {k.label}{' '}
            <b>
              {weeks.reduce((n, w) => n + w[k.key], 0).toLocaleString('ru-RU')}
            </b>
          </button>
        ))}
      </div>
      <div
        className="cp-ops__plot"
        role="group"
        aria-label={picked.label + ' по неделям'}
      >
        {weeks.map((w) => {
          const to = new Date(
            Math.min(Date.parse(w.start) + weekMs, Date.parse(end)),
          ).toISOString()
          const period =
            shortDate(w.start) +
            ' – ' +
            shortDate(new Date(Date.parse(to) - 1).toISOString())
          return (
            <Link
              key={w.start}
              aria-label={
                period +
                ', ' +
                picked.label +
                ', событий ' +
                String(w[picked.key])
              }
              title={period + ' · событий ' + String(w[picked.key])}
              to={link(routePaths.projectTimeline, {
                from: w.start,
                to,
                object_kind: picked.filter,
              })}
            >
              <div className="cp-ops__track">
                <b>{w[picked.key]}</b>
                <span
                  style={{ height: String((w[picked.key] / max) * 78) + '%' }}
                />
              </div>
              <small>{shortDate(w.start)}</small>
            </Link>
          )
        })}
      </div>
      {picked.key === 'documents' && (
        <p className="cp-ops__note">
          Здесь учитываются версии с известным временем изменения. Доступные
          файлы и страницы Confluence перечислены в документах проекта.
        </p>
      )}
      <p className="cp-ops__note">
        Число событий за неделю с понедельника, UTC. Выберите столбец, чтобы
        открыть записи за эти даты.
      </p>
    </>
  )
}

function RunOutcomes({
  data,
  link,
}: {
  data: ProjectTimelinePageData
  link: ScopeLink
}) {
  const weeks = data.activity
  if (!weeks?.every((w) => w.finished_runs !== undefined)) return null
  const counts = new Map<string, number>()
  for (const week of weeks)
    for (const [kind, n] of Object.entries(week.finished_runs ?? {}))
      counts.set(kind, (counts.get(kind) ?? 0) + n)
  const success = counts.get('success') ?? 0
  const failed = counts.get('failed') ?? 0
  const finished = [...counts.values()].reduce((acc, n) => acc + n, 0)
  return (
    <section className="cp-ops__panel">
      <h2>Исходы сборок за период</h2>
      {finished > 0 ? (
        <>
          <p>
            Окончательный исход каждого завершённого запуска CI. Повторные
            попытки заданий остаются в карточке сборки.
          </p>
          <dl className="cp-ops__facts">
            <div>
              <dt>Успешно</dt>
              <dd>{success}</dd>
            </div>
            <div>
              <dt>С ошибкой</dt>
              <dd>{failed}</dd>
            </div>
            {finished > success + failed && (
              <div>
                <dt>Другой исход</dt>
                <dd>{finished - success - failed}</dd>
              </div>
            )}
          </dl>
          {data.latest_failed_pipeline && (
            <Link
              className="cp-ops__more"
              to={link(
                generatePath(routePaths.pipeline, {
                  pipelineId: data.latest_failed_pipeline.id,
                }),
              )}
            >
              Разобрать последнюю неудачную сборку{' '}
              {data.latest_failed_pipeline.display_key} →
            </Link>
          )}
        </>
      ) : (
        <p>
          За выбранный период не получено событий завершения доступных запусков
          CI.
        </p>
      )}
    </section>
  )
}

function PipelineCard({
  api,
  id,
  label,
  link,
}: {
  api: ApiClient
  id: string
  label: string
  link: ScopeLink
}) {
  const query = useQuery(getPipeline(api, id))
  const p = query.isError ? undefined : query.data
  const lines = p?.coverage?.line
  return (
    <section className="cp-ops__panel">
      <h2>Последний запуск CI</h2>
      <Link
        className="cp-ops__headline"
        to={link(generatePath(routePaths.pipeline, { pipelineId: id }))}
      >
        Сборка {label} →
      </Link>
      {p ? (
        <>
          <p>
            {contractLabel(contractLabels.ciOutcome, p.outcome)} · {p.ref_name}
            {p.finished_at && ' · ' + shortDate(p.finished_at)}
          </p>
          {p.tests.passed !== null ? (
            <dl className="cp-ops__facts">
              <div>
                <dt>Тестов прошло</dt>
                <dd>{p.tests.passed}</dd>
              </div>
              {p.tests.failed !== null && (
                <div>
                  <dt>Упало</dt>
                  <dd>{p.tests.failed}</dd>
                </div>
              )}
              {p.tests.error !== null && p.tests.error > 0 && (
                <div>
                  <dt>С ошибкой</dt>
                  <dd>{p.tests.error}</dd>
                </div>
              )}
              {p.tests.skipped !== null && p.tests.skipped > 0 && (
                <div>
                  <dt>Пропущено</dt>
                  <dd>{p.tests.skipped}</dd>
                </div>
              )}
              {lines?.numerator != null && lines.denominator != null && (
                <div>
                  <dt>Строк покрыто</dt>
                  <dd>
                    {lines.numerator} / {lines.denominator}
                  </dd>
                </div>
              )}
            </dl>
          ) : (
            <p>В этом запуске нет доступного результата тестов JUnit.</p>
          )}
        </>
      ) : (
        <p role="status">
          {query.isError
            ? 'Не удалось прочитать результаты запуска.'
            : 'Загружаем результаты запуска…'}
        </p>
      )}
    </section>
  )
}

export function ProjectActivity({
  api,
  project,
  link,
  canReadCI,
}: {
  api: ApiClient
  project: string
  link: ScopeLink
  canReadCI: boolean
}) {
  const [weeks, setWeeks] = useState(8)
  const period = activityPeriod(weeks, new Date().toISOString().slice(0, 10))
  const query = useQuery(
    listProjectTimeline(api, project, { ...period, limit: 1, activity: true }),
  )
  const data = query.isError ? undefined : query.data
  const last = data?.latest_pipeline
  return (
    <>
      <section className="cp-ops__panel cp-ops__activity">
        <header>
          <div>
            <h2>Активность проекта</h2>
            <p>
              {shortDate(period.from)} –{' '}
              {shortDate(new Date(Date.parse(period.to) - 1).toISOString())}
            </p>
          </div>
          <select
            aria-label="Период активности"
            value={weeks}
            onChange={(e) => {
              setWeeks(Number(e.target.value))
            }}
          >
            <option value={4}>4 недели</option>
            <option value={8}>8 недель</option>
            <option value={12}>12 недель</option>
          </select>
        </header>
        {data?.activity ? (
          <ActivityChart weeks={data.activity} end={period.to} link={link} />
        ) : (
          <p role="status">
            {query.isPending
              ? 'Загружаем события проекта…'
              : 'Не удалось получить динамику за этот период.'}
          </p>
        )}
        {data &&
          (data.access_limited ||
            data.sources?.some(
              (s) =>
                s.completeness !== 'complete' ||
                (s.history_from &&
                  Date.parse(s.history_from) > Date.parse(period.from)),
            )) && (
            <p className="cp-ops__scope">
              В график вошли события из доступной истории источников.
            </p>
          )}
      </section>
      {data && canReadCI && <RunOutcomes data={data} link={link} />}
      {last && canReadCI && (
        <PipelineCard
          api={api}
          id={last.id}
          label={last.display_key ?? last.title ?? 'проекта'}
          link={link}
        />
      )}
    </>
  )
}
