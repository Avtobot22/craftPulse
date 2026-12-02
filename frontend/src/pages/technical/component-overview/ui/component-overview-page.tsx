import { Button, Text } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import type { SubmitEvent } from 'react'
import {
  generatePath,
  Link,
  useNavigate,
  useOutletContext,
  useParams,
  useSearchParams,
} from 'react-router'
import {
  isUnavailableError,
  getComponentOverview,
  getCheckProfileOptions,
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
  ErrorState,
  InspectionBack,
  LoadingState,
  UnavailableRedirect,
  useInspectionReturn,
} from '@/shared/ui'
import { OverviewDetails } from './overview-details'
import './component-overview.css'

export function ComponentOverviewPage({ api }: { api: ApiClient }) {
  const { componentId: routeId } = useParams()
  const componentId = readTechnicalId(routeId)
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const current = useOutletContext<CurrentUser>()
  const projectId = readTechnicalId(search.get('project_id'))
  const catalog = useQuery({
    ...listBaselines(api, projectId ?? ''),
    enabled:
      !componentId &&
      projectId !== undefined &&
      current.actions.includes('ci.read'),
    retry: false,
  })
  const legacyOptions = useQuery({
    ...getCheckProfileOptions(api, projectId ?? ''),
    enabled:
      !componentId &&
      projectId !== undefined &&
      current.actions.includes('check_profiles.manage') &&
      catalog.isSuccess &&
      catalog.data.components === undefined,
    retry: false,
  })
  const components = isUnavailableError(catalog.error)
    ? []
    : (catalog.data?.components ?? legacyOptions.data?.components ?? [])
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
    componentId !== undefined &&
    (query.isPending || (query.isFetching && !query.isFetchedAfterMount))
  const ready = query.isSuccess && !waiting
  useInspectionReturn(ready, 'component-overview-heading')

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
      <div>
        <InspectionBack />
      </div>
      {!componentId && (
        <section>
          <h2>Компоненты проекта</h2>
          {projectId ? (
            <ul>
              {components.map(({ id, path_prefix }) => (
                <li key={id}>
                  <Link
                    to={{
                      pathname: generatePath(routePaths.componentOverview, {
                        componentId: id,
                      }),
                      search: baselineContext(search).toString(),
                    }}
                  >
                    {path_prefix || 'Весь репозиторий'}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p>
              Выберите проект в области просмотра, чтобы открыть его компоненты.
            </p>
          )}
          {projectId &&
            components.length === 0 &&
            !catalog.isFetching &&
            !legacyOptions.isFetching && (
              <p>В проекте нет доступных компонентов.</p>
            )}
          <details>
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
        </section>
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
