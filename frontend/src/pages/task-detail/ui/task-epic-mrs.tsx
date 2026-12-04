import { generatePath } from 'react-router'
import { routePaths } from '@/shared/config'
import type { TaskDetailSearch } from '@/shared/config'
import { InspectionLink } from '@/shared/ui'
import { basisLabel } from '../model/task-evidence'
import type { EpicMember } from '../model/task-epic'

const gitSha = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u

export function TaskEpicMRs({
  requests,
  scope,
  prefix,
}: {
  requests: EpicMember['merge_requests']
  scope: TaskDetailSearch
  prefix: string
}) {
  const known = requests?.filter(
    ({ object }) => object.kind === 'merge_request',
  )
  if (!known?.length) return null
  return (
    <div className="cp-epic-mrs">
      <span className="cp-epic-meta">Текущие MR задачи</span>
      <ul aria-label="Текущие подтверждённые MR">
        {known.map(({ object, head_sha: head }) => {
          const search = new URLSearchParams({
            ...(scope.team_id ? { team_id: scope.team_id } : {}),
            ...(scope.project_id ? { project_id: scope.project_id } : {}),
            ...(gitSha.test(head) ? { head_sha: head } : {}),
          })
          return (
            <li key={object.id}>
              <InspectionLink
                id={`${prefix}-mr-${object.id}`}
                to={{
                  pathname: generatePath(routePaths.mergeRequestSummary, {
                    mr: object.id,
                  }),
                  search: search.toString(),
                }}
              >
                {basisLabel(object) || 'Открыть MR'}
              </InspectionLink>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
