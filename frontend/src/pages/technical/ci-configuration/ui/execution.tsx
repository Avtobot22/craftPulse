import { useVisualMode } from '@/shared/lib/visual-mode'
import { BranchesDown, CircleCheckFill, Cloud, Play } from '@gravity-ui/icons'
import { Button, Icon } from '@gravity-ui/uikit'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { generatePath, Link } from 'react-router'
import { checkExecution, updateCheckExecution } from '@/shared/api'
import type { ApiClient, CheckExecution, CheckAction } from '@/shared/api'
import { routePaths } from '@/shared/config'
import {
  CloudStatus,
  cloudStatuses,
  cloudReasons,
  ErrorState,
  LoadingState,
  StatusTime,
  SectionTitle,
} from '@/shared/ui'

const modes = [
  {
    id: 'cloud',
    label: 'Облако craftPulse',
    icon: Cloud,
    description:
      'Сервер проверяет код в изолированных контейнерах. Профили подбираются по сервисам и языкам.',
  },
  {
    id: 'ci',
    label: 'Свой CI',
    icon: BranchesDown,
    description:
      'Проверки выполняются в GitHub Actions, GitLab CI или Jenkins. Результаты поступают в craftPulse.',
  },
] as const

export function Execution({
  api,
  projectId,
  children,
}: {
  api: ApiClient
  projectId: string
  children: ReactNode
}) {
  const visual = useVisualMode()
  const panel = visual ? 'cp-cloud-panel cp-surface' : 'cp-cloud-panel'
  const client = useQueryClient()
  const options = checkExecution(api, projectId)
  const query = useQuery(options)
  const action = useMutation({
    mutationFn: (command: CheckAction) =>
      updateCheckExecution(api, projectId, command),
    onMutate: () => client.cancelQueries({ queryKey: options.queryKey }),
    onSuccess: (result) => {
      client.setQueryData(options.queryKey, result)
      void client.invalidateQueries({ queryKey: ['check-profiles'] })
    },
    onError: () => {
      void query.refetch()
    },
  })
  if (query.isPending) return <LoadingState />
  if (!query.data)
    return (
      <ErrorState
        reason="Не удалось загрузить режим проверок"
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    )
  const data = query.data
  const waits = data.runs.filter(
    (run) => run.reason === 'poll' && run.status === 'queued',
  )
  const runs = data.runs.filter((run) => !waits.includes(run))
  const unavailable = !data.available
    ? 'Сервер проверок недоступен.'
    : data.repositories === 0
      ? 'Подключите репозиторий GitHub или GitLab к проекту.'
      : ''
  return (
    <>
      <div
        className="cp-check-modes"
        data-visual={visual}
        role="group"
        aria-label="Где запускать проверки"
      >
        {modes.map((mode) => {
          const selected = mode.id === data.mode
          return (
            <button
              key={mode.id}
              type="button"
              className="cp-check-mode"
              aria-pressed={selected}
              aria-label={mode.label}
              disabled={
                action.isPending ||
                (!selected && mode.id === 'cloud' && Boolean(unavailable))
              }
              onClick={() => {
                if (!selected) action.mutate(mode.id)
              }}
            >
              <span className="cp-check-mode__icon">
                <Icon data={mode.icon} size={22} />
              </span>
              <span>
                <strong>{mode.label}</strong>
                <span>{mode.description}</span>
                {mode.id === 'cloud' && unavailable && (
                  <span className="cp-check-mode__warning">{unavailable}</span>
                )}
              </span>
              {selected && <Icon data={CircleCheckFill} size={18} />}
            </button>
          )
        })}
      </div>
      {action.isError && (
        <p role="alert">
          Не удалось применить действие. Проверьте состояние проекта и повторите
          попытку.
        </p>
      )}
      {data.mode === 'ci' ? (
        children
      ) : (
        <>
          {visual && query.isError && (
            <p role="alert">
              Не удалось обновить запуски. Показаны ранее полученные данные.
            </p>
          )}
          <section className={panel}>
            <div className="cp-cloud-panel__header">
              <div>
                <SectionTitle>Автоматические проверки</SectionTitle>
                <p>Репозиториев в проекте · {data.repositories}</p>
              </div>
              <Button
                view="action"
                size="l"
                loading={action.isPending && action.variables === 'run'}
                disabled={
                  Boolean(unavailable) || data.pending || action.isPending
                }
                onClick={() => {
                  action.mutate('run')
                }}
              >
                <Icon data={Play} size={16} />
                {data.pending
                  ? 'Запуск запрошен'
                  : waits.length === data.repositories && waits.length > 0
                    ? 'Поставить в очередь'
                    : 'Запустить сейчас'}
              </Button>
            </div>
            <p>
              При подключении проверяем основную ветку и открытые PR и MR. Затем
              каждые две минуты ищем новые коммиты и запросы на слияние. Ручной
              запуск проверяет основные ветки.
            </p>
            <p>
              Проверяем файлы на выбранном коммите. Поиск секретов не охватывает
              всю историю Git.
            </p>
            {waits.map((run, i) => (
              <p key={i} role="status">
                <strong>{run.repository}</strong> ·{' '}
                {run.detail.replace(/(\d{2}:\d{2}:\d{2}) UTC\./u, '$1.')}
              </p>
            ))}
            {data.pending && (
              <p role="status">
                {waits.length > 0
                  ? 'Запрос сохранён. Повторно нажимать кнопку не нужно.'
                  : 'Получаем последние ревизии. Проверка начнётся автоматически.'}
              </p>
            )}
          </section>
          {data.discovered.length > 0 && (
            <section className={panel + ' cp-cloud-review'}>
              <SectionTitle>Проверьте автоматические настройки</SectionTitle>
              <p>
                Эти настройки уже применены. При необходимости измените их в
                структуре, документации или матрице проверок.
              </p>
              <ul>
                {data.discovered.map((line, i) => (
                  <li key={String(i) + line}>{line}</li>
                ))}
              </ul>
              <div className="cp-cloud-panel__actions">
                <Button
                  view="outlined"
                  disabled={action.isPending}
                  onClick={() => {
                    action.mutate('review')
                  }}
                >
                  Настройки проверены
                </Button>
                <Link to={generatePath(routePaths.checkProfile, { projectId })}>
                  Матрица проверок
                </Link>
                <Link to={routePaths.workspaceStructure}>Структура</Link>
                <Link to={generatePath(routePaths.serviceDocuments)}>
                  Документация
                </Link>
              </div>
            </section>
          )}
          {visual ? (
            <CloudStatus data={data}>
              <RunList runs={runs} />
            </CloudStatus>
          ) : (
            <section className="cp-cloud-panel">
              <SectionTitle>Последние запуски</SectionTitle>
              <RunList runs={runs} />
            </section>
          )}
        </>
      )}
    </>
  )
}

function RunList({ runs }: { runs: CheckExecution['runs'] }) {
  const visual = useVisualMode()
  return runs.length === 0 ? (
    <p>Здесь появятся результаты первой проверки.</p>
  ) : (
    <ul className="cp-cloud-runs">
      {runs.map((run, i) => (
        <li key={run.repository + run.created_at + String(i)}>
          <div>
            <strong>{run.repository}</strong>{' '}
            {run.sha && <code title={run.sha}>{run.sha.slice(0, 8)}</code>}
            <p>
              {cloudReasons.get(run.reason) ?? run.reason} ·{' '}
              <StatusTime value={run.created_at} />
            </p>
            {visual
              ? (run.scanned_services !== undefined ||
                  run.reused_services !== undefined) && (
                  <p>
                    Проверено сервисов · {run.scanned_services ?? 'Нет данных'}{' '}
                    · Использованы готовые отчёты ·{' '}
                    {run.reused_services ?? 'Нет данных'}
                  </p>
                )
              : (run.scanned_services ?? 0) + (run.reused_services ?? 0) >
                  0 && (
                  <p>
                    Проверено сервисов · {run.scanned_services ?? 0} ·
                    Использованы готовые отчёты · {run.reused_services ?? 0}
                  </p>
                )}
            {run.profiles.length > 0 && <p>{run.profiles.join(' · ')}</p>}
            {run.detail && <p>{run.detail}</p>}
          </div>
          <span data-state={run.status}>
            {cloudStatuses.get(run.status) ?? run.status}
          </span>
        </li>
      ))}
    </ul>
  )
}
