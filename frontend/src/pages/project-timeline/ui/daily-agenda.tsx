import { useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { Link, generatePath } from 'react-router'
import { ActivityTime } from '@/entities/activity'
import { listPipelineAttempts } from '@/shared/api'
import type {
  ApiClient,
  TimelineEvent,
  ProjectTimelineParams,
} from '@/shared/api'
import {
  contractLabel,
  contractLabels,
  pipelineCompletionLabels,
  routePaths,
} from '@/shared/config'
import type { TimelineReturn } from '../model/timeline-return'
import { useTimelineReturnPosition } from '../model/use-timeline-return-position'
import { TimelineEventDetails } from './timeline-event-details'
import './daily-agenda.css'

const fields: Record<string, string> = {
  duedate: 'Срок',
  due_date: 'Срок',
  status: 'Статус',
  priority: 'Приоритет',
  sprint: 'Спринт',
  blocked: 'Блокировка',
  flagged: 'Флаг',
}
function topic(e: TimelineEvent) {
  switch (e.event_kind) {
    case 'pipeline_finished':
      if (e.after_value === 'failed' || e.after_value === 'failure')
        return {
          title: 'Сборки с ошибкой',
          ask: 'Кто разберёт сбой и проверит повторный запуск?',
          issue: true,
        }
      if (e.after_value === 'canceled' || e.after_value === 'skipped')
        return {
          title: 'Отменённые и пропущенные сборки',
          ask: 'Какие проверки нужно запустить повторно?',
        }
      if (e.after_value === 'success')
        return {
          title: 'Успешные сборки',
          ask: 'Что можно передать на проверку?',
        }
      return {
        title: 'Завершённые сборки',
        ask: 'Какие результаты нужно уточнить?',
      }
    case 'reviewer_removed':
      return { title: 'Ревьюер снят', ask: 'Кто возьмёт ревью?' }
    case 'link_change':
      return {
        title: 'Изменились связи задач',
        ask: 'Нужно ли поменять порядок работ?',
      }
    case 'reopened':
      return {
        title: 'Повторное открытие',
        ask: 'Что осталось исправить и кто этим займётся?',
      }
    case 'field_change':
      switch (e.field?.toLowerCase() ?? '') {
        case 'blocked':
        case 'flagged':
          return {
            title: 'Изменились отметки о препятствиях',
            ask: 'Какие препятствия остались и чья помощь нужна?',
          }
        case 'status':
          return {
            title: 'Изменились статусы задач',
            ask: 'Кто берёт следующий шаг?',
          }
        default:
          return {
            title: 'Изменился план',
            ask: 'Какие сроки и приоритеты нужно согласовать?',
          }
      }
    default:
      return {
        title: 'Ревью и слияния',
        ask: 'Какие изменения можно продвинуть сегодня?',
      }
  }
}

function change(e: TimelineEvent) {
  if (e.event_kind === 'pipeline_finished') {
    const code = e.after_value === 'failure' ? 'failed' : e.after_value
    return code && Object.hasOwn(pipelineCompletionLabels, code)
      ? contractLabel(pipelineCompletionLabels, code)
      : 'Исход не определён'
  }
  const field = e.field?.toLowerCase()
  const label =
    field && Object.hasOwn(fields, field)
      ? (fields[field] ?? field)
      : contractLabel(contractLabels.eventKind, e.event_kind)
  const before = e.before_account_name ?? e.before_value
  const after = e.after_account_name ?? e.after_value
  if (before && after) return label + ' · ' + before + ' → ' + after
  if (after) return label + ' · ' + after
  if (before) return label + ' · было ' + before
  return label
}

function useFailedJobs(api: ApiClient, events: TimelineEvent[]) {
  const results = useQueries({
    queries: events.map((e) => ({
      ...listPipelineAttempts(api, e.object.id, { limit: 100 }),
      retry: false,
      refetchOnMount: 'always' as const,
    })),
  })
  const jobs = events.map((e, i) => {
    const query = results[i]
    const page =
      query?.isFetchedAfterMount && !query.isError ? query.data : undefined
    const names = new Set(
      page?.data.filter((a) => a.outcome === 'failed').map((a) => a.job_key),
    )
    const note = query?.isError
      ? 'Подробности заданий недоступны.'
      : !page
        ? 'Загружаем задания…'
        : page.next_cursor
          ? 'Показана часть попыток.'
          : !names.size
            ? 'В загруженных попытках задания со сбоем не найдены.'
            : ''
    return { id: e.id, names, note }
  })
  // Identical job names are a lead for discussion, not proof of a shared cause.
  const common =
    jobs.length > 1
      ? [...(jobs[0]?.names ?? [])].filter((name) =>
          jobs.every((job) => job.names.has(name)),
        )
      : []
  return { common, jobs }
}

function jobNames(names: string[]) {
  return (
    names.slice(0, 3).join(', ') +
    (names.length > 3 ? ' и ещё ' + String(names.length - 3) : '')
  )
}

function elapsed(events: TimelineEvent[]) {
  const times = events.map((e) => Date.parse(e.event_time))
  const seconds = Math.floor((Math.max(...times) - Math.min(...times)) / 1000)
  if (!Number.isFinite(seconds) || seconds <= 0) return null
  return [
    [Math.floor(seconds / 3600), 'ч'],
    [Math.floor(seconds / 60) % 60, 'мин'],
    [seconds % 60, 'с'],
  ]
    .filter(([n]) => n)
    .map(([n, u]) => String(n) + ' ' + String(u))
    .join(' ')
}

export function DailyAgenda({
  api,
  events,
  projectId,
  params,
  returnPosition,
  canReadCI,
}: {
  api: ApiClient
  events: TimelineEvent[]
  projectId: string
  params: ProjectTimelineParams
  returnPosition: TimelineReturn
  canReadCI: boolean
}) {
  const [selected, select] = useState(returnPosition?.focusId ?? '')
  useTimelineReturnPosition(returnPosition)
  const { common, jobs } = useFailedJobs(
    api,
    canReadCI && !params.revision_id
      ? events.filter((e) => e.object.kind === 'pipeline' && topic(e).issue)
      : [],
  )
  const topics = new Map<string, TimelineEvent[]>()
  for (const e of events) {
    const key = topic(e).title
    const rows = topics.get(key) ?? []
    rows.push(e)
    topics.set(key, rows)
  }
  return (
    <div
      className="cp-agenda"
      role="list"
      aria-label="Изменения для обсуждения"
    >
      {[...topics].map(([title, rows]) => {
        const first = rows[0]
        if (!first) return null
        const { ask, issue } = topic(first)
        const span = issue && elapsed(rows)
        return (
          <section
            role="listitem"
            key={title}
            className="cp-surface cp-agenda__topic"
            data-issue={issue}
          >
            <header>
              <span>{rows.length}</span>
              <div>
                <h3>{title}</h3>
                {span && (
                  <small>
                    Между первым и последним сбоем в подборке · {span}
                  </small>
                )}
              </div>
            </header>
            <div className="cp-agenda__question">
              {issue && common.length > 0 && (
                <div>
                  Задания с неудачными попытками в каждой из этих сборок ·{' '}
                  <strong>{jobNames(common)}</strong>
                </div>
              )}
              {ask}
            </div>
            {rows.map((e) => {
              const rowId = 'daily-' + e.id
              const opened = selected === rowId
              const pipeline = e.object.kind === 'pipeline'
              const job = jobs.find((j) => j.id === e.id)
              const extra = job
                ? [...job.names].filter((name) => !common.includes(name))
                : []
              const name =
                [e.object.display_key, e.object.title]
                  .filter(Boolean)
                  .join(' ') || (pipeline ? 'Сборка' : 'Изменение')
              return (
                <div key={rowId} className="cp-agenda__row">
                  <div className="cp-agenda__time">
                    <ActivityTime instant={e.event_time} />
                  </div>
                  <div className="cp-agenda__body">
                    <strong>{name}</strong>
                    <div>
                      {change(e)}
                      {e.actor.display_name && ' · ' + e.actor.display_name}
                    </div>
                    {extra.length > 0 && (
                      <small>
                        {common.length ? 'Также со сбоем' : 'Неудачные попытки'}{' '}
                        · {jobNames(extra)}
                      </small>
                    )}
                    {job?.note && <small>{job.note}</small>}
                  </div>
                  <div className="cp-agenda__links">
                    {pipeline && canReadCI && (
                      <Link
                        to={{
                          pathname: generatePath(routePaths.pipeline, {
                            pipelineId: e.object.id,
                          }),
                          search: new URLSearchParams({
                            project_id: projectId,
                          }).toString(),
                        }}
                      >
                        Открыть сборку →
                      </Link>
                    )}
                    <button
                      id={rowId}
                      type="button"
                      aria-expanded={opened}
                      onClick={() => {
                        select(opened ? '' : rowId)
                      }}
                    >
                      {opened ? 'Скрыть подробности' : 'Открыть событие'}
                    </button>
                  </div>
                  {opened && (
                    <TimelineEventDetails
                      id={rowId + '-details'}
                      event={e}
                      rowId={rowId}
                      pageCount={1}
                      projectId={projectId}
                      params={params}
                    />
                  )}
                </div>
              )
            })}
          </section>
        )
      })}
    </div>
  )
}
