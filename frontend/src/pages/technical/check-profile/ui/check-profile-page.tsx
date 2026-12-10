import { useQuery } from '@tanstack/react-query'
import {
  ApiError,
  getCheckProfile,
  getCheckProfileOptions,
  isUnavailableError,
} from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import {
  ErrorState,
  LoadingState,
  UnavailableRedirect,
  useInspectionReturn,
} from '@/shared/ui'
import { MatrixEditor } from './matrix-editor'
import './check-profile.css'

export function CheckProfilePage({
  api,
  projectId,
}: {
  api: ApiClient
  projectId: string
}) {
  const query = useQuery({
    ...getCheckProfile(api, projectId),
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })

  const missing =
    query.error instanceof ApiError && query.error.kind === 'not-found'
  const options = useQuery({
    ...getCheckProfileOptions(api, projectId),
    enabled: missing,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const loading =
    query.isPending ||
    (query.isFetching && !query.isFetchedAfterMount) ||
    (missing && options.isPending)
  const canEdit = query.isSuccess || (missing && options.isSuccess)

  useInspectionReturn(canEdit && !loading)
  if (isUnavailableError(query.error) && !missing)
    return <UnavailableRedirect error={query.error} />
  if (missing && isUnavailableError(options.error))
    return <UnavailableRedirect error={options.error} />

  return (
    <div className="cp-check-matrix">
      {loading ? (
        <LoadingState />
      ) : canEdit ? (
        <MatrixEditor
          api={api}
          projectId={projectId}
          current={query.isSuccess ? query.data : null}
          options={options.data}
        />
      ) : (
        <ErrorState
          reason={
            missing
              ? 'Не удалось загрузить компоненты и профили проверок'
              : 'Не удалось загрузить матрицу проверок'
          }
          onRetry={() => void (missing ? options.refetch() : query.refetch())}
          retrying={query.isFetching || options.isFetching}
        />
      )}
    </div>
  )
}
