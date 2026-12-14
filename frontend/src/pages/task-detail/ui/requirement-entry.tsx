import { generatePath, Link } from 'react-router'
import type { components } from '@/shared/api'
import { routePaths } from '@/shared/config'
import type { JournalEntry } from '@/shared/ui'
export function requirementEntry(
  run: components['schemas']['RequirementRun'],
  scope: URLSearchParams,
): JournalEntry {
  return {
    id: run.id,
    at: run.started_at,
    title: run.sha.slice(0, 12),
    state: run.ref,
    note: (
      <Link
        to={{
          pathname: generatePath(routePaths.pipeline, { pipelineId: run.id }),
          search: scope.toString(),
          hash: '#test-executions',
        }}
      >
        Результаты тестов
      </Link>
    ),
  }
}
