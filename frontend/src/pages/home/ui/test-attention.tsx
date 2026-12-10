import { EmptyState } from '@/shared/ui'
import { Button } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { generatePath, Link } from 'react-router'
import { getPipeline, getMergeRequest } from '@/shared/api'
import type { ApiClient, components } from '@/shared/api'
import { routePaths } from '@/shared/config'

type Issue = components['schemas']['TestAttention']

function testLink(run: string, caseId: string) {
  return {
    pathname: generatePath(routePaths.pipeline, { pipelineId: run }),
    search: new URLSearchParams({ case_id: caseId }).toString(),
    hash: '#test-executions',
  }
}

function RelatedWork({
  api,
  run,
  canTasks,
}: {
  api: ApiClient
  run: string
  canTasks: boolean
}) {
  const pipeline = useQuery(getPipeline(api, run))
  const mr = pipeline.data?.merge_request_id
  const change = useQuery({
    ...getMergeRequest(api, mr ?? ''),
    enabled: Boolean(mr),
  })
  if (pipeline.isError || change.isError)
    return <EmptyState title="Сведения об изменении недоступны." />
  if (pipeline.isPending || (mr && change.isPending))
    return <p>Ищем изменение сборки…</p>
  if (!mr || !change.data)
    return <EmptyState title="У сборки нет доступной связи с MR." />
  const tasks =
    change.data.links?.filter(
      (link) => link.status === 'confirmed' && link.to.kind === 'task',
    ) ?? []
  return (
    <div>
      <Link to={generatePath(routePaths.mergeRequestSummary, { mr })}>
        {change.data.title ?? 'Открыть изменение'}
      </Link>
      {canTasks &&
        (tasks.length ? (
          <ul>
            {tasks.map(({ to }) => (
              <li key={to.id}>
                <Link
                  to={generatePath(routePaths.taskDetail, { taskId: to.id })}
                >
                  {[to.display_key, to.title].filter(Boolean).join(' · ') ||
                    'Открыть задачу'}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="У изменения нет доступных подтверждённых задач." />
        ))}
    </div>
  )
}

export function TestAttention({
  api,
  items,
  canMR,
  canTasks,
}: {
  api: ApiClient
  items: Issue[]
  canMR: boolean
  canTasks: boolean
}) {
  const [expanded, setExpanded] = useState<string>()
  if (!items.length) return null
  return (
    <section aria-label="Тесты с падениями">
      <h3>Какие тесты требуют разбора</h3>
      <p>
        До десяти кейсов, сначала по числу сборок с падением. Смешанный
        результат означает, что на том же коммите и в той же конфигурации были и
        падение, и успех.
      </p>
      <ul>
        {items.map((row) => (
          <li key={row.case_id}>
            <strong>{row.name}</strong> · {row.repository} · сборок с падением:{' '}
            {row.failed_runs}{' '}
            <Link to={testLink(row.last_failure, row.case_id)}>
              Последнее падение ·{' '}
              {new Date(row.failed_at).toLocaleDateString('ru-RU', {
                timeZone: 'UTC',
              })}
            </Link>
            {row.mixed_failure && row.mixed_pass && (
              <p>
                Смешанный результат ·{' '}
                <Link to={testLink(row.mixed_failure, row.case_id)}>
                  Сборка с падением
                </Link>{' '}
                ·{' '}
                <Link to={testLink(row.mixed_pass, row.case_id)}>
                  Сборка с успехом
                </Link>
              </p>
            )}
            {canMR && (
              <div>
                <Button
                  view="flat"
                  size="m"
                  type="button"
                  aria-expanded={expanded === row.case_id}
                  onClick={() => {
                    setExpanded(
                      expanded === row.case_id ? undefined : row.case_id,
                    )
                  }}
                >
                  Изменение и задачи
                </Button>
                {expanded === row.case_id && (
                  <RelatedWork
                    api={api}
                    run={row.last_failure}
                    canTasks={canTasks}
                  />
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
