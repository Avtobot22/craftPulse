import { PageHeading } from '@/shared/ui'
import { ListCheck } from '@gravity-ui/icons'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import {
  InspectionReturn,
  isRevisionAccessDenied,
  MetricTime,
  metricDetailsLink,
  metricTitle,
  reportHistoryDepth,
  useMetricInspection,
  useMetricRevision,
} from '@/entities/metric'
import type { ApiClient } from '@/shared/api'
import {
  SingleSelect,
  ErrorState,
  LoadingState,
  SectionNavigation,
  UnavailableRedirect,
} from '@/shared/ui'
import { parseRole } from '@/shared/api'
import { roleLabels } from '../model/cohort-roles'
import { CohortResults } from './cohort-results'
import './metric-cohort-page.css'

export function MetricCohortPage({ api }: { api: ApiClient }) {
  const selection = useMetricInspection()
  const location = useLocation()
  const navigate = useNavigate()
  const navigationState: unknown = location.state
  const depth = reportHistoryDepth(navigationState)
  const [, setSearch] = useSearchParams()
  const revision = useMetricRevision(api, selection.revisionId)
  const data = revision.isError ? undefined : revision.data
  const definition = data?.definitions.find(
    ({ metric_id }) => metric_id === selection.metricId,
  )

  if (isRevisionAccessDenied(revision.error))
    return <UnavailableRedirect error={revision.error} />

  return (
    <section className="cp-cohort">
      <PageHeading
        title="Когорта точки"
        icon={ListCheck}
        description="Задачи и события, которые вошли в выбранную точку отчёта."
        footer={
          <SectionNavigation
            label="Навигация по показателю"
            items={[
              {
                id: 'passport',
                label: 'Паспорт показателя',
                ...(depth > 1
                  ? { onSelect: () => void navigate(-1) }
                  : {
                      to: metricDetailsLink(selection, 'metricPassport'),
                      state: depth
                        ? {
                            reportHistoryDepth: depth + 1,
                            cohortRevision: selection.revisionId,
                          }
                        : undefined,
                    }),
              },
            ]}
          >
            <InspectionReturn selection={selection} outlined />
          </SectionNavigation>
        }
      />
      {!selection.validPoint ? (
        <p role="alert">Укажите дату начала точки.</p>
      ) : revision.isPending ? (
        <LoadingState />
      ) : revision.isError ? (
        <ErrorState
          reason="Не удалось загрузить ревизию"
          onRetry={() => void revision.refetch()}
          retrying={revision.isFetching}
        />
      ) : (
        data && (
          <>
            <div className="cp-surface cp-cohort__context">
              <h2>{metricTitle(selection.metricId, definition?.name)}</h2>
              <dl>
                <div>
                  <dt>Начало точки</dt>
                  <dd>
                    <MetricTime
                      value={selection.point}
                      timeZone={data.timezone}
                    />
                  </dd>
                </div>
                <div>
                  <dt>Ревизия</dt>
                  <dd>{data.revision_no}</dd>
                </div>
              </dl>
            </div>
            {data.loading && (
              <p role="status">Данные ревизии ещё загружаются.</p>
            )}
            {data.published_at ? (
              <>
                <CohortResults
                  key={JSON.stringify([
                    data.id,
                    selection.metricId,
                    selection.point,
                    selection.search.toString(),
                  ])}
                  api={api}
                  selection={selection}
                  revision={data}
                  filters={
                    <label className="cp-cohort__filter">
                      Роль в формуле
                      <SingleSelect
                        value={parseRole(selection.search.get('role')) ?? ''}
                        onValueChange={(value) => {
                          const search = new URLSearchParams(selection.search)
                          const role = parseRole(value)
                          if (role) search.set('role', role)
                          else search.delete('role')
                          setSearch(search, {
                            replace: true,
                            state: {
                              ...(navigationState &&
                              typeof navigationState === 'object'
                                ? navigationState
                                : {}),
                              taskReturnFocus: undefined,
                              cohortPagination: undefined,
                            },
                          })
                        }}
                        options={[
                          { value: '', content: 'Все роли' },
                          ...Object.entries(roleLabels).map(
                            ([role, label]) => ({
                              value: role,
                              content: label,
                            }),
                          ),
                        ]}
                      />
                    </label>
                  }
                />
              </>
            ) : (
              !data.loading && <p>Ревизия не опубликована.</p>
            )}
          </>
        )
      )}
    </section>
  )
}
