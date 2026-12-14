import { requirementEntry } from './requirement-entry'
import { Button, TextArea } from '@gravity-ui/uikit'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { generatePath, useSearchParams } from 'react-router'
import { ActivityTime, SourceLink } from '@/entities/activity'
import type { ApiClient, components } from '@/shared/api'
import { routePaths, technicalScope } from '@/shared/config'
import {
  EventJournal,
  SingleSelect,
  InspectionLink,
  EmptyState,
} from '@/shared/ui'
import {
  readDemoFeedback,
  releaseReadinessKey,
  taskReleaseReadiness,
} from '../model/task-release-readiness'
import type { DemoVersion } from '../model/task-release-readiness'
import './task-release-readiness.css'

type Schema = components['schemas']

function versionKey({ service_id, environment, revision }: DemoVersion) {
  return `${service_id}/${environment}/${revision}`
}

export function TaskReleaseReadiness({
  api,
  project,
  task,
  taskKey,
}: {
  api: ApiClient
  project: string
  task: string
  taskKey: string | null
}) {
  const [selected, setSelected] = useState<DemoVersion>()
  const [params] = useSearchParams()
  const query = useQuery({
    ...taskReleaseReadiness(api, project, task, selected),
    refetchOnMount: 'always',
    gcTime: 0,
  })
  const current = query.data
  const scope = technicalScope(params)
  if (taskKey) scope.set('requirement', taskKey)
  return (
    <section
      aria-labelledby="task-release-readiness"
      className="task-release-readiness"
    >
      <h2 id="task-release-readiness">Готовность к выпуску</h2>
      {(query.isPending ||
        (query.isFetching && !query.isFetchedAfterMount)) && (
        <p role="status">Загружаем данные о версиях…</p>
      )}
      {query.isError && (
        <div role="alert">
          <EmptyState title="Данные о выбранной версии недоступны." />
          {selected ? (
            <Button
              onClick={() => {
                setSelected(undefined)
              }}
            >
              Последнее демо
            </Button>
          ) : (
            <Button onClick={() => void query.refetch()}>Повторить</Button>
          )}
        </div>
      )}
      {current && query.isFetchedAfterMount && !query.isError && (
        <>
          {current.demo && (current.demo_versions.length > 1 || selected) && (
            <label className="task-release-readiness__version">
              Демо-версия
              <SingleSelect
                value={selected ? versionKey(selected) : ''}
                onValueChange={(value) => {
                  const selection = current.demo_versions.find(
                    (version) => versionKey(version) === value,
                  )
                  setSelected(
                    selection && {
                      service_id: selection.service_id,
                      environment: selection.environment,
                      revision: selection.revision,
                    },
                  )
                }}
                options={[
                  { value: '', content: 'Последнее демо' },
                  ...current.demo_versions.map((version) => ({
                    value: versionKey(version),
                    content: `${version.environment}, ${version.revision.slice(0, 12)}`,
                  })),
                ]}
              />
            </label>
          )}
          <dl className="task-release-readiness__evidence">
            <dt>Демо</dt>
            <dd>
              {current.demo ? (
                <DeploymentEvidence deployment={current.demo} />
              ) : (
                'Доступных подтверждений развёртывания на демо пока нет.'
              )}
            </dd>
            <dt>Автотесты демо-версии</dt>
            <dd>
              {current.tests.length > 0 ? (
                <EventJournal
                  id="release-tests"
                  label="Сборки демо-версии"
                  disclosure="Список результатов"
                  entries={current.tests.map((r) => requirementEntry(r, scope))}
                >
                  <ul>
                    {current.tests.map((run) => (
                      <li key={run.id}>
                        <InspectionLink
                          id={`readiness-run-${run.id}`}
                          to={{
                            pathname: generatePath(routePaths.pipeline, {
                              pipelineId: run.id,
                            }),
                            search: scope.toString(),
                            hash: '#test-executions',
                          }}
                        >
                          Результаты тестов, {run.ref}
                          {run.started_at && (
                            <>
                              {', '}
                              <ActivityTime instant={run.started_at} />
                            </>
                          )}
                        </InspectionLink>
                      </li>
                    ))}
                  </ul>
                </EventJournal>
              ) : current.demo ? (
                'По этому SHA нет доступных выполнений тестов с ключом задачи.'
              ) : (
                'Сопоставление появится после подтверждённого демо-развёртывания.'
              )}
            </dd>
            <dt>Production</dt>
            <dd>
              {current.production ? (
                <>
                  Выпуск подтверждён,{' '}
                  <DeploymentEvidence deployment={current.production} />
                </>
              ) : current.demo ? (
                'Доступных подтверждений выпуска этой версии в production пока нет.'
              ) : (
                'Доступных подтверждений выпуска задачи в production пока нет.'
              )}
            </dd>
          </dl>
          {current.demo && (
            <DemoFeedback
              key={versionKey(current.demo)}
              api={api}
              project={project}
              task={task}
              demo={current.demo}
              rows={current.feedback}
              hasMore={current.feedback_has_more}
              canSubmit={current.can_submit_feedback}
            />
          )}
        </>
      )}
    </section>
  )
}

function DeploymentEvidence({
  deployment,
}: {
  deployment: Schema['TaskReadinessDeployment']
}) {
  return (
    <>
      {deployment.environment}, <code>{deployment.revision}</code>,{' '}
      <ActivityTime instant={deployment.occurred_at} />,{' '}
      <SourceLink url={deployment.source_url}>
        Открыть запись развёртывания
      </SourceLink>
    </>
  )
}

function DemoFeedback({
  api,
  project,
  task,
  demo: { service_id, environment, revision },
  rows,
  hasMore,
  canSubmit,
}: {
  api: ApiClient
  project: string
  task: string
  demo: DemoVersion
  rows: Schema['TaskDemoFeedback'][]
  hasMore: boolean
  canSubmit: boolean
}) {
  const cache = useQueryClient()
  const [draft, setDraft] = useState('')
  const request = useRef<{ body: string; key: string } | undefined>(undefined)
  const save = useMutation({
    mutationFn: ({ body, key }: { body: string; key: string }) =>
      api.createTaskDemoFeedback(
        { project_id: project, task_id: task },
        { service_id, environment, revision, body },
        key,
        readDemoFeedback,
      ),
    onSuccess: async () => {
      setDraft('')
      request.current = undefined
      await cache.invalidateQueries({
        queryKey: releaseReadinessKey(project, task),
      })
    },
  })
  return (
    <section aria-labelledby="task-demo-feedback">
      <h3 id="task-demo-feedback">Отзывы о демо-версии</h3>
      {rows.length === 0 && (
        <EmptyState title="Для этой версии ещё нет отзывов." />
      )}
      {rows.length > 0 && (
        <ul className="task-release-readiness__feedback">
          {rows.map((entry) => (
            <li key={entry.id}>
              {entry.author_name && <>{entry.author_name}, </>}
              <ActivityTime instant={entry.created_at} />
              <p>{entry.body}</p>
            </li>
          ))}
        </ul>
      )}
      {hasMore && <p>Показаны 50 последних отзывов.</p>}
      {canSubmit && (
        <form
          className="task-release-readiness__form"
          onSubmit={(event) => {
            event.preventDefault()
            const body = draft.trim()
            if (!body || save.isPending) return
            if (request.current?.body !== body) {
              request.current = { body, key: crypto.randomUUID() }
            }
            save.mutate(request.current)
          }}
        >
          <label htmlFor="task-demo-feedback-text">
            Отзыв для участников проекта
          </label>
          <TextArea
            id="task-demo-feedback-text"
            value={draft}
            minRows={2}
            maxRows={6}
            controlProps={{ maxLength: 2000, required: true }}
            onUpdate={setDraft}
            disabled={save.isPending}
          />
          {save.isError && (
            <p role="alert">Не удалось сохранить отзыв. Повторите отправку.</p>
          )}
          {save.isSuccess && <p role="status">Отзыв сохранён.</p>}
          <Button
            type="submit"
            view="normal"
            disabled={!draft.trim()}
            loading={save.isPending}
          >
            Сохранить отзыв
          </Button>
        </form>
      )}
    </section>
  )
}
