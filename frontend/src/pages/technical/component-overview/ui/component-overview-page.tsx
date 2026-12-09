import { Button, Text } from '@gravity-ui/uikit'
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
} from '@/shared/config'
import {
  EmptyState,
  ErrorState,
  InspectionBack,
  LoadingState,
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
  const catalog = useQuery({
    ...listBaselines(api, projectId ?? ''),
    enabled: !componentId && canList,
    refetchOnMount: 'always',
    retry: false,
  })
  const catalogReady = catalog.isSuccess && catalog.isFetchedAfterMount
  const components = catalogReady ? catalog.data.components : undefined
  const catalogWaiting = canList && !catalog.isFetchedAfterMount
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

  return (
    <article className="cp-component-overview">
      <Text
        as="h1"
        id="component-overview-heading"
        tabIndex={-1}
        variant="header-1"
      >
        Технический обзор компонента
      </Text>
      <InspectionBack
        {...(componentId
          ? {
              fallbackTo: {
                pathname: generatePath(routePaths.componentOverview),
                search: baselineContext(search).toString(),
              },
            }
          : {})}
      />
      {!componentId && (
        <>
          <section className="cp-surface cp-detail-panel cp-component-overview__section">
            <h2>Компоненты проекта</h2>
            {!projectId ? (
              <p>
                Выберите проект в области просмотра, чтобы открыть его
                компоненты.
              </p>
            ) : !canList ? (
              <p>Каталог компонентов проекта недоступен.</p>
            ) : catalog.isError ? (
              <ErrorState
                reason="Не удалось загрузить компоненты проекта"
                retrying={catalog.isFetching}
                onRetry={() => void catalog.refetch()}
              />
            ) : catalogWaiting ? (
              <LoadingState />
            ) : !components ? (
              <p>Каталог компонентов проекта недоступен.</p>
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
              <Button type="submit" size="xl" view="action">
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
          search={search}
          current={current}
        />
      )}
    </article>
  )
}
