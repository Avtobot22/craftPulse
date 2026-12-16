import { EmptyState, SectionCard } from '@/shared/ui'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import type { ApiClient } from '@/shared/api'
import { listTasks } from '@/shared/api'
import { routePaths } from '@/shared/config'
import { shortDate } from '../model/operations'
import type { ScopeLink } from '../model/operations'

function projectWork(api: ApiClient, project?: string, team?: string) {
  return listTasks(api, {
    ...(project && { project_id: project }),
    ...(team && { team_id: team }),
    work_mix: true,
    limit: 1,
  })
}

export function WorkDistribution({
  api,
  project,
  team,
  link,
}: {
  api: ApiClient
  project?: string | undefined
  team?: string | undefined
  link: ScopeLink
}) {
  const query = useQuery(projectWork(api, project, team))
  const mix = query.isError ? undefined : query.data?.work_mix
  return (
    <SectionCard className="cp-ops__panel" title="Состав работ">
      {mix && mix.total > 0 ? (
        <>
          <p>
            Всего задач в выборке — {mix.total}. Выберите тип, чтобы открыть
            список. Доли рассчитаны на {shortDate(mix.as_of)}
          </p>
          <ul className="cp-ops__mix">
            {mix.types.map((t) => {
              const pct = (t.count / mix.total) * 100
              const title = t.task_type ?? 'Без типа'
              return (
                <li key={JSON.stringify(t.task_type)}>
                  <Link
                    to={link(
                      routePaths.taskList,
                      t.task_type === null
                        ? { untyped: 'true' }
                        : { task_type: t.task_type },
                    )}
                  >
                    <strong>{title}</strong>
                    <span>
                      {t.count} (
                      {pct.toLocaleString('ru-RU', {
                        maximumFractionDigits: 1,
                      })}
                      %)
                    </span>
                    <i
                      aria-hidden="true"
                      style={{ width: String(pct) + '%' }}
                    />
                  </Link>
                </li>
              )
            })}
          </ul>
        </>
      ) : query.isPending || query.isError ? (
        <p>
          {query.isPending
            ? 'Загружаем состав работ…'
            : 'Не удалось получить распределение задач.'}
        </p>
      ) : (
        <EmptyState
          title={
            query.data.empty_reason === 'source_not_configured'
              ? 'К этой области ещё не подключён трекер.'
              : query.data.empty_reason === 'history_not_received'
                ? 'Состав работ появится после первой загрузки задач.'
                : 'В этой области пока нет доступных задач для расчёта.'
          }
        />
      )}
    </SectionCard>
  )
}
