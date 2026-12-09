import type { SprintRow } from '@/shared/api'
import { DataTable, TaskDetailLink } from '@/shared/ui'

type Epic = NonNullable<SprintRow['tasks'][number]['epic']>
export function EpicContributions({
  sprints,
  project,
}: {
  sprints: SprintRow[]
  project: string
}) {
  const epics = new Map<
    string,
    { epic: Epic; teams: Map<string, Set<string>> }
  >()
  for (const sprint of sprints) {
    for (const task of sprint.tasks) {
      if (!task.epic || task.relation === 'subtask') continue
      const group = epics.get(task.epic.id) ?? {
        epic: task.epic,
        teams: new Map<string, Set<string>>(),
      }
      const team = sprint.teamName ?? sprint.board
      const ids = group.teams.get(team) ?? new Set<string>()
      ids.add(task.id)
      group.teams.set(team, ids)
      epics.set(task.epic.id, group)
    }
  }
  if (!epics.size) return null
  return (
    <section className="cp-surface cp-sprints__panel">
      <h2>Работа команд по эпикам</h2>
      <DataTable label="Задачи спринтов по эпикам" bounded>
        <thead>
          <tr>
            <th>Эпик</th>
            <th>Задачи в спринтах команд</th>
          </tr>
        </thead>
        <tbody>
          {[...epics.values()].map(({ epic, teams }) => (
            <tr key={epic.id}>
              <th>
                <TaskDetailLink
                  taskId={epic.id}
                  params={{ project_id: project }}
                  focusId={'sprint-epic-' + epic.id}
                  preserveHistoryState
                  preserveTableScroll
                  restoreFocusOnReturn
                >
                  {epic.key} {epic.title}
                </TaskDetailLink>
              </th>
              <td>
                {[...teams].map(([name, ids]) => (
                  <div key={name}>
                    {name} ({ids.size})
                  </div>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </section>
  )
}
