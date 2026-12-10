import { PageHeading } from '@/shared/ui'
import { Folder } from '@gravity-ui/icons'
import { Text } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import {
  Link,
  Navigate,
  useNavigate,
  useOutletContext,
  useParams,
  useSearchParams,
} from 'react-router'
import {
  allConnections,
  ApiError,
  listDocumentationRoots,
  listPersons,
  repositoryAreas,
} from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import { canManageDocumentation } from '@/shared/auth'
import type { CurrentUser } from '@/shared/auth'
import {
  documentationCorpus,
  readTechnicalId,
  routePaths,
} from '@/shared/config'
import {
  DataTable,
  ErrorState,
  LoadingState,
  UnavailableRedirect,
} from '@/shared/ui'
import {
  audienceLabel,
  noOwner,
  profileLabel,
  rootLocation,
  wikiProfile,
} from '../model/root-set'
import { RootEditor } from './root-editor'
import './documentation-roots.css'

export function DocumentationRootsPage({ api }: { api: ApiClient }) {
  const { serviceId } = useParams()
  const id = readTechnicalId(serviceId)
  if (!id) return <Navigate to={routePaths.unavailable} replace />
  return <ServiceRoots key={id} api={api} serviceId={id} />
}

function ServiceRoots({
  api,
  serviceId,
}: {
  api: ApiClient
  serviceId: string
}) {
  const current = useOutletContext<CurrentUser>()
  const [search] = useSearchParams()
  const navigate = useNavigate()
  const query = useQuery({
    ...listDocumentationRoots(api, serviceId),
    refetchOnMount: 'always',
  })
  const canListRepositories = current.actions.includes('org.manage')
  const canListConnections = current.actions.includes('connections.manage')
  const repositories = useQuery({
    ...repositoryAreas(api),
    enabled: query.isSuccess && canListRepositories,
  })
  const connections = useQuery({
    ...allConnections(api),
    enabled: query.isSuccess && canListConnections,
  })
  const wikiAreas = new Map<string, string>()
  if (canListConnections && connections.isSuccess) {
    for (const connection of connections.data) {
      if (connection.status !== 'active') continue
      for (const scope of connection.scopes) {
        if (scope.kind === 'wiki_space' && scope.area_id) {
          const label =
            scope.display_name && scope.display_name !== scope.native_scope_id
              ? scope.display_name
              : connection.name
          wikiAreas.set(scope.area_id, label)
        }
      }
    }
  }
  const repositoryNames = canListRepositories ? repositories.data : undefined
  const persons = useQuery({
    ...listPersons(api, { kind: 'human', limit: 100 }),
    enabled: query.isSuccess && current.actions.includes('accounts.manage'),
  })
  const owners = new Map(
    persons.isSuccess
      ? persons.data.data.map(({ id, display_name }) => [
          id,
          display_name ?? id,
        ])
      : [],
  )
  if (current.user.person_id && current.user.display_name) {
    owners.set(current.user.person_id, current.user.display_name)
  }
  const corpus = documentationCorpus(search, serviceId)
  const serviceName =
    current.areas.services.find(({ id }) => id === serviceId)?.name ?? 'Сервис'

  if (
    query.error instanceof ApiError &&
    ['forbidden', 'not-found'].includes(query.error.kind)
  ) {
    return <UnavailableRedirect error={query.error} />
  }

  const canEdit = canManageDocumentation(current, serviceId)
  const keepDraft =
    canEdit &&
    query.isRefetchError &&
    query.error instanceof ApiError &&
    (query.error.kind === 'network' ||
      (query.error.kind === 'invalid-response' &&
        query.error.status === undefined) ||
      (query.error.status ?? 0) >= 500)
  const roots = query.isSuccess || keepDraft ? query.data : undefined
  const loading =
    query.isPending || (query.isFetching && !query.isFetchedAfterMount)
  return (
    <article className="cp-doc-roots">
      <PageHeading
        title="Корни документации"
        icon={Folder}
        description="Расположение документов, которые CraftPulse проверяет для сервиса."
      />
      <div className="cp-surface cp-detail-panel">
        <Text as="h2" variant="subheader-2">
          {serviceName}
        </Text>
        <Link to={corpus}>К документам сервиса</Link>
      </div>
      {loading && <LoadingState />}
      {query.isError && (
        <ErrorState
          reason={
            keepDraft
              ? 'Не удалось обновить корни документации'
              : 'Не удалось загрузить корни документации'
          }
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      )}
      {!loading &&
        roots &&
        (canEdit ? (
          <RootEditor
            api={api}
            serviceId={serviceId}
            serviceName={serviceName}
            initial={roots}
            repositories={repositoryNames}
            wikiAreas={wikiAreas}
            owners={owners}
            onSaved={() => void navigate(corpus)}
          />
        ) : roots.data.data.length ? (
          <DataTable label="Корни документации сервиса">
            <thead>
              <tr>
                <th scope="col">Корень</th>
                <th scope="col">Источник</th>
                <th scope="col">Профиль</th>
                <th scope="col">Владелец</th>
                <th scope="col">Аудитория</th>
              </tr>
            </thead>
            <tbody>
              {roots.data.data.map((root) => (
                <tr key={root.id}>
                  <th scope="row">{rootLocation(root)}</th>
                  <td>
                    {(root.profile_id === wikiProfile
                      ? wikiAreas.get(root.area_id)
                      : repositoryNames?.get(root.area_id)) ?? root.area_id}
                  </td>
                  <td>{profileLabel(root.profile_id)}</td>
                  <td>
                    {root.owner_person_id
                      ? (owners.get(root.owner_person_id) ??
                        'Владелец назначен')
                      : noOwner}
                  </td>
                  <td>{audienceLabel(root.audience)}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        ) : (
          <p>Корни документации не подключены.</p>
        ))}
    </article>
  )
}
