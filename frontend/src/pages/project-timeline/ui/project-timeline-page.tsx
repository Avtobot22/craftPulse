import { useVisualMode } from '@/shared/lib/visual-mode'
import { Clock } from '@gravity-ui/icons'
import { useContext, useState } from 'react'
import { Navigate, useLocation, useOutletContext } from 'react-router'
import type { ApiClient, Team } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import {
  useInspectionSearchParams,
  EmptyState,
  PageHeading,
  SectionNavigation,
} from '@/shared/ui'
import { DisplayTimeFormatter } from '@/shared/lib/display-time-zone'
import { dayMs } from '../model/timeline-clock'
import { actors, objects, readTimelineSearch } from '../model/timeline-search'
import { TimelineForm } from './timeline-form'
import { TimelineResults } from './timeline-results'
import './project-timeline-page.css'

export function ProjectTimelinePage({ api }: { api: ApiClient }) {
  const location = useLocation()
  const { pathname, hash } = location
  const state: unknown = location.state
  const [search, setSearch] = useInspectionSearchParams()
  const scope = useOutletContext<{
    project?: Team
    actions: CurrentUser['actions']
  }>()
  const clock = useContext(DisplayTimeFormatter)
  const [now] = useState(() => new Date())
  const { params, draft, issue, today } = readTimelineSearch(search, now, clock)
  const daily =
    search.get('daily') === 'true' && draft.mode === 'day' && !draft.outcome
  // The daily endpoint accepts at most 24 hours, including on clock-change days.
  const longDay =
    daily && params && Date.parse(params.to) - Date.parse(params.from) > dayMs
  const agenda = useVisualMode() && daily
  const toggle = new URLSearchParams(search)
  toggle.delete('cursor')
  if (daily) toggle.delete('daily')
  else {
    for (const key of ['from', 'to', 'pipeline_outcome']) toggle.delete(key)
    toggle.set('date', draft.mode === 'day' && draft.date ? draft.date : today)
    toggle.set('daily', 'true')
  }
  const project = scope.project

  if (project && !['date', 'from', 'to'].some((key) => search.has(key))) {
    const next = new URLSearchParams(search)
    next.set('date', draft.date)
    return (
      <Navigate
        to={{
          pathname,
          search: next.toString(),
          hash,
        }}
        replace
        state={state}
      />
    )
  }

  function update(values: Record<string, string>) {
    const next = new URLSearchParams(search)
    next.delete('cursor')
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    setSearch(next)
  }

  const form = (
    <TimelineForm
      key={JSON.stringify([
        search.toString(),
        clock?.resolvedOptions().timeZone,
      ])}
      draft={draft}
      issue={issue}
      apply={update}
    />
  )
  return (
    <section className="cp-timeline" aria-labelledby="project-timeline-heading">
      <PageHeading
        title={daily ? 'Что обсудить на дейли' : 'Таймлайн проекта'}
        icon={Clock}
        id="project-timeline-heading"
        description={
          daily
            ? agenda
              ? 'До трёх важных изменений за день. Сначала сбои сборок и изменения плана.'
              : 'События, которые требуют внимания команды.'
            : 'История задач, ревью, сборок и документов проекта.'
        }
        footer={
          project && (
            <SectionNavigation
              label="Режим таймлайна"
              back
              items={[
                {
                  id: 'timeline-mode',
                  inspection: true,
                  label: daily
                    ? 'Все события периода'
                    : 'Что обсудить на дейли',
                  to: { pathname, search: toggle.toString() },
                },
              ]}
            />
          )
        }
      />
      {project && (
        <div>
          {agenda && params && !issue ? (
            <details className="cp-surface cp-agenda-filter">
              <summary>
                <strong>
                  {new Intl.DateTimeFormat('ru-RU', {
                    dateStyle: 'full',
                    timeZone: 'UTC',
                  }).format(new Date(draft.date + 'T00:00:00Z'))}
                </strong>
                <span>
                  {[
                    draft.object && objects[draft.object],
                    draft.actor && actors[draft.actor],
                    draft.revision && 'По ревизии',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                <b>Дата и фильтры</b>
              </summary>
              {form}
            </details>
          ) : (
            form
          )}
        </div>
      )}
      {project && longDay && (
        <p role="status">
          Из-за перевода часов этот день длиннее 24 часов. Вместо сводки
          показаны все события за день.
        </p>
      )}
      {project ? (
        params && (
          <TimelineResults
            key={JSON.stringify([project.id, params, daily])}
            api={api}
            projectId={project.id}
            params={daily && !longDay ? { ...params, daily: true } : params}
            canReadRevision={scope.actions.includes('report.read')}
            canReadCI={scope.actions.includes('ci.read')}
          />
        )
      ) : (
        <EmptyState
          reason="filters"
          title="Выберите проект"
          description="Проект можно выбрать в верхней панели."
        />
      )}
    </section>
  )
}
