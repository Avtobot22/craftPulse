import { Button } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import { useId } from 'react'
import type { CSSProperties } from 'react'
import { Link } from 'react-router'
import { listTasks } from '@/shared/api'
import type { ApiClient, TaskWorkAging } from '@/shared/api'
import { routePaths, taskAgeBands, taskAgingStages } from '@/shared/config'
import { DataTable, EmptyState, SectionCard } from '@/shared/ui'
import { operationsLink } from '../model/operations'
import type { ScopeLink } from '../model/operations'
import './task-aging.css'

interface Props {
  api: ApiClient
  project?: string | undefined
  team?: string | undefined
}

const snapshotFormat = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'UTC',
})

export function TaskAging({ api, project, team }: Props) {
  const heading = useId()
  const link = operationsLink(project, team)
  const query = useQuery({
    ...listTasks(api, {
      ...(project && { project_id: project }),
      ...(team && { team_id: team }),
      work_aging: true,
      limit: 1,
    }),
    refetchOnMount: 'always',
  })
  const waiting =
    query.isPending || (query.isFetching && !query.isFetchedAfterMount)
  const data = waiting || query.isError ? undefined : query.data
  const aging =
    data?.empty_reason === 'history_not_received' ? undefined : data?.work_aging
  return (
    <SectionCard
      className="cp-ops__panel cp-task-aging"
      titleId={heading}
      title="Какие задачи застряли и где?"
      actions={
        <Link
          to={link(routePaths.taskList, { over_target: 'true', sort: '-age' })}
        >
          Задачи за целевым сроком
        </Link>
      }
    >
      {!aging ? (
        query.isError ? (
          <p role="status">
            Не удалось загрузить возраст задач.{' '}
            <Button
              view="outlined"
              size="m"
              type="button"
              onClick={() => void query.refetch()}
            >
              Повторить
            </Button>
          </p>
        ) : waiting ? (
          <p role="status">Загружаем возраст задач…</p>
        ) : (
          <EmptyState
            title={
              data?.empty_reason === 'source_not_configured'
                ? 'Подключите трекер, чтобы увидеть возраст задач.'
                : data?.empty_reason === 'history_not_received'
                  ? 'Ожидаем первую загрузку задач и истории статусов.'
                  : data?.access_limited
                    ? 'В этой области нет задач с доступным источником.'
                    : 'Данные о возрасте задач недоступны.'
            }
          />
        )
      ) : (
        <>
          <p className="cp-task-aging__legend">
            Возраст считаем от начала текущего эпизода работы. День равен 24
            часам. Снимок{' '}
            <time dateTime={aging.as_of}>
              {snapshotFormat.format(new Date(aging.as_of))}
            </time>
            . Числа открывают список задач.
          </p>
          {data?.access_limited && (
            <p className="cp-task-aging__note">
              Права в источниках могут ограничивать охват. Показаны доступные
              задачи.
            </p>
          )}
          {aging.incomplete_collection && (
            <p className="cp-task-aging__note">
              Полнота сбора подтверждена не для всех доступных источников. Числа
              могут измениться после загрузки истории.
            </p>
          )}
          {aging.in_progress > 0 ? (
            <AgingTable aging={aging} link={link} />
          ) : (
            <EmptyState title="В доступной выборке нет задач на сопоставленных стадиях работы, ожидания и блокировки." />
          )}
          <UnmappedStatuses aging={aging} link={link} />
        </>
      )}
    </SectionCard>
  )
}

function AgingTable({
  aging,
  link,
}: {
  aging: TaskWorkAging
  link: ScopeLink
}) {
  const values = new Map(
    aging.cells.map((cell) => [cell.stage + ':' + cell.band, cell.count]),
  )
  const count = (stage: string, band: string) =>
    values.get(stage + ':' + band) ?? 0
  const maximum = Math.max(
    1,
    ...taskAgingStages.flatMap(([stage]) =>
      taskAgeBands.map(([band]) => count(stage, band)),
    ),
  )
  const path = (filters: Record<string, string>) =>
    link(routePaths.taskList, { ...filters, aging_snapshot: aging.snapshot })
  return (
    <DataTable
      label="Возраст незавершённых задач по стадиям"
      className="cp-task-aging__grid"
    >
      <thead>
        <tr>
          <th scope="col">Стадия</th>
          {taskAgeBands.map(([band, label]) => {
            const total = taskAgingStages.reduce(
              (sum, [stage]) => sum + count(stage, band),
              0,
            )
            return (
              <th scope="col" key={band}>
                {total ? (
                  <Link
                    to={path({ age_band: band })}
                    aria-label={`${label}. Все стадии, задач: ${String(total)}`}
                  >
                    {label}
                  </Link>
                ) : (
                  label
                )}
              </th>
            )
          })}
        </tr>
      </thead>
      <tbody>
        {taskAgingStages.map(([stage, stageLabel]) => (
          <tr key={stage} data-stage={stage}>
            <th scope="row">{stageLabel}</th>
            {taskAgeBands.map(([band, bandLabel]) => {
              const total = count(stage, band)
              return (
                <td key={band}>
                  {total ? (
                    <Link
                      to={path({ aging_stage: stage, age_band: band })}
                      aria-label={`${stageLabel}. ${bandLabel}. Задач: ${String(total)}`}
                      style={
                        {
                          '--cp-aging-weight': `${String(18 + (82 * total) / maximum)}%`,
                        } as CSSProperties
                      }
                    >
                      {total}
                    </Link>
                  ) : (
                    <span>0</span>
                  )}
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </DataTable>
  )
}

function UnmappedStatuses({
  aging,
  link,
}: {
  aging: TaskWorkAging
  link: ScopeLink
}) {
  const total = aging.unmapped_statuses.reduce(
    (sum, status) => sum + status.count,
    0,
  )
  if (!total) return null
  return (
    <details className="cp-task-aging__unmapped">
      <summary>Задач без сопоставленного статуса {total}</summary>
      <p>Для этих задач стадия работы неизвестна.</p>
      <ul>
        {aging.unmapped_statuses.map(({ name, count }) => (
          <li key={name}>
            {name || 'Без названия'} ({count})
          </li>
        ))}
      </ul>
      <Link
        to={link(routePaths.taskList, {
          aging_stage: 'unknown',
          aging_snapshot: aging.snapshot,
        })}
      >
        Открыть задачи с несопоставленными статусами
      </Link>
    </details>
  )
}
