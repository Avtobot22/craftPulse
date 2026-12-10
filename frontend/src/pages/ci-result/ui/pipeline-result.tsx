import { BranchesDown } from '@gravity-ui/icons'
import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { getPipeline, isUnavailableError } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import {
  ErrorState,
  LoadingState,
  PageHeading,
  SectionNavigation,
  UnavailableRedirect,
  EmptyState,
} from '@/shared/ui'
import { isAccessError } from '../model/pipeline'
import type { Pipeline } from '../model/pipeline'
import './pipeline.css'

export function PipelineResult({
  api,
  pipelineId,
  title,
  navigation,
  children,
}: {
  api: ApiClient
  pipelineId: string
  title: string
  navigation: ReactNode
  children: (
    pipeline: Pipeline,
    refresh: () => void,
    refreshing: boolean,
  ) => ReactNode
}) {
  const query = useQuery({
    ...getPipeline(api, pipelineId),
    retry: false,
    refetchOnMount: 'always',
  })
  if (isUnavailableError(query.error))
    return <UnavailableRedirect error={query.error} />
  return (
    <article className="cp-ci-result">
      <PageHeading
        title={title}
        icon={BranchesDown}
        id="pipeline-heading"
        description="Результаты сборки, задания и история повторных запусков."
        footer={
          <SectionNavigation label="Возврат">{navigation}</SectionNavigation>
        }
      />
      {query.isPending ||
      (query.isFetching && !query.isFetchedAfterMount && !query.isError) ? (
        <LoadingState />
      ) : query.isError ? (
        isAccessError(query.error) ? (
          <EmptyState title="Сборка недоступна или ещё не получена." />
        ) : (
          <ErrorState
            reason="Не удалось загрузить сборку"
            retrying={query.isFetching}
            onRetry={() => void query.refetch()}
          />
        )
      ) : (
        children(query.data, () => void query.refetch(), query.isFetching)
      )}
    </article>
  )
}
