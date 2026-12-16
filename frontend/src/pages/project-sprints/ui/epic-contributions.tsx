import { useLocation } from 'react-router'
import { readTaskReturnFocus } from '@/shared/config'
import type { SprintRow } from '@/shared/api'
import type { TaskDetailSearch } from '@/shared/config'
import {
  DataTable,
  HistoryDisclosure,
  TaskDetailLink,
  SectionCard,
} from '@/shared/ui'

type SprintTask = SprintRow['tasks'][number]
type Epic = NonNullable<SprintTask['epic']>
interface TeamTasks {
  name: string
  tasks: Map<string, SprintTask>
}

export function EpicContributions({
  sprints,
  scope,
}: {
  sprints: SprintRow[]
  scope: TaskDetailSearch
}) {
  const returningFocus = readTaskReturnFocus(useLocation().state)
  const epics = new Map<
    string,
    {
      epic: Epic
      teams: Map<string, TeamTasks>
    }
  >()
  for (const sprint of sprints) {
    for (const task of sprint.tasks) {
      if (!task.epic || task.relation === 'subtask') continue
      const group = epics.get(task.epic.id) ?? {
        epic: task.epic,
        teams: new Map<string, TeamTasks>(),
      }
      const key = sprint.team ?? sprint.board
      const team = group.teams.get(key) ?? {
        name: sprint.teamName ?? sprint.board,
        tasks: new Map<string, SprintTask>(),
      }
      team.tasks.set(task.id, task)
      group.teams.set(key, team)
      epics.set(task.epic.id, group)
    }
  }
  if (!epics.size) return null
  return (
    <SectionCard className="cp-sprints__panel" title="Работа команд по эпикам">
      <DataTable
        label="Задачи спринтов по эпикам"
        bounded
        className="cp-sprints__epic-table"
      >
        <thead>
          <tr>
            <th>Эпик</th>
            <th>Задачи в спринтах команд</th>
          </tr>
        </thead>
        <tbody>
          {[...epics.values()].map(({ epic, teams }) => (
            <tr key={epic.id}>
              <th scope="row">
                <TaskDetailLink
                  taskId={epic.id}
                  params={scope}
                  focusId={'sprint-epic-' + epic.id}
                  preserveHistoryState
                  preserveTableScroll
                  restoreFocusOnReturn
                >
                  {epic.key} {epic.title}
                </TaskDetailLink>
              </th>
              <td>
                {[...teams].map(([key, { name, tasks }]) => (
                  <HistoryDisclosure
                    disclosureId={`sprint-epic-team-${epic.id}-${key}`}
                    initiallyOpen={
                      returningFocus?.startsWith(
                        `sprint-epic-task-${epic.id}-${key}-`,
                      ) ?? false
                    }
                    key={key}
                  >
                    <summary>
                      {name} ({tasks.size})
                    </summary>
                    <ul>
                      {[...tasks.values()].map((task) => (
                        <li key={task.id}>
                          <TaskDetailLink
                            taskId={task.id}
                            params={scope}
                            focusId={`sprint-epic-task-${epic.id}-${key}-${task.id}`}
                            preserveHistoryState
                            preserveTableScroll
                            restoreFocusOnReturn
                          >
                            {task.key} {task.title}
                          </TaskDetailLink>
                        </li>
                      ))}
                    </ul>
                  </HistoryDisclosure>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </SectionCard>
  )
}
