import { requirementEntry } from './requirement-entry'
import { generatePath, useSearchParams } from 'react-router'
import { ActivityTime } from '@/entities/activity'
import type { components } from '@/shared/api'
import { routePaths, technicalScope } from '@/shared/config'
import {
  JournalList,
  EmptyState,
  InspectionLink,
  SectionCard,
} from '@/shared/ui'

export function RequirementTests({
  taskKey,
  runs,
}: {
  taskKey: string
  runs: components['schemas']['RequirementRun'][]
}) {
  const [params] = useSearchParams()
  const scope = technicalScope(params)
  scope.set('requirement', taskKey)
  return (
    <SectionCard
      titleId="task-requirement-tests"
      title="Какие тесты проверяют требование?"
    >
      {runs.length ? (
        <>
          <p>
            Выберите сборку, чтобы увидеть исходы тестов с отметкой {taskKey},
            конфигурации и попытки. Показаны последние доступные сборки, до 20.
          </p>
          <JournalList
            id="requirement-tests"
            label="Сборки с тестами требования"
            disclosure="Список сборок"
            entries={runs.map((r) => requirementEntry(r, scope))}
          >
            {runs.map((run) => (
              <li key={run.id}>
                <InspectionLink
                  id={'requirement-run-' + run.id}
                  to={{
                    pathname: generatePath(routePaths.pipeline, {
                      pipelineId: run.id,
                    }),
                    search: scope.toString(),
                    hash: '#test-executions',
                  }}
                >
                  {run.ref} ({run.sha.slice(0, 12)})
                  {run.started_at && (
                    <>
                      {', '}
                      <ActivityTime instant={run.started_at} />
                    </>
                  )}
                </InspectionLink>
              </li>
            ))}
          </JournalList>
        </>
      ) : (
        <EmptyState
          title={`В доступных сборках проекта пока нет однозначно связанных выполнений для ${taskKey}.`}
        />
      )}
      <details>
        <summary>Как указать требование в автотесте</summary>
        <p>
          Передайте ключ в свойстве JUnit конкретного теста. Для нескольких
          требований используйте свойство <code>requirements</code> и
          перечислите ключи через запятую.
        </p>
        <pre>
          <code>
            {'<testcase name="example">\n  <properties>\n    <property name="requirement" value="' +
              taskKey +
              '"/>\n  </properties>\n</testcase>'}
          </code>
        </pre>
      </details>
    </SectionCard>
  )
}
