import { Label, Text } from '@gravity-ui/uikit'
import { Link } from 'react-router'
import { taskAnalysisLinks } from '@/shared/config'
import type { PlanComparison, PlanningTask } from '../api/planning'

export const optionNames = {
  goal_first: 'Сначала цель и приоритет',
  unblock_first: 'Сначала зависимости',
}

export function taskLabel(task: PlanningTask) {
  return [task.key, task.title].filter(Boolean).join(' · ') || 'Задача'
}

function TaskLink({ task }: { task: PlanningTask }) {
  const priority =
    task.prioritySource === 'manual'
      ? { high: 'Высокий', normal: 'Обычный', low: 'Низкий' }[
          task.priority === 'high' ||
          task.priority === 'normal' ||
          task.priority === 'low'
            ? task.priority
            : 'normal'
        ]
      : task.priority
  return (
    <>
      <Link to={taskAnalysisLinks.taskDetail(task.id)}>{taskLabel(task)}</Link>
      {priority && (
        <span className="project-planning__muted">
          {' '}
          · {priority}
          {task.prioritySource === 'manual' ? ' (вручную)' : ''}
        </span>
      )}
    </>
  )
}

export function Comparison({ comparison }: { comparison: PlanComparison }) {
  const [first, second] = comparison.options
  const same =
    first?.tasks.length === second?.tasks.length &&
    first?.tasks.every((task, i) => task.id === second?.tasks[i]?.id)
  const firstTasks = new Set(first?.tasks.map(({ id }) => id))
  const secondTasks = new Set(second?.tasks.map(({ id }) => id))
  const common = [...firstTasks].filter((id) => secondTasks.has(id)).length
  return (
    <div className="project-planning__body">
      {comparison.sprint && <Text as="p">Спринт {comparison.sprint.name}</Text>}
      {comparison.goal && <Text as="p">Цель — {comparison.goal}</Text>}
      {same && (
        <Text as="p">
          При выбранном составе, приоритетах и зависимостях порядок совпал.
        </Text>
      )}
      {first && second && (
        <p>
          Общих задач: {common} · Добавлено во второй вариант:{' '}
          {secondTasks.size - common} · Исключено из второго:{' '}
          {firstTasks.size - common}
        </p>
      )}
      <div className="project-planning__alternatives">
        {comparison.options.map((option) => (
          <section className="project-planning__option" key={option.key}>
            <Text as="h4" variant="subheader-2">
              {optionNames[option.key]}
            </Text>
            <Text as="p" color="secondary">
              В плане {option.tasks.length} из {comparison.slots}
              {comparison.goal && ` · Для цели ${String(option.goalCount)}`}
            </Text>
            {option.tasks.length > 0 ? (
              <ol>
                {option.tasks.map((task) => (
                  <li key={task.id}>
                    <TaskLink task={task} />
                    {first && second && !same && (
                      <Label
                        size="s"
                        theme={
                          firstTasks.has(task.id) && secondTasks.has(task.id)
                            ? 'normal'
                            : 'info'
                        }
                      >
                        {firstTasks.has(task.id) && secondTasks.has(task.id)
                          ? 'Общая'
                          : option.key === second.key
                            ? 'Добавлена во второй'
                            : 'Только в первом'}
                      </Label>
                    )}
                  </li>
                ))}
              </ol>
            ) : (
              <Text as="p">
                Выбранные задачи пока нельзя поставить в этот вариант.
              </Text>
            )}
            {option.deferred.length > 0 && (
              <>
                <Text as="p" variant="subheader-1">
                  Отложить
                </Text>
                <ul>
                  {option.deferred.map((task) => (
                    <li key={task.id}>
                      <TaskLink task={task} />
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        ))}
      </div>
      {(comparison.dependencies.length > 0 ||
        comparison.unavailable.length > 0) && (
        <details className="project-planning__dependencies">
          <summary>Основания по зависимостям</summary>
          {comparison.dependencies.length > 0 && (
            <ul>
              {comparison.dependencies.map((edge) => (
                <li key={edge.task.id + edge.prerequisite.id}>
                  <TaskLink task={edge.task} /> зависит от{' '}
                  <TaskLink task={edge.prerequisite} />{' '}
                  <Label size="s" theme={edge.satisfied ? 'success' : 'normal'}>
                    {edge.satisfied
                      ? 'Выполнена'
                      : edge.source === 'manual'
                        ? 'Добавлена вручную'
                        : 'Из трекера'}
                  </Label>
                </li>
              ))}
            </ul>
          )}
          {comparison.unavailable.length > 0 && (
            <>
              <Text as="p">
                Задачи с незакрытой зависимостью вне плана, циклом или
                недоступным основанием
              </Text>
              <ul>
                {comparison.unavailable.map((task) => (
                  <li key={task.id}>
                    <TaskLink task={task} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </details>
      )}
    </div>
  )
}
