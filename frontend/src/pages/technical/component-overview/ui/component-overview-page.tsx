import { PageHeading } from '@/shared/ui'
import { Layers } from '@gravity-ui/icons'
import { Button } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import type { SubmitEvent } from 'react'
import {
  generatePath,
  useNavigate,
  useOutletContext,
  useParams,
  useSearchParams,
} from 'react-router'
import {
  isUnavailableError,
  getComponentOverview,
  InvalidResponse,
  listBaselines,
} from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import {
  baselineContext,
  readTechnicalId,
  routePaths,
  technicalIdPattern,
  technicalScope,
} from '@/shared/config'
import {
  EmptyState,
  ErrorState,
  InspectionBack,
  LoadingState,
  SectionNavigation,
  UnavailableRedirect,
  useInspectionReturn,
} from '@/shared/ui'
import { ComponentCatalog } from './component-catalog'
import { OverviewDetails } from './overview-details'
import './component-overview.css'

export function ComponentOverviewPage({ api }: { api: ApiClient }) {
  const { componentId: routeId } = useParams()
  const componentId = readTechnicalId(routeId)
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const current = useOutletContext<CurrentUser>()
  const projectId = readTechnicalId(search.get('project_id'))
  const canList = projectId !== undefined && current.actions.includes('ci.read')
  const query = useQuery({
    ...getComponentOverview(api, componentId ?? ''),
    enabled: componentId !== undefined,
    refetchOnMount: 'always',
    select: (overview) => {
      if (overview.component.id !== componentId) throw new InvalidResponse()
      return overview
    },
  })
  const waiting =
    componentId !== undefined && !query.isFetchedAfterMount && !query.isError
  const ready = query.isSuccess && !waiting
  const missingProfile =
    ready && query.data.facts_reason === 'code_profile_missing'
  const catalog = useQuery({
    ...listBaselines(api, projectId ?? ''),
    enabled: (!componentId || missingProfile) && canList,
    refetchOnMount: 'always',
    retry: false,
  })
  const catalogReady = catalog.isSuccess && catalog.isFetchedAfterMount
  const components = catalogReady ? catalog.data.components : undefined
  const catalogWaiting = canList && !catalog.isFetchedAfterMount
  const codeIds = new Set(
    catalog.data?.data
      .filter(
        (row) =>
          row.analysis_kind === 'code' &&
          row.state === 'ready' &&
          row.report_id,
      )
      .map((row) => row.component_id),
  )
  const codeComponents =
    missingProfile && canList
      ? components?.filter(
          (item) => item.id !== componentId && codeIds.has(item.id),
        )
      : undefined
  useInspectionReturn(componentId ? ready : catalogReady && !catalogWaiting)

  function openComponent(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    const input = new FormData(event.currentTarget).get('component_id')
    const id =
      typeof input === 'string' ? readTechnicalId(input.trim()) : undefined
    if (id)
      void navigate({
        pathname: generatePath(routePaths.componentOverview, {
          componentId: id,
        }),
        search: baselineContext(search).toString(),
      })
  }

  if (!componentId && isUnavailableError(catalog.error))
    return <UnavailableRedirect error={catalog.error} />
  if (isUnavailableError(query.error))
    return <UnavailableRedirect error={query.error} />

  const scope = technicalScope(search)
  const findingsSearch = new URLSearchParams(scope)
  // The overview API has no project filter, so the detail count is component-scoped.
  findingsSearch.delete('project_id')
  if (componentId) findingsSearch.set('component_id', componentId)
  const comparisonSearch = new URLSearchParams(scope)
  for (const key of ['base_sha', 'head_sha', 'analysis_kind']) {
    const value = search.get(key)
    if (value) comparisonSearch.set(key, value)
  }

  return (
    <article className="cp-component-overview">
      <PageHeading
        title="Технический обзор компонента"
        icon={Layers}
        description="Находки, базовые линии и результаты анализа выбранного компонента."
        id="component-overview-heading"
        footer={
          <SectionNavigation
            label="Данные компонента"
            items={
              ready && componentId
                ? [
                    {
                      id: 'component-findings',
                      label: 'Все находки компонента',
                      to: {
                        pathname: routePaths.findings,
                        search: findingsSearch.toString(),
                      },
                      inspection: true,
                    },
                    {
                      id: 'component-comparison',
                      label: 'Причины изменения результата',
                      to: {
                        pathname: generatePath(routePaths.technicalComparison, {
                          componentId,
                        }),
                        search: comparisonSearch.toString(),
                      },
                      inspection: true,
                    },
                    ...(current.actions.includes('check_profiles.manage')
                      ? [
                          {
                            id: 'component-profile',
                            label: 'Матрица проверок',
                            to: {
                              pathname: generatePath(routePaths.checkProfile, {
                                projectId: projectId ?? null,
                              }),
                              search: scope.toString(),
                            },
                            inspection: true,
                          },
                        ]
                      : []),
                    ...(current.actions.includes('ci.read')
                      ? [
                          {
                            id: 'component-baselines',
                            label: 'Базовые линии',
                            to: {
                              pathname: generatePath(routePaths.baselines, {
                                projectId: projectId ?? null,
                              }),
                              search: baselineContext(search).toString(),
                            },
                            inspection: true,
                          },
                        ]
                      : []),
                  ]
                : []
            }
          >
            <InspectionBack
              outlined
              {...(componentId
                ? {
                    fallbackTo: {
                      pathname: generatePath(routePaths.componentOverview),
                      search: baselineContext(search).toString(),
                    },
                  }
                : {})}
            />
          </SectionNavigation>
        }
      />
      {!componentId && (
        <>
          <section className="cp-surface cp-detail-panel cp-component-overview__section">
            <h2>Компоненты проекта</h2>
            {!projectId ? (
              <EmptyState
                reason="selection"
                title="Выберите проект в области просмотра, чтобы открыть его компоненты."
              />
            ) : !canList ? (
              <EmptyState title="Каталог компонентов проекта недоступен." />
            ) : catalog.isError ? (
              <ErrorState
                reason="Не удалось загрузить компоненты проекта"
                retrying={catalog.isFetching}
                onRetry={() => void catalog.refetch()}
              />
            ) : catalogWaiting ? (
              <LoadingState />
            ) : !components ? (
              <EmptyState title="Каталог компонентов проекта недоступен." />
            ) : components.length ? (
              <ComponentCatalog
                components={components}
                services={current.areas.services}
                context={baselineContext(search)}
              />
            ) : (
              <EmptyState
                reason="filters"
                title="В проекте нет доступных компонентов."
              />
            )}
          </section>
          <details className="cp-surface cp-detail-panel">
            <summary>Открыть по техническому ID</summary>
            <form
              className="cp-component-overview__selector"
              onSubmit={openComponent}
            >
              {routeId && (
                <p role="alert">Некорректный ID в ссылке на компонент.</p>
              )}
              <label>
                ID компонента
                <input
                  name="component_id"
                  required
                  pattern={technicalIdPattern}
                />
              </label>
              <Button type="submit" size="xl" view="normal">
                Открыть компонент
              </Button>
            </form>
          </details>
        </>
      )}
      {waiting && <LoadingState />}
      {!waiting && query.isError && (
        <ErrorState
          reason="Не удалось загрузить обзор компонента"
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      )}
      {ready && (
        <OverviewDetails
          overview={query.data}
          findingsSearch={findingsSearch}
          current={current}
        />
      )}
      {codeComponents && codeComponents.length > 0 && (
        <section className="cp-surface cp-detail-panel cp-component-overview__section">
          <h2>Компоненты с готовым анализом кода</h2>
          <ComponentCatalog
            components={codeComponents}
            services={current.areas.services}
            context={baselineContext(search)}
          />
        </section>
      )}
    </article>
  )
}
