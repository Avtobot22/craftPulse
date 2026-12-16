import { EmptyState, SectionDivider } from '@/shared/ui'
import { Alert, Button, Spin, Text } from '@gravity-ui/uikit'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useState } from 'react'
import type { ApiClient } from '@/shared/api'
import {
  planningFailure,
  planningQueryKey,
  projectPlanning,
} from '../api/planning'
import type { PlanningMode } from '../api/planning'
import { PlanForm } from './plan-form'
import { PlanningItem } from './planning-item'
import './project-planning.css'

interface Props {
  api: ApiClient
  projectId: string
  sprintId?: string
  mode: PlanningMode
}

export function ProjectPlanning({ api, projectId, sprintId, mode }: Props) {
  const headingId = useId()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now())
    }, 60_000)
    return () => {
      clearInterval(timer)
    }
  }, [])
  const queryClient = useQueryClient()
  const plans = mode === 'plans'
  const result = useQuery(
    projectPlanning(api, projectId, mode, plans ? sprintId : undefined),
  )
  const data =
    result.isFetchedAfterMount && !result.isError ? result.data : undefined
  function refresh() {
    void queryClient.invalidateQueries({
      queryKey: planningQueryKey(projectId),
    })
  }
  return (
    <section
      className="project-planning project-planning__body"
      aria-labelledby={headingId}
    >
      <SectionDivider id={headingId}>
        {plans ? 'Варианты плана' : 'Очередь решений'}
      </SectionDivider>
      {result.isError && (
        <>
          <Alert theme="danger" message={planningFailure(result.error)} />
          <div>
            <Button onClick={refresh}>Повторить загрузку</Button>
          </div>
        </>
      )}
      {!data && !result.isError && (
        <Spin aria-label="Загрузка вариантов плана" />
      )}
      {data && (
        <>
          {plans &&
            data.canManage &&
            (data.tasks.length >= 2 ? (
              <PlanForm
                key={projectId + ':' + (sprintId ?? '')}
                api={api}
                projectId={projectId}
                data={data}
                onSaved={refresh}
              />
            ) : (
              <Text as="p" color="secondary">
                Для сравнения нужны две доступные незавершённые задачи.
              </Text>
            ))}
          {data.items.length > 0 ? (
            data.items.map((item) => (
              <PlanningItem
                key={item.id}
                api={api}
                projectId={projectId}
                item={item}
                mode={mode}
                canManage={data.canManage}
                owners={data.owners}
                onChanged={refresh}
                now={now}
              />
            ))
          ) : (
            <EmptyState
              title={
                plans
                  ? 'Сохранённых вариантов пока нет.'
                  : 'В очереди пока нет вопросов.'
              }
            />
          )}
        </>
      )}
    </section>
  )
}
