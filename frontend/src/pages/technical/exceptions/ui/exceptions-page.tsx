import { ClockArrowRotateLeft } from '@gravity-ui/icons'
import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { generatePath, useParams, useSearchParams } from 'react-router'
import { exceptionOrigin } from '@/entities/exception'
import { getException, isUnavailableError } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import { routePaths } from '@/shared/config'
import {
  ErrorState,
  InspectionBack,
  LoadingState,
  PageHeading,
  SectionNavigation,
  UnavailableRedirect,
  useInspectionReturn,
} from '@/shared/ui'
import { ExceptionList } from './exception-list'
import { ExceptionHistory } from './exception-history'
import './exceptions.css'

function ExceptionHeading({ footer }: { footer?: ReactNode }) {
  return (
    <PageHeading
      title="История исключений"
      icon={ClockArrowRotateLeft}
      description="Кто и на какой срок принял риск по находке. Журнал включает решения по всем доступным проектам."
      footer={footer}
    />
  )
}

export function ExceptionsPage({ api }: { api: ApiClient }) {
  const { exceptionId } = useParams()
  return (
    <article className="cp-exceptions">
      {exceptionId ? (
        <ExceptionCard
          key={exceptionId}
          api={api}
          id={exceptionId.toLowerCase()}
        />
      ) : (
        <>
          <ExceptionHeading
            footer={
              <SectionNavigation label="Возврат">
                <InspectionBack outlined />
              </SectionNavigation>
            }
          />
          <ExceptionList api={api} />
        </>
      )}
    </article>
  )
}

function ExceptionCard({ api, id }: { api: ApiClient; id: string }) {
  const [search] = useSearchParams()
  const query = useQuery({ ...getException(api, id), refetchOnMount: 'always' })
  const waiting =
    query.isPending || (!query.isFetchedAfterMount && !query.isError)
  const ready = query.isSuccess && !waiting
  useInspectionReturn(ready)
  const origin = ready
    ? exceptionOrigin(
        search,
        query.data.data.current_version.scope.finding_id ??
          search.get('finding_id'),
      )
    : undefined
  if (isUnavailableError(query.error))
    return <UnavailableRedirect error={query.error} />

  return (
    <>
      <ExceptionHeading
        footer={
          <SectionNavigation
            label="Возврат"
            items={
              origin
                ? [{ id: 'finding', label: 'К исходной находке', to: origin }]
                : []
            }
          >
            <InspectionBack
              outlined
              fallbackTo={{
                pathname: generatePath(routePaths.exceptions),
                search: search.toString(),
              }}
            />
          </SectionNavigation>
        }
      />
      {waiting ? (
        <LoadingState />
      ) : query.isError ? (
        <ErrorState
          reason="Не удалось загрузить решение"
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : (
        <ExceptionHistory
          api={api}
          resource={query.data}
          refreshing={query.isFetching}
          asOf={query.dataUpdatedAt}
        />
      )}
    </>
  )
}
