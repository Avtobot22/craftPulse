import {
  PageHeading,
  EmptyState,
  SectionNavigation,
  SectionTitle,
} from '@/shared/ui'
import { ChartLine } from '@gravity-ui/icons'
import { Button, Card } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import { Link, useLocation, useNavigate } from 'react-router'
import {
  InspectionReturn,
  isRevisionAccessDenied,
  MetricContext,
  MetricValue,
  MetricTime,
  metricDetailsLink,
  metricTitle,
  reportHistoryDepth,
  useMetricInspection,
  useMetricPoint,
  useMetricRevision,
} from '@/entities/metric'
import { RestrictedResults } from '@/entities/result-access'
import {
  findMetricDefinition,
  followUpDays,
  loadRevisionSeries,
} from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import { ErrorState, LoadingState, UnavailableRedirect } from '@/shared/ui'
import { catalogHref, metricFormula } from '../model/definition'
import { RevisionInputs } from './revision-inputs'
import './metric-passport-page.css'

const irreproducibleReasons: Readonly<Record<string, string>> = {
  basis_deleted: 'Основание удалено',
  basis_expired: 'Истёк срок хранения основания',
  definition_retired: 'Определение снято с использования',
}

export function MetricPassportPage({ api }: { api: ApiClient }) {
  const selection = useMetricInspection()
  const location = useLocation()
  const navigate = useNavigate()
  const navigationState: unknown = location.state
  const depth = reportHistoryDepth(navigationState)
  const fromSameCohort =
    depth > 1 &&
    navigationState !== null &&
    typeof navigationState === 'object' &&
    'cohortRevision' in navigationState &&
    navigationState.cohortRevision === selection.revisionId
  const revision = useMetricRevision(api, selection.revisionId)
  const data = revision.isError ? undefined : revision.data
  const point = useMetricPoint(api, selection, data)
  const definitionVersion = point.data?.definitionVersion
  const pinned = data?.definitions.find(
    (entry) =>
      entry.metric_id === selection.metricId &&
      (definitionVersion === undefined ||
        entry.definition_version === definitionVersion),
  )
  const catalog = useQuery({
    queryKey: ['metric-definition', selection.metricId, definitionVersion],
    queryFn: ({ signal }) =>
      findMetricDefinition(api, selection.metricId, definitionVersion, signal),
    enabled: Boolean(data) && !pinned && definitionVersion !== undefined,
  })
  const definition = pinned ?? catalog.data
  const href = definition && catalogHref(definition.catalog_ref)
  const title = metricTitle(selection.metricId, definition?.name)
  const version = definition?.definition_version ?? definitionVersion
  const formula =
    version === undefined
      ? undefined
      : metricFormula(
          selection.metricId,
          version,
          point.data?.estimator ?? selection.estimator,
        )
  const observationDays = definition && followUpDays(definition)
  const latest = useQuery({
    queryKey: ['metric-inspection-latest', data?.series_id, selection.metricId],
    queryFn: ({ signal }) =>
      data &&
      loadRevisionSeries(
        api,
        data.series_id,
        selection.metricId,
        undefined,
        signal,
      ),
    enabled: data?.status === 'superseded',
    gcTime: 0,
  })
  const current =
    !latest.isError &&
    latest.data?.publishedAt &&
    latest.data.revisionId !== selection.revisionId
      ? latest.data.revisionId
      : undefined

  if (
    isRevisionAccessDenied(revision.error) ||
    isRevisionAccessDenied(point.error)
  )
    return (
      <UnavailableRedirect
        error={
          isRevisionAccessDenied(revision.error) ? revision.error : point.error
        }
      />
    )

  return (
    <section className="cp-metric-passport">
      <PageHeading
        title="Паспорт показателя"
        icon={ChartLine}
        description="Определение показателя, параметры расчёта и источники данных."
        footer={
          <SectionNavigation label="Навигация по показателю" back>
            <InspectionReturn selection={selection} outlined />
          </SectionNavigation>
        }
      />
      {revision.isPending ? (
        <LoadingState />
      ) : revision.isError ? (
        <ErrorState
          reason="Не удалось загрузить паспорт ревизии"
          onRetry={() => void revision.refetch()}
          retrying={revision.isFetching}
        />
      ) : (
        data && (
          <>
            {data.status === 'superseded' && (
              <div role="status">
                Есть более новая ревизия.{' '}
                {current && (
                  <Link
                    replace={depth > 0}
                    state={depth ? { reportHistoryDepth: depth } : undefined}
                    to={metricDetailsLink(selection, 'metricPassport', current)}
                  >
                    Открыть актуальную ревизию
                  </Link>
                )}
                {latest.isError && (
                  <ErrorState
                    reason="Не удалось найти актуальную ревизию"
                    onRetry={() => void latest.refetch()}
                    retrying={latest.isFetching}
                  />
                )}
              </div>
            )}
            {(data.loading || data.status === 'building') && (
              <p role="status">Ревизия ещё загружается.</p>
            )}
            {data.status === 'failed' && (
              <p role="alert">Расчёт ревизии завершился ошибкой.</p>
            )}
            {data.irreproducible_reason && (
              <p role="status">
                Ревизию нельзя воспроизвести.{' '}
                {Object.hasOwn(
                  irreproducibleReasons,
                  data.irreproducible_reason,
                )
                  ? irreproducibleReasons[data.irreproducible_reason]
                  : 'Описание причины недоступно'}
                .
              </p>
            )}
            <Card
              className="cp-surface cp-metric-passport__value"
              view="outlined"
            >
              <SectionTitle>{title}</SectionTitle>
              {definition && (
                <p>
                  Единица измерения:{' '}
                  {definition.unit === 'count'
                    ? 'количество'
                    : definition.unit === 'seconds'
                      ? 'секунды'
                      : definition.unit === 'ratio'
                        ? 'доля'
                        : definition.unit}
                </p>
              )}
              {selection.validPoint &&
                data.published_at &&
                (point.isPending ? (
                  <LoadingState />
                ) : point.isError ? (
                  <ErrorState
                    reason="Не удалось загрузить значение точки"
                    onRetry={() => void point.refetch()}
                    retrying={point.isFetching}
                  />
                ) : (
                  <>
                    <RestrictedResults
                      access_limited={point.data?.accessLimited ?? false}
                    />
                    {point.data?.value ? (
                      <>
                        <MetricValue
                          history={point.data.history}
                          value={point.data.value}
                          showBreakdown={
                            point.data.value.unit === 'ratio' ||
                            point.data.value.numerator !== null ||
                            point.data.value.denominator !== null
                          }
                          sampleLabel="Объектов в выборке"
                          {...(selection.metricId === 'T23'
                            ? { excludedLabel: 'Незрелые задачи' }
                            : {})}
                        />
                        <MetricContext
                          metric={selection.metricId}
                          value={point.data.value}
                          showActions={!point.data.accessLimited}
                        />
                      </>
                    ) : (
                      <EmptyState title="В выбранном срезе нет значения этой точки. Проверьте период и фильтры отчёта." />
                    )}
                  </>
                ))}
              {definition && title !== definition.name && (
                <p>Название в каталоге: {definition.name}</p>
              )}

              {definition && (
                <>
                  <p>
                    {definition.metric_id} · Определение версии{' '}
                    {definition.definition_version}
                    {href && (
                      <>
                        {' '}
                        · <a href={href}>Каталог показателей</a>
                      </>
                    )}
                  </p>
                </>
              )}
              <h3>Условия измерения</h3>
              {formula && <p>{formula}</p>}
              {!formula && href && (
                <p>Формула приведена в каталоге показателей.</p>
              )}
              {observationDays !== undefined && (
                <p>
                  Окно наблюдения:{' '}
                  <span>{observationDays} дн. после первого завершения</span>
                </p>
              )}
              {catalog.isError && (
                <ErrorState
                  reason="Не удалось загрузить определение"
                  onRetry={() => void catalog.refetch()}
                  retrying={catalog.isFetching}
                />
              )}
              {point.data?.estimator && (
                <p>Оценка ряда: {point.data.estimator}</p>
              )}
              {selection.point && (
                <p>
                  Начало точки{' '}
                  <MetricTime
                    value={selection.point}
                    timeZone={data.timezone}
                  />
                </p>
              )}
              {selection.validPoint &&
                data.published_at &&
                !data.irreproducible_reason &&
                (fromSameCohort ? (
                  <Button size="xl" onClick={() => void navigate(-1)}>
                    Открыть когорту точки
                  </Button>
                ) : (
                  <Link
                    to={metricDetailsLink(selection, 'metricCohort')}
                    state={{
                      fromInspection: true,
                      ...(depth ? { reportHistoryDepth: depth + 1 } : {}),
                    }}
                  >
                    Открыть когорту точки
                  </Link>
                ))}
            </Card>
            <RevisionInputs
              revision={data}
              step={point.data?.step ?? selection.search.get('step')}
            />
          </>
        )
      )}
    </section>
  )
}
