import { Button, Card, Text } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import {
  generatePath,
  Link,
  useOutletContext,
  useSearchParams,
} from 'react-router'
import { ActivityTime, SourceLink } from '@/entities/activity'
import { CheckReportState, CIOutcome } from '@/entities/check-report'
import { MetricValue } from '@/entities/metric'
import { getMergeRequest } from '@/shared/api'
import type { ApiClient, components, OpenCodes } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import {
  contractLabel,
  contractLabels,
  routePaths,
  technicalLabels,
  mergeRequestScope,
} from '@/shared/config'
import {
  FactList,
  DataStateBadge,
  InspectionLink,
  EmptyState,
} from '@/shared/ui'
import type { Pipeline, Usage } from '../model/pipeline'
import { isAccessError, pipelineDuration, secondsText } from '../model/pipeline'
import { PipelineTechnicalValue } from './pipeline-technical-value'

export function AttemptHistory({ state }: { state: string }) {
  if (state === 'complete') return 'Полная'
  if (state === 'truncated') return 'Известны не все повторы'
  return 'Полнота истории неизвестна'
}

function PipelineMergeRequest({
  id,
  sha,
  request,
}: {
  id: string
  sha: string
  request: OpenCodes<components['schemas']['MergeRequest']> | undefined
}) {
  const [params] = useSearchParams()
  const search = mergeRequestScope(params)
  search.set('head_sha', sha)
  const prefix =
    request?.source_url &&
    URL.parse(request.source_url)?.pathname.includes('/pull/')
      ? '#'
      : '!'
  const number = request?.iid == null ? null : `${prefix}${String(request.iid)}`
  const label =
    [number, request?.title].filter(Boolean).join(' · ') || 'Открыть сводку MR'
  return (
    <>
      <InspectionLink
        id="pipeline-mr"
        to={{
          pathname: generatePath(routePaths.mergeRequestSummary, { mr: id }),
          search: search.toString(),
        }}
      >
        {label}
      </InspectionLink>
      {request && (
        <PipelineTechnicalValue label="ID связанного MR" value={id} />
      )}
    </>
  )
}

function useRelatedMergeRequest(api: ApiClient, id: string | null) {
  const user = useOutletContext<CurrentUser | undefined>()
  const enabled = id !== null && (user?.actions.includes('mr.read') ?? false)
  const query = useQuery({
    ...getMergeRequest(api, id ?? ''),
    enabled,
    refetchOnMount: 'always',
    retry: false,
  })
  const request =
    enabled &&
    query.isSuccess &&
    (!query.isFetching || query.isFetchedAfterMount) &&
    query.data.id === id
      ? query.data
      : undefined
  const name = request?.area.display_name
  return {
    request,
    repositoryName: name?.length ? name : 'Репозиторий не указан',
    canRead: enabled && !isAccessError(query.error),
  }
}

export function PipelineRepository({
  api,
  pipeline,
}: {
  api: ApiClient
  pipeline: Pipeline
}) {
  const { repositoryName } = useRelatedMergeRequest(
    api,
    pipeline.merge_request_id,
  )
  return repositoryName
}

export function PipelineOverview({
  api,
  pipeline,
  refresh,
  refreshing,
}: {
  api: ApiClient
  pipeline: Pipeline
  refresh: () => void
  refreshing: boolean
}) {
  const mr = pipeline.merge_request_id
  const { request, repositoryName, canRead } = useRelatedMergeRequest(api, mr)
  const duration = pipelineDuration(pipeline)
  return (
    <Card className="cp-surface cp-ci-panel">
      <div className="cp-ci-heading">
        <Text as="h2" variant="subheader-2">
          Запуск CI
        </Text>
        <Button
          size="xl"
          view="outlined"
          disabled={refreshing}
          onClick={refresh}
        >
          Обновить
        </Button>
      </div>
      <dl className="cp-ci-facts">
        <div>
          <dt>Итоговый исход</dt>
          <dd>
            <CIOutcome outcome={pipeline.outcome} />
          </dd>
        </div>
        <div>
          <dt>Первый исход запуска</dt>
          <dd>
            {contractLabel(
              contractLabels.ciOutcome,
              pipeline.first_outcome ?? 'unknown',
            )}
          </dd>
        </div>
        <div>
          <dt>Репозиторий</dt>
          <dd>{repositoryName}</dd>
        </div>
        <div>
          <dt>Ветка или тег</dt>
          <dd>{pipeline.ref_name || 'Нет данных'}</dd>
        </div>
        <div>
          <dt>Изменение</dt>
          <dd>
            {mr && canRead ? (
              <PipelineMergeRequest
                id={mr}
                sha={pipeline.sha}
                request={request}
              />
            ) : mr ? (
              'Связанный MR недоступен'
            ) : (
              'Нет связи'
            )}
          </dd>
        </div>
        <div>
          <dt>Начало</dt>
          <dd>
            {pipeline.started_at ? (
              <ActivityTime instant={pipeline.started_at} />
            ) : (
              'Неизвестно'
            )}
          </dd>
        </div>
        <div>
          <dt>Завершение</dt>
          <dd>
            {pipeline.finished_at ? (
              <ActivityTime instant={pipeline.finished_at} />
            ) : (
              'Неизвестно'
            )}
          </dd>
        </div>
        <div>
          <dt>Длительность запуска</dt>
          <dd>{duration ?? 'Нет данных'}</dd>
        </div>
      </dl>
      <details className="cp-ci-technical">
        <summary>Технические сведения</summary>
        <dl>
          <dt>ID сборки</dt>
          <dd>
            <code>{pipeline.id}</code>
          </dd>
          <dt>Статус в источнике</dt>
          <dd>{pipeline.native_status || 'Неизвестен'}</dd>
        </dl>
        <PipelineTechnicalValue
          label={`SHA ${pipeline.sha.slice(0, 12)}`}
          value={pipeline.sha}
        />
      </details>
      <SourceLink url={pipeline.source_url}>
        {pipeline.source_url ? 'Открыть запуск в источнике' : null}
      </SourceLink>
      {pipeline.import_receipt_id && (
        <Link
          to={generatePath(routePaths.receipt, {
            receiptId: pipeline.import_receipt_id,
          })}
        >
          Квитанция импорта запуска
        </Link>
      )}
    </Card>
  )
}

export function AttemptTotals({
  pipeline,
  usage,
  retryUsage,
}: {
  pipeline: Pipeline
  usage: Usage | undefined
  retryUsage?: string
}) {
  const { attempts_total, retried_jobs, allowed_failures, attempt_history } =
    pipeline
  const total =
    usage?.state === 'BOUNDED' && usage.bound?.kind === 'lower'
      ? secondsText(usage.bound.value, true)
      : usage?.value != null &&
          (usage.state === 'ASSESSED' || usage.state === 'PROVISIONAL')
        ? secondsText(
            usage.value,
            attempt_history !== 'complete' || usage.state === 'PROVISIONAL',
          )
        : 'Неизвестно'
  return (
    <FactList classicClassName="cp-ci-facts">
      <div>
        <dt>Известные попытки</dt>
        <dd>{attempts_total}</dd>
      </div>
      <div>
        <dt>Задания с повтором</dt>
        <dd>{retried_jobs}</dd>
      </div>
      <div>
        <dt>Разрешённые падения</dt>
        <dd>{allowed_failures}</dd>
      </div>
      <div>
        <dt>История попыток</dt>
        <dd>
          <AttemptHistory state={attempt_history} />
        </dd>
      </div>
      <div>
        <dt>Общий расход CI</dt>
        <dd>{total}</dd>
      </div>
      <div>
        <dt>Время повторов</dt>
        <dd>{retryUsage ?? 'Неизвестно'}</dd>
      </div>
    </FactList>
  )
}

export function PipelineReports({ pipeline }: { pipeline: Pipeline }) {
  return (
    <Card className="cp-surface cp-ci-panel">
      <Text as="h2" variant="subheader-2" id="pipeline-reports" tabIndex={-1}>
        Отчёты проверок
      </Text>
      {pipeline.reports.length === 0 ? (
        <EmptyState title="Нет сведений об отчётах." />
      ) : (
        <FactList classicClassName="cp-ci-facts">
          {pipeline.reports.map(({ analysis_kind, state }) => (
            <div key={analysis_kind}>
              <dt>
                {contractLabel(technicalLabels.analysisKind, analysis_kind)}
              </dt>
              <dd>
                <CheckReportState state={state} />
                {state === 'malformed' && ' · повреждён'}
              </dd>
            </div>
          ))}
        </FactList>
      )}
    </Card>
  )
}

function CoverageValue({
  value,
}: {
  value: NonNullable<Pipeline['coverage']>['line'] | undefined
}) {
  if (!value || value.state === 'NOT_EVALUATED') return 'Не измерено'
  if (value.state === 'NOT_APPLICABLE')
    return <DataStateBadge state="NOT_APPLICABLE" />
  if (value.state === 'UNKNOWN') return <DataStateBadge state="UNKNOWN" />
  return <MetricValue value={value} showCompleteness />
}

export function PipelineCoverage({
  coverage,
}: {
  coverage: Pipeline['coverage']
}) {
  return (
    <Card className="cp-surface cp-ci-panel">
      <Text as="h2" variant="subheader-2" id="pipeline-coverage" tabIndex={-1}>
        Покрытие
      </Text>
      <dl className="cp-ci-facts">
        <div>
          <dt>Покрытие строк</dt>
          <dd>
            <CoverageValue value={coverage?.line} />
          </dd>
        </div>
        <div>
          <dt>Покрытие ветвей</dt>
          <dd>
            <CoverageValue value={coverage?.branch} />
          </dd>
        </div>
      </dl>
    </Card>
  )
}
