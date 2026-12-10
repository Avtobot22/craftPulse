import { Clock } from '@gravity-ui/icons'
import { useState } from 'react'
import {
  Navigate,
  useLocation,
  useOutletContext,
  useSearchParams,
} from 'react-router'
import type { ApiClient, Team } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { EmptyState, PageHeading, SectionNavigation } from '@/shared/ui'
import { readTimelineSearch } from '../model/timeline-search'
import { TimelineForm } from './timeline-form'
import { TimelineResults } from './timeline-results'
import './project-timeline-page.css'

export function ProjectTimelinePage({ api }: { api: ApiClient }) {
  const location = useLocation()
  const { pathname, hash } = location
  const state: unknown = location.state
  const [search, setSearch] = useSearchParams()
  const scope = useOutletContext<{
    project?: Team
    actions: CurrentUser['actions']
  }>()
  const [today] = useState(() => new Date().toISOString().slice(0, 10))
  const { params, draft, issue } = readTimelineSearch(search, today)
  const daily =
    search.get('daily') === 'true' && draft.mode === 'day' && !draft.outcome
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

  return (
    <section className="cp-timeline" aria-labelledby="project-timeline-heading">
      <PageHeading
        title={daily ? 'Что обсудить на дейли' : 'Таймлайн проекта'}
        icon={Clock}
        id="project-timeline-heading"
        description={
          daily
            ? 'События, которые требуют внимания команды.'
            : 'История задач, ревью, сборок и документов проекта.'
        }
        footer={
          project && (
            <SectionNavigation
              label="Режим таймлайна"
              items={[
                {
                  id: 'timeline-mode',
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
          <TimelineForm
            key={search.toString()}
            draft={draft}
            issue={issue}
            apply={update}
          />
        </div>
      )}
      {project ? (
        params && (
          <TimelineResults
            key={JSON.stringify([project.id, params, daily])}
            api={api}
            projectId={project.id}
            params={daily ? { ...params, daily: true } : params}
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
