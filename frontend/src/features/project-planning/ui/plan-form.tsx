import {
  Alert,
  Button,
  Checkbox,
  Select,
  Text,
  TextInput,
} from '@gravity-ui/uikit'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import type { SubmitEvent } from 'react'
import type { ApiClient } from '@/shared/api'
import {
  planningFailure,
  readComparison,
  readPlanningItem,
} from '../api/planning'
import type { PlanInput, PlanningData } from '../api/planning'
import { Comparison, taskLabel } from './plan-comparison'
import { SingleSelect } from '@/shared/ui'

type TaskChoice = PlanInput['tasks'][number]

const priorities = [
  { value: 'high', content: 'Высокий' },
  { value: 'normal', content: 'Обычный' },
  { value: 'low', content: 'Низкий' },
]

export function PlanForm({
  api,
  projectId,
  data,
  onSaved,
}: {
  api: ApiClient
  projectId: string
  data: PlanningData
  onSaved: () => void
}) {
  const [title, setTitle] = useState('')
  const [goal, setGoal] = useState('')
  const [slots, setSlots] = useState('2')
  const [choices, setChoices] = useState<TaskChoice[]>([])
  const [edges, setEdges] = useState<NonNullable<PlanInput['dependencies']>>([])
  const [notice, setNotice] = useState('')
  const tasks = new Map(data.tasks.map((task) => [task.id, task]))
  const selected = choices.map((task) => task.task_id)
  const taskOptions = data.tasks.map((task) => ({
    value: task.id,
    content: taskLabel(task),
  }))
  const preview = useMutation({
    mutationFn: async (input: PlanInput) => ({
      comparison: (
        await api.previewProjectPlanning(projectId, input, readComparison)
      ).data,
      input,
      id: crypto.randomUUID(),
    }),
  })
  const save = useMutation({
    mutationFn: async ({ input, id }: { input: PlanInput; id: string }) =>
      (await api.saveProjectPlanning(projectId, id, input, readPlanningItem))
        .data,
    onSuccess: () => {
      setNotice('Варианты сохранены.')
      setTitle('')
      setGoal('')
      setChoices([])
      setEdges([])
      preview.reset()
      onSaved()
    },
  })
  const proposed = preview.data
  const mutationError = preview.error ?? save.error
  const working = save.isPending || preview.isPending
  const canSubmit =
    title.trim() &&
    selected.length >= 2 &&
    Number(slots) >= 1 &&
    Number(slots) <= selected.length
  const goalAvailable = Boolean(data.sprint?.goal?.trim() ?? goal.trim())

  function edit(update: () => void) {
    preview.reset()
    save.reset()
    setNotice('')
    update()
  }

  function updateChoice(choice: TaskChoice) {
    edit(() => {
      setChoices((current) =>
        current.map((row) => (row.task_id === choice.task_id ? choice : row)),
      )
    })
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSubmit || working) return
    save.reset()
    setNotice('')
    preview.mutate({
      title: title.trim(),
      slots: Number(slots),
      tasks: choices.map((choice) => ({
        ...choice,
        goal_aligned: goalAvailable && choice.goal_aligned,
      })),
      dependencies: edges,
      ...(goal.trim() && !data.sprint?.goal ? { goal: goal.trim() } : {}),
      ...(data.sprint ? { sprint_id: data.sprint.id } : {}),
    })
  }

  return (
    <form className="project-planning__body" onSubmit={submit}>
      <fieldset
        disabled={working}
        className="project-planning__body project-planning__fieldset"
      >
        <legend>Новый набор вариантов</legend>
        <label className="project-planning__field">
          Вопрос для решения
          <TextInput
            value={title}
            onUpdate={(value) => {
              edit(() => {
                setTitle(value)
              })
            }}
            placeholder="Что взять в ближайший план?"
            controlProps={{ maxLength: 160, required: true }}
          />
        </label>
        {data.sprint?.goal ? (
          <Text as="p">Цель спринта — {data.sprint.goal}</Text>
        ) : (
          <label className="project-planning__field">
            Цель плана, если известна
            <TextInput
              value={goal}
              onUpdate={(value) => {
                edit(() => {
                  setGoal(value)
                })
              }}
              controlProps={{ maxLength: 500 }}
            />
          </label>
        )}
        <div className="project-planning__field">
          <span>Задачи для сравнения · до 12</span>
          <Select
            multiple
            filterable
            width="max"
            placeholder="Выберите задачи"
            aria-label="Задачи для сравнения"
            disabled={working}
            options={taskOptions}
            value={selected}
            onUpdate={(ids) => {
              if (ids.length > 12) return
              edit(() => {
                setChoices(
                  ids.map(
                    (id) =>
                      choices.find((choice) => choice.task_id === id) ?? {
                        task_id: id,
                        goal_aligned: false,
                      },
                  ),
                )
                setEdges(
                  edges.filter(
                    (edge) =>
                      ids.includes(edge.task_id) &&
                      ids.includes(edge.prerequisite_id),
                  ),
                )
              })
            }}
          />
          {data.tasksTruncated && (
            <Text as="p" color="secondary">
              Показаны задачи из последних 100 обновлённых записей проекта. Для
              другого набора выберите спринт.
            </Text>
          )}
        </div>
        {choices.length > 0 && (
          <ul className="project-planning__customizations">
            {choices.map((choice) => {
              const task = tasks.get(choice.task_id)
              if (!task) return null
              return (
                <li key={choice.task_id} className="project-planning__body">
                  <Text as="p" variant="subheader-1">
                    {taskLabel(task)}
                  </Text>
                  {goalAvailable && (
                    <Checkbox
                      checked={choice.goal_aligned}
                      onUpdate={(goal_aligned) => {
                        updateChoice({ ...choice, goal_aligned })
                      }}
                    >
                      Помогает достичь цели
                    </Checkbox>
                  )}
                  <label className="project-planning__field">
                    Приоритет
                    <SingleSelect
                      className="project-planning__control"
                      value={choice.priority ?? ''}
                      onValueChange={(selectedValue) => {
                        const value = selectedValue
                        const priority =
                          value === 'high' ||
                          value === 'normal' ||
                          value === 'low'
                            ? value
                            : undefined
                        updateChoice({
                          task_id: choice.task_id,
                          goal_aligned: choice.goal_aligned,
                          ...(priority ? { priority } : {}),
                        })
                      }}
                      options={[
                        {
                          value: '',
                          content: task.priority
                            ? `Из трекера · ${task.priority}`
                            : 'Не указан',
                        },
                        ...priorities.map((priority) => ({
                          value: priority.value,
                          content: priority.content,
                        })),
                      ]}
                    />
                  </label>
                  {choices.length > 1 && (
                    <div className="project-planning__field">
                      <span>Дополнительные зависимости</span>
                      <Select
                        multiple
                        filterable
                        width="max"
                        placeholder="Выберите задачи, которые нужны раньше"
                        aria-label={`Дополнительные зависимости для ${taskLabel(task)}`}
                        disabled={working}
                        options={taskOptions.filter(
                          (option) =>
                            option.value !== task.id &&
                            selected.includes(option.value),
                        )}
                        value={edges
                          .filter((edge) => edge.task_id === task.id)
                          .map((edge) => edge.prerequisite_id)}
                        onUpdate={(ids) => {
                          edit(() => {
                            setEdges([
                              ...edges.filter(
                                (edge) => edge.task_id !== task.id,
                              ),
                              ...ids.map((id) => ({
                                task_id: task.id,
                                prerequisite_id: id,
                              })),
                            ])
                          })
                        }}
                      />
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        <label className="project-planning__field">
          Сколько задач взять
          <input
            className="project-planning__control"
            type="number"
            min={1}
            max={Math.max(1, selected.length)}
            value={slots}
            onChange={(event) => {
              edit(() => {
                setSlots(event.currentTarget.value)
              })
            }}
          />
        </label>
        <div>
          <Button
            type="submit"
            view="normal"
            disabled={!canSubmit}
            loading={preview.isPending}
          >
            Сравнить варианты
          </Button>
        </div>
      </fieldset>
      {proposed && (
        <>
          <Comparison comparison={proposed.comparison} />
          <div>
            <Button
              view="normal"
              loading={save.isPending}
              onClick={() => {
                save.mutate(proposed)
              }}
            >
              Сохранить варианты
            </Button>
          </div>
        </>
      )}
      {mutationError && (
        <Alert theme="danger" message={planningFailure(mutationError)} />
      )}
      {notice && (
        <Text as="p" role="status">
          {notice}
        </Text>
      )}
    </form>
  )
}
