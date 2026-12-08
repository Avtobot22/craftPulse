import { Alert, Button, Label, Text } from '@gravity-ui/uikit'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import type { SubmitEvent } from 'react'
import type { ApiClient } from '@/shared/api'
import { planningFailure, readPlanningItem } from '../api/planning'
import type {
  DecisionInput,
  PlanOptionKey,
  PlanningItem as Item,
  PlanningMode,
  PlanningOwner,
} from '../api/planning'
import { Comparison, optionNames } from './plan-comparison'
import { SingleSelect } from '@/shared/ui'

const formatDate = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

export function PlanningItem({
  item,
  api,
  projectId,
  mode,
  canManage,
  owners,
  onChanged,
  now,
}: {
  item: Item
  api: ApiClient
  projectId: string
  mode: PlanningMode
  canManage: boolean
  owners: PlanningOwner[]
  onChanged: () => void
  now: number
}) {
  const [ownerId, setOwnerId] = useState('')
  const [deadline, setDeadline] = useState('')
  const [choice, setChoice] = useState<PlanOptionKey>()
  const [showForm, setShowForm] = useState(false)
  const decision = useMutation({
    mutationFn: async (body: DecisionInput) =>
      (
        await api.setProjectPlanningDecision(
          projectId,
          item.id,
          body,
          readPlanningItem,
        )
      ).data,
    onSuccess: () => {
      setShowForm(false)
      onChanged()
    },
  })
  const current = decision.data ?? item
  const date = deadline ? new Date(deadline) : null
  const canOpen = Boolean(
    ownerId && date && Number.isFinite(date.getTime()) && date.getTime() > now,
  )
  const overdue =
    current.state === 'open' &&
    current.deadline &&
    Date.parse(current.deadline) < now
  const status =
    current.state === 'open'
      ? overdue
        ? 'Срок истёк'
        : 'Ждёт решения'
      : current.state === 'decided'
        ? 'Решение принято'
        : current.state === 'draft'
          ? 'Варианты сохранены'
          : 'Статус недоступен'

  function open(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (date && canOpen && !decision.isPending) {
      decision.mutate({ owner_id: ownerId, deadline: date.toISOString() })
    }
  }

  return (
    <article className="project-planning__item project-planning__body">
      <div className="project-planning__item-heading">
        <Text as="h3" variant="subheader-3">
          {current.title}
        </Text>
        <Label
          theme={
            overdue
              ? 'warning'
              : current.state === 'decided'
                ? 'success'
                : 'normal'
          }
        >
          {status}
        </Label>
      </div>
      {current.owner && (
        <Text as="p">Ответственный — {current.owner.name}</Text>
      )}
      {current.deadline && (
        <Text as="p">
          Срок —{' '}
          <time dateTime={current.deadline}>
            {formatDate.format(new Date(current.deadline))}
          </time>
        </Text>
      )}
      {current.chosen && (
        <Text as="p">
          Выбран вариант «{optionNames[current.chosen]}»
          {current.decidedAt && (
            <>
              {' '}
              ·{' '}
              <time dateTime={current.decidedAt}>
                {formatDate.format(new Date(current.decidedAt))}
              </time>
            </>
          )}
        </Text>
      )}
      <details>
        <summary>Посмотреть варианты</summary>
        <Comparison comparison={current.comparison} />
      </details>
      {mode === 'plans' &&
        canManage &&
        current.state === 'draft' &&
        (showForm ? (
          <form onSubmit={open} className="project-planning__body">
            <label className="project-planning__field">
              Ответственный
              <SingleSelect
                className="project-planning__control"
                value={ownerId}
                onValueChange={(value) => {
                  setOwnerId(value)
                }}
                required
                options={[
                  { value: '', content: 'Выберите ответственного' },
                  ...owners.map((owner) => ({
                    value: owner.id,
                    content: owner.name,
                  })),
                ]}
              />
            </label>
            <label className="project-planning__field">
              Срок решения · местное время
              <input
                className="project-planning__control"
                type="datetime-local"
                value={deadline}
                onChange={(event) => {
                  setDeadline(event.currentTarget.value)
                }}
                required
              />
            </label>
            <div className="project-planning__item-heading">
              <Button
                type="submit"
                view="action"
                disabled={!canOpen}
                loading={decision.isPending}
              >
                Поставить в очередь
              </Button>
              <Button
                onClick={() => {
                  setShowForm(false)
                }}
                disabled={decision.isPending}
              >
                Отмена
              </Button>
            </div>
          </form>
        ) : (
          <div>
            <Button
              view="outlined"
              disabled={owners.length === 0}
              onClick={() => {
                setShowForm(true)
              }}
            >
              Передать на решение
            </Button>
          </div>
        ))}
      {mode === 'decisions' && current.canDecide && (
        <form
          className="project-planning__body"
          onSubmit={(event) => {
            event.preventDefault()
            if (choice && !decision.isPending)
              decision.mutate({ option: choice })
          }}
        >
          <label className="project-planning__field">
            Какой вариант принять
            <SingleSelect
              className="project-planning__control"
              value={choice ?? ''}
              onValueChange={(value) => {
                const option = value
                setChoice(
                  option === 'goal_first' || option === 'unblock_first'
                    ? option
                    : undefined,
                )
              }}
              required
              options={[
                { value: '', content: 'Выберите вариант' },
                ...current.comparison.options.map((option) => ({
                  value: option.key,
                  content: optionNames[option.key],
                })),
              ]}
            />
          </label>
          <div>
            <Button
              type="submit"
              view="action"
              disabled={!choice}
              loading={decision.isPending}
            >
              Зафиксировать решение
            </Button>
          </div>
        </form>
      )}
      {decision.error && (
        <Alert theme="danger" message={planningFailure(decision.error)} />
      )}
    </article>
  )
}
