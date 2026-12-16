import { SectionTitle } from '@/shared/ui'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import { ComponentComplexityChart } from '@/entities/component'
import { listBaselines } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import { technicalScope } from '@/shared/config'

export function ProjectCodeComplexity({
  api,
  project,
}: {
  api: ApiClient
  project: string
}) {
  const [params] = useSearchParams()
  const scope = technicalScope(params)
  scope.set('project_id', project)
  const query = useQuery({
    ...listBaselines(api, project, { includeComponentComplexity: true }),
    refetchOnMount: 'always',
  })
  if (
    query.isError ||
    !query.data ||
    (query.isFetching && !query.isFetchedAfterMount)
  ) {
    return (
      <>
        <SectionTitle>Сложность кода по компонентам</SectionTitle>
        <p role="status">
          {query.isError
            ? 'Не удалось загрузить измерения функций.'
            : 'Загружаем измерения функций…'}
        </p>
      </>
    )
  }
  return (
    <ComponentComplexityChart
      rows={query.data.component_complexity ?? []}
      context={scope}
    />
  )
}
