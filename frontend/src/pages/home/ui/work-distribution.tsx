import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import type { ApiClient, Team } from '@/shared/api'
import { listTasks } from '@/shared/api'
import { routePaths } from '@/shared/config'
import { operationsLink, shortDate } from '../model/operations'
import type { ScopeLink } from '../model/operations'

function projectWork(api: ApiClient, project?: string, team?: string) {
  return listTasks(api, {
    ...(project && { project_id: project }),
    ...(team && { team_id: team }),
    work_mix: true,
    limit: 1,
  })
}

function ProjectRow({ api, project }: { api: ApiClient; project: Team }) {
  const query = useQuery(projectWork(api, project.id))
  const data = query.isError ? undefined : query.data
  const mix = data?.work_mix
  const link = operationsLink(project.id)
  return (
    <tr>
      <th scope="row">
        <Link to={link(routePaths.home)}>{project.name}</Link>
      </th>
      {mix && mix.total > 0 ? (
        <>
          <td>
            <span className="cp-ops__cell-label" aria-hidden="true">
              Всего задач
            </span>
            <Link
              aria-label={'Все задачи проекта ' + project.name}
              to={link(routePaths.taskList)}
            >
              {mix.total}
            </Link>
          </td>
          <td>
            <span className="cp-ops__cell-label" aria-hidden="true">
              В работе и ожидании
            </span>
            {mix.in_progress}
          </td>
          <td>
            <span className="cp-ops__cell-label" aria-hidden="true">
              За целевым сроком
            </span>
            {mix.assessed_targets > 0 ? (
              <Link
                aria-label={'Задачи за сроком в проекте ' + project.name}
                to={link(routePaths.taskList, { over_target: 'true' })}
              >
                {mix.over_target} из {mix.assessed_targets}
              </Link>
            ) : (
              'Сроки не оценены'
            )}
          </td>
        </>
      ) : (
        <td colSpan={3}>
          {query.isPending
            ? 'Загружаем…'
            : query.isError
              ? 'Не удалось получить сводку.'
              : data?.empty_reason === 'source_not_configured'
                ? 'К проекту ещё не подключён трекер.'
                : data?.empty_reason === 'history_not_received'
                  ? 'Ожидаем первую загрузку задач.'
                  : 'Нет доступных задач.'}
        </td>
      )}
    </tr>
  )
}

export function ProjectPortfolio({
  api,
  projects,
}: {
  api: ApiClient
  projects: Team[]
}) {
  const [offset, setOffset] = useState(0)
  const size = 5
  const start = Math.min(
    offset,
    Math.max(0, Math.floor((projects.length - 1) / size) * size),
  )
  return (
    <section className="cp-ops__panel cp-ops__portfolio">
      <h2>Портфель проектов</h2>
      <p>
        Откройте число, чтобы увидеть задачи проекта. В последнем столбце
        показаны превышения среди задач с известным началом работы и заданным
        целевым сроком.
      </p>
      <div className="cp-ops__table">
        <table>
          <thead>
            <tr>
              <th>Проект</th>
              <th>Задач</th>
              <th>В работе и ожидании</th>
              <th>За целевым сроком</th>
            </tr>
          </thead>
          <tbody>
            {projects.slice(start, start + size).map((project) => (
              <ProjectRow key={project.id} api={api} project={project} />
            ))}
          </tbody>
        </table>
      </div>
      {projects.length > size && (
        <div className="cp-ops__series">
          <button
            type="button"
            disabled={start === 0}
            onClick={() => {
              setOffset(start - size)
            }}
          >
            Предыдущие проекты
          </button>
          <button
            type="button"
            disabled={start + size >= projects.length}
            onClick={() => {
              setOffset(start + size)
            }}
          >
            Следующие проекты
          </button>
        </div>
      )}
    </section>
  )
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
    <section className="cp-ops__panel">
      <h2>Состав работ</h2>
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
                      {t.count} ·{' '}
                      {pct.toLocaleString('ru-RU', {
                        maximumFractionDigits: 1,
                      })}
                      %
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
      ) : (
        <p>
          {query.isPending
            ? 'Загружаем состав работ…'
            : query.isError
              ? 'Не удалось получить распределение задач.'
              : query.data.empty_reason === 'source_not_configured'
                ? 'К этой области ещё не подключён трекер.'
                : query.data.empty_reason === 'history_not_received'
                  ? 'Состав работ появится после первой загрузки задач.'
                  : 'В этой области пока нет доступных задач для расчёта.'}
        </p>
      )}
    </section>
  )
}
