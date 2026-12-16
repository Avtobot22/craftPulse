import { EmptyState, SectionTitle } from '@/shared/ui'
import { useQuery } from '@tanstack/react-query'
import { FindingRuleBreakdown } from '@/entities/finding'
import { listFindings } from '@/shared/api'
import type { ApiClient } from '@/shared/api'

interface Props {
  api: ApiClient
  project: string
  team?: string | undefined
}
export function ProjectFindingRules({ api, project, team }: Props) {
  const query = useQuery({
    ...listFindings(api, {
      project_id: project,
      include_rule_breakdown: true,
      limit: 1,
    }),
    refetchOnMount: 'always',
  })
  const pending = query.isFetching && !query.isFetchedAfterMount
  const breakdown = !pending && !query.isError && query.data?.rule_breakdown
  const context = new URLSearchParams({ project_id: project })
  if (team) context.set('team_id', team)
  return (
    <section
      className="cp-ops__panel cp-ops__wide"
      aria-label="Замечания по правилам"
    >
      {breakdown ? (
        <FindingRuleBreakdown
          breakdown={breakdown}
          context={context}
          accessLimited={query.data?.access_limited === true}
        />
      ) : (
        <>
          <SectionTitle>Правила с открытыми замечаниями</SectionTitle>
          {pending ? (
            <p role="status">Загружаем замечания…</p>
          ) : (
            <EmptyState title="Сводка правил для этого проекта недоступна." />
          )}
        </>
      )}
    </section>
  )
}
