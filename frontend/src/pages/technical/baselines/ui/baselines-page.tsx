import { PageHeading, EmptyState } from '@/shared/ui'
import { CodeFork } from '@gravity-ui/icons'
import { Button } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import type { ComponentProps, ReactNode } from 'react'
import {
  generatePath,
  useOutletContext,
  useParams,
  useSearchParams,
} from 'react-router'
import { ComponentComplexityChart } from '@/entities/component'
import {
  getCheckProfileOptions,
  isUnavailableError,
  listBaselines,
} from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import {
  baselineContext,
  readTechnicalId,
  routePaths,
  technicalScope,
} from '@/shared/config'
import {
  ErrorState,
  InspectionBack,
  LoadingState,
  SectionNavigation,
  UnavailableRedirect,
  useInspectionReturn,
} from '@/shared/ui'
import { BaselineMatrix, BaselineReport } from './baseline-matrix'
import './baselines.css'

type HeadingSlots = Pick<ComponentProps<typeof PageHeading>, 'actions'> &
  Pick<ComponentProps<typeof SectionNavigation>, 'items'>

export function BaselinesPage({ api }: { api: ApiClient }) {
  const route = useParams()
  const [search] = useSearchParams()
  const { actions, areas } = useOutletContext<CurrentUser>()
  const projectId = readTechnicalId(route.projectId ?? search.get('project_id'))
  const context = baselineContext(search)
  const matrixPath = generatePath(routePaths.baselines, {
    projectId: projectId ?? null,
  })
  const reportId = readTechnicalId(route.reportId)
  const invalidReport = route.reportId !== undefined && !reportId
  if (projectId) context.set('project_id', projectId)
  else context.delete('project_id')

  const renderHeading = ({ actions, items }: HeadingSlots = {}) => (
    <PageHeading
      title={
        route.reportId === undefined ? 'Базовые линии' : 'Отчёт базовой линии'
      }
      icon={CodeFork}
      description={
        route.reportId
          ? 'Результаты проверки, закреплённые как точка сравнения.'
          : 'Результаты проверок, с которыми сравниваются изменения проекта.'
      }
      id="baselines-heading"
      actions={actions}
      footer={
        <SectionNavigation label="Проверки и сводка MR" items={items ?? []}>
          <InspectionBack
            outlined
            {...(route.reportId !== undefined
              ? {
                  fallbackTo: {
                    pathname: matrixPath,
                    search: context.toString(),
                  },
                }
              : {})}
          />
        </SectionNavigation>
      }
    />
  )

  return (
    <article className="cp-baselines">
      {(!projectId || invalidReport) && renderHeading()}
      {invalidReport ? (
        <p role="alert">Некорректный ID отчёта.</p>
      ) : projectId ? (
        <BaselineContent
          key={JSON.stringify([projectId, reportId])}
          api={api}
          projectId={projectId}
          reportId={reportId}
          context={context}
          actions={actions}
          renderHeading={renderHeading}
        />
      ) : (
        <>
          {route.projectId && <p role="alert">Некорректный ID проекта.</p>}
          <EmptyState
            reason="selection"
            title={
              areas.projects.some(({ status }) => status === 'active')
                ? 'Выберите проект в области просмотра справа вверху.'
                : 'Нет доступных проектов.'
            }
          />
        </>
      )}
    </article>
  )
}

function BaselineContent({
  api,
  projectId,
  reportId,
  context,
  actions,
  renderHeading,
}: {
  api: ApiClient
  projectId: string
  reportId: string | undefined
  context: URLSearchParams
  actions: CurrentUser['actions']
  renderHeading: (slots?: HeadingSlots) => ReactNode
}) {
  const query = useQuery({
    ...listBaselines(api, projectId, {
      includeComponentComplexity:
        reportId === undefined && actions.includes('findings.read'),
    }),
    refetchOnMount: 'always',
  })
  const options = useQuery({
    ...getCheckProfileOptions(api, projectId),
    enabled:
      actions.includes('check_profiles.manage') &&
      query.isSuccess &&
      query.data.components === undefined,
    retry: false,
  })
  const waiting = !query.isFetchedAfterMount && !query.isError
  const ready = query.isSuccess && !waiting
  useInspectionReturn(ready)

  if (waiting || query.isPending)
    return (
      <>
        {renderHeading()}
        <LoadingState />
      </>
    )
  if (query.isError) {
    if (isUnavailableError(query.error))
      return <UnavailableRedirect error={query.error} />
    return (
      <>
        {renderHeading()}
        <ErrorState
          reason="Не удалось загрузить базовые линии"
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      </>
    )
  }
  const components = new Map(
    (query.data.components ?? options.data?.components ?? []).map(
      ({ id, path_prefix }) => [id, path_prefix],
    ),
  )
  const rowsWithPaths = query.data.data.map((row) => {
    const path = row.component_path_prefix ?? components.get(row.component_id)
    return path === undefined ? row : { ...row, component_path_prefix: path }
  })

  if (reportId) {
    const rows = rowsWithPaths.filter(({ report_id }) => report_id === reportId)
    return (
      <>
        {renderHeading()}
        {rows.length ? (
          <BaselineReport reportId={reportId} rows={rows} />
        ) : (
          <EmptyState
            reason="inapplicable"
            title="Отчёт базовой линии недоступен."
          />
        )}
      </>
    )
  }

  const scope = technicalScope(context)
  const mr = context.get('mr_id')
  const summary = new URLSearchParams(scope)
  for (const key of ['revision_no', 'head_sha']) {
    const value = context.get(key)
    if (value) summary.set(key, value)
  }
  const navigation = [
    ...(actions.includes('check_profiles.manage')
      ? [
          {
            id: 'baseline-profile',
            label: 'Матрица проверок',
            to: {
              pathname: generatePath(routePaths.checkProfile, { projectId }),
              search: scope.toString(),
            },
            inspection: true,
          },
          {
            id: 'baseline-setup',
            label: 'Настройка шага CI',
            to: {
              pathname: generatePath(routePaths.ciConfiguration, { projectId }),
              search: scope.toString(),
            },
            inspection: true,
          },
        ]
      : []),
    ...(actions.includes('mr.read')
      ? [
          {
            id: 'baseline-summary',
            label: mr ? 'Открыть сводку MR' : 'Выбрать MR для просмотра сводки',
            to: {
              pathname: mr
                ? generatePath(routePaths.mergeRequestSummary, { mr })
                : routePaths.mergeRequestQueue,
              search: (mr ? summary : scope).toString(),
            },
            inspection: true,
          },
        ]
      : []),
  ]

  return (
    <>
      {renderHeading({
        actions: (
          <Button
            size="xl"
            aria-disabled={query.isFetching}
            onClick={() => {
              if (!query.isFetching) void query.refetch()
            }}
          >
            Обновить
          </Button>
        ),
        items: navigation,
      })}
      <p>
        Базовая линия — последний полный отчёт основной ветки для каждой
        проверки. С ним сравниваются результаты изменений.
      </p>
      <div className="cp-baselines__sr-only" role="status">
        {query.isFetching
          ? 'Обновляются базовые линии'
          : 'Базовые линии загружены'}
      </div>
      {query.data.component_complexity !== undefined && (
        <ComponentComplexityChart
          rows={query.data.component_complexity}
          context={scope}
        />
      )}
      <BaselineMatrix
        rows={rowsWithPaths}
        projectId={projectId}
        context={context}
        canReadFindings={actions.includes('findings.read')}
      />
    </>
  )
}
