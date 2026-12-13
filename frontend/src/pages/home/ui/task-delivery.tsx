import { Button } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import { useId } from 'react'
import { generatePath, Link } from 'react-router'
import { listTasks } from '@/shared/api'
import type { ApiClient, TaskDeliveryPaths } from '@/shared/api'
import {
  contractLabel,
  contractLabels,
  providerLabel,
  routePaths,
} from '@/shared/config'
import { DataTable, EmptyState } from '@/shared/ui'
import { TaskDebt } from './task-debt'
import { operationsLink } from '../model/operations'
import type { ScopeLink } from '../model/operations'

const day = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'medium',
  timeZone: 'UTC',
})

interface Props {
  api: ApiClient
  project: string
  team?: string | undefined
}

export function TaskDelivery({ api, project, team }: Props) {
  const heading = useId()
  const query = useQuery({
    ...listTasks(api, {
      project_id: project,
      ...(team && { team_id: team }),
      delivery_paths: true,
      limit: 1,
    }),
    refetchOnMount: 'always',
  })
  const waiting =
    query.isPending || (query.isFetching && !query.isFetchedAfterMount)
  const page = waiting || query.isError ? undefined : query.data
  const data = page?.delivery_paths
  return (
    <section
      className="cp-ops__panel cp-task-delivery"
      aria-labelledby={heading}
    >
      <h2 id={heading}>Какие задачи дошли до MR и проверки?</h2>
      {waiting ? (
        <p role="status">Загружаем связи задач, MR и сборок…</p>
      ) : query.isError ? (
        <p role="status">
          Не удалось загрузить связи задач.{' '}
          <Button
            view="outlined"
            size="m"
            type="button"
            onClick={() => void query.refetch()}
          >
            Повторить
          </Button>
        </p>
      ) : data?.rows.length ? (
        <>
          <p>
            Задачи, созданные с {day.format(new Date(data.from))} по{' '}
            {day.format(new Date(data.as_of))} (UTC). До {data.sample_limit}{' '}
            задач, сначала подтверждённые цепочки. Проверка относится к текущему
            коммиту MR.
          </p>
          {data.access_limited && (
            <p>
              Права в источниках ограничивают охват. Показаны доступные данные.{' '}
              <Link to={routePaths.sourceLinks}>
                Проверить привязку учётных записей
              </Link>
            </p>
          )}
          {data.scan_limited && (
            <p>Поиск связей ограничен самой недавней частью периода.</p>
          )}
          <TaskDebt data={data} link={operationsLink(project, team)} />
          <DeliveryTable
            rows={data.rows}
            link={operationsLink(project, team)}
          />
        </>
      ) : (
        <EmptyState
          title={
            page?.empty_reason === 'source_not_configured'
              ? 'Подключите трекер, чтобы видеть путь задачи к MR и проверке.'
              : page?.empty_reason === 'history_not_received'
                ? 'Ожидаем первую загрузку задач из трекера.'
                : page?.access_limited || data?.access_limited
                  ? 'Доступ к данным о связях ограничен.'
                  : 'За последние 90 дней нет доступных задач.'
          }
        />
      )}
    </section>
  )
}

function DeliveryTable({
  rows,
  link,
}: {
  rows: TaskDeliveryPaths['rows']
  link: ScopeLink
}) {
  return (
    <DataTable label="Задачи, MR и проверки" bounded>
      <thead>
        <tr>
          <th scope="col">Задача</th>
          <th scope="col">Подтверждённый MR</th>
          <th scope="col">Связанная проверка</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const task = [row.task.display_key, row.task.title]
            .filter(Boolean)
            .join(' · ')
          const mr = [row.mr?.object.display_key, row.mr?.object.title]
            .filter(Boolean)
            .join(' · ')
          return (
            <tr key={row.task.id}>
              <th scope="row">
                <Link
                  to={link(
                    generatePath(routePaths.taskDetail, {
                      taskId: row.task.id,
                    }),
                  )}
                >
                  {task || 'Открыть задачу'}
                </Link>
                <br />
                <small>{providerLabel(row.provider)}</small>
              </th>
              <td>
                {row.mr && row.mr_state === 'confirmed' ? (
                  <Link
                    to={link(
                      generatePath(routePaths.mergeRequestSummary, {
                        mr: row.mr.object.id,
                      }),
                      row.mr.head_sha ? { head_sha: row.mr.head_sha } : {},
                    )}
                  >
                    {mr || 'Открыть MR'}
                  </Link>
                ) : row.mr_state === 'not_confirmed' ? (
                  'Связь с MR не подтверждена'
                ) : (
                  'Данные о MR недоступны'
                )}
              </td>
              <td>
                {row.pipeline && row.ci_state === 'confirmed' ? (
                  <Link
                    to={link(
                      generatePath(routePaths.pipeline, {
                        pipelineId: row.pipeline.object.id,
                      }),
                    )}
                  >
                    {['Сборка', row.pipeline.object.display_key]
                      .filter(Boolean)
                      .join(' ')}{' '}
                    ·{' '}
                    {contractLabel(
                      contractLabels.ciOutcome,
                      row.pipeline.outcome,
                    )}
                  </Link>
                ) : row.ci_state !== 'not_confirmed' ? (
                  'Данные о проверке недоступны'
                ) : row.mr_state === 'confirmed' ? (
                  'Связь с проверкой коммита не подтверждена'
                ) : (
                  'Проверка ожидает подтверждённого MR'
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </DataTable>
  )
}
