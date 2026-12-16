import { useVisualMode } from '@/shared/lib/visual-mode'
import { CodePullRequest } from '@gravity-ui/icons'
import { useState } from 'react'
import { useLocation, useOutletContext, useSearchParams } from 'react-router'
import type { ApiClient } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import {
  periodError,
  readReportParams,
  readTechnicalId,
  reportQuery,
} from '@/shared/config'
import type { TeamReportScope } from '@/shared/config'
import {
  PageHeading,
  InspectionBack,
  EmptyState,
  SectionNavigation,
  SectionTitle,
} from '@/shared/ui'
import {
  queueSearchForUpdate,
  readGroup,
  readQueueHistory,
  readQueuePage,
  readSort,
  writeQueuePage,
} from '../model/queue-search'
import type { WaitGroup } from '../model/queue-search'
import { QueueFilters } from './queue-filters'
import { QueueGroup } from './queue-group'
import { ReviewReport } from './review-report'
import { RetroExperiments } from './retro-experiments'
import type { RetroEvidenceSelection } from './retro-create'
import './merge-request-queue.css'

const groups: readonly WaitGroup[] = ['no_reviewer', 'awaiting_first_response']

export function MergeRequestQueuePage({ api }: { api: ApiClient }) {
  const { project, team, actions } = useOutletContext<
    TeamReportScope & CurrentUser
  >()
  const [search, setSearch] = useSearchParams()
  const [retro, setRetro] = useState<
    RetroEvidenceSelection & { project: string }
  >()
  const visual = useVisualMode()
  const canManageRetro = actions.includes('retro.manage')
  const state: unknown = useLocation().state
  const group = readGroup(search.get('review_wait'))
  const sort = readSort(search.get('sort'))
  const areaId = readTechnicalId(search.get('area_id'))
  const params = readReportParams(search)
  const invalidPeriod = periodError(params)

  // Keep the originating task one history entry behind the queue.
  const fromInspection = Boolean(
    state &&
    typeof state === 'object' &&
    'fromInspection' in state &&
    state.fromInspection === true,
  )
  const inspectionState = state && typeof state === 'object' ? state : {}
  const queueHistory = {
    no_reviewer: readQueueHistory(state, 'no_reviewer'),
    awaiting_first_response: readQueueHistory(state, 'awaiting_first_response'),
  }

  function applyFilters(group: string, nextSort: string) {
    const next = queueSearchForUpdate(search)
    if (group) next.set('review_wait', group)
    else next.delete('review_wait')
    if (nextSort !== '-wait') next.set('sort', nextSort)
    else next.delete('sort')

    if (nextSort !== sort) {
      for (const kind of groups) {
        writeQueuePage(next, kind, '', String(readQueuePage(next, kind).limit))
      }
    }
    setSearch(next, {
      replace: fromInspection,
      state: {
        ...inspectionState,
        queueHistory: nextSort === sort ? queueHistory : undefined,
      },
    })
  }

  return (
    <section className="cp-mr-queue" aria-labelledby="mr-queue-heading">
      <PageHeading
        title="MR и CI"
        icon={CodePullRequest}
        description="Очередь ревью и результаты проверок выбранного проекта."
        id="mr-queue-heading"
        footer={
          <SectionNavigation label="Возврат">
            <InspectionBack outlined />
          </SectionNavigation>
        }
      />
      {!project ? (
        <EmptyState
          reason="selection"
          title="Выберите проект в области просмотра."
        />
      ) : (
        <>
          <QueueFilters
            key={JSON.stringify([project.id, areaId, group, sort])}
            group={group ?? ''}
            sort={sort}
            onApply={applyFilters}
          />
          {groups
            .filter((kind) => !group || kind === group)
            .map((kind) => {
              const { cursor, limit } = readQueuePage(search, kind)
              return (
                <QueueGroup
                  key={kind}
                  api={api}
                  params={{
                    project_id: project.id,
                    ...(areaId ? { area_id: areaId } : {}),
                    state: 'open',
                    review_wait: kind,
                    sort,
                    limit,
                    ...(cursor ? { cursor } : {}),
                  }}
                  previous={cursor ? queueHistory[kind] : []}
                  {...(canManageRetro && {
                    startRetro: (evidence: RetroEvidenceSelection) => {
                      setRetro({ ...evidence, project: project.id })
                    },
                  })}
                  goTo={(nextCursor, previous, nextLimit) => {
                    const next = queueSearchForUpdate(search)
                    writeQueuePage(next, kind, nextCursor, nextLimit)
                    setSearch(next, {
                      replace: fromInspection,
                      state: {
                        ...inspectionState,
                        queueHistory: { ...queueHistory, [kind]: previous },
                      },
                    })
                  }}
                />
              )
            })}
          <RetroExperiments
            key={project.id}
            api={api}
            project={project.id}
            evidence={retro?.project === project.id ? retro : undefined}
            onClearEvidence={() => {
              setRetro(undefined)
            }}
          />
          <section
            className={visual ? 'cp-metric-dashboard' : 'cp-mr-queue__group'}
            aria-labelledby="mr-review-report"
          >
            <SectionTitle id="mr-review-report">
              {visual ? 'Аналитика код-ревью' : 'Полученные ответы на ревью'}
            </SectionTitle>
            {!actions.includes('report.read') ? (
              <EmptyState
                reason="inapplicable"
                title="Отчёт команды недоступен."
              />
            ) : !team ? (
              <EmptyState
                reason="selection"
                title="Выберите команду, чтобы увидеть показатели за период."
              />
            ) : invalidPeriod ? (
              <p role="alert">{invalidPeriod}</p>
            ) : (
              <ReviewReport
                api={api}
                teamId={team.id}
                params={reportQuery(
                  { ...params, taskType: '', size: '', groupBy: '' },
                  project.id,
                )}
              />
            )}
          </section>
        </>
      )}
    </section>
  )
}
