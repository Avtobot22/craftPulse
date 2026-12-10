import { CodePullRequest } from '@gravity-ui/icons'
import { Button } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import {
  generatePath,
  Link,
  useLocation,
  useOutletContext,
  useParams,
  useSearchParams,
} from 'react-router'
import { SourceLink } from '@/entities/activity'
import { RestrictedResults } from '@/entities/result-access'
import { ApiError, getMergeRequest, isUnavailableError } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import {
  baselineContext,
  mergeRequestScope,
  contractLabel,
  readTechnicalId,
  routePaths,
  technicalLabels,
} from '@/shared/config'
import {
  DataStateBadge,
  ErrorState,
  InspectionBack,
  InspectionLink,
  LoadingState,
  PageHeading,
  SectionNavigation,
  useInspectionReturn,
  UnavailableRedirect,
  EmptyState,
} from '@/shared/ui'
import { getSummaryQuery } from '../model/summary'
import { summaryComparisonLink } from '../model/comparison-link'
import { SummaryAttempts } from './summary-attempts'
import { SummaryHeader } from './summary-header'
import { SummaryMetrics } from './summary-metrics'
import { SummarySignals } from './summary-signals'
import './merge-request-summary-page.css'

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu
const gitSha = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u
const notEvaluatedReasons = {
  ...technicalLabels.reportReason,
  scan_failed: 'Анализ завершился с ошибкой',
  import_failed: 'Не удалось импортировать отчёт',
  scan_incomplete: 'Анализ выполнен частично',
}

function SummaryState({ children }: { children: ReactNode }) {
  return (
    <article className="cp-mr-summary">
      <PageHeading
        title="Сводка MR"
        icon={CodePullRequest}
        description="Проверки, изменения кода и результаты ревью."
        footer={
          <SectionNavigation label="Возврат">
            <InspectionBack outlined />
          </SectionNavigation>
        }
      />
      {children}
    </article>
  )
}

export function MergeRequestSummaryPage({ api }: { api: ApiClient }) {
  const { mr = '' } = useParams()
  const [params] = useSearchParams()
  const head = params.get('head_sha') ?? undefined
  const raw = params.get('revision_no')
  const revision = raw === null ? undefined : Number(raw)
  if (
    !uuid.test(mr) ||
    (head !== undefined && !gitSha.test(head)) ||
    (raw !== null && !/^[1-9][0-9]{0,9}$/u.test(raw)) ||
    (revision !== undefined && revision > 2147483647)
  ) {
    return (
      <SummaryState>
        <p role="alert">Некорректная ссылка на сводку MR</p>
      </SummaryState>
    )
  }
  return (
    <SummaryContent
      api={api}
      mr={mr.toLowerCase()}
      revision={revision}
      head={head}
    />
  )
}

function SummaryContent({
  api,
  mr,
  revision,
  head,
}: {
  api: ApiClient
  mr: string
  revision: number | undefined
  head: string | undefined
}) {
  const query = useQuery({
    ...getSummaryQuery(api, mr, revision, head),
    refetchOnMount: 'always',
  })
  const { pathname, search, hash } = useLocation()
  const user = useOutletContext<CurrentUser | undefined>()
  const [params] = useSearchParams()
  const validating = query.isFetching && !query.isFetchedAfterMount
  useInspectionReturn(query.isSuccess && !validating)
  if (query.isPending || (validating && !query.isError))
    return (
      <SummaryState>
        <LoadingState />
      </SummaryState>
    )
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.kind === 'not-found')
      return (
        <UnpublishedSummary
          api={api}
          mr={mr}
          requestedHead={head}
          revision={revision}
          onRead={() => void query.refetch()}
        />
      )
    if (isUnavailableError(query.error))
      return <UnavailableRedirect error={query.error} />
    return (
      <SummaryState>
        <ErrorState
          reason="Не удалось загрузить сводку MR"
          retrying={query.isFetching}
          onRetry={() => {
            void query.refetch()
          }}
        />
      </SummaryState>
    )
  }
  const s = query.data
  const canReadFindings = user?.actions.includes('findings.read') ?? false
  const canReadCI = user?.actions.includes('ci.read') ?? false
  const scope = mergeRequestScope(params)
  const comparisonSearch = new URLSearchParams(scope)
  comparisonSearch.set('head_sha', s.head_sha)
  if (s.base_sha) comparisonSearch.set('base_sha', s.base_sha)

  const findingSearch = new URLSearchParams(comparisonSearch)
  findingSearch.set('mr_id', s.merge_request_id)
  findingSearch.set('revision_no', String(s.revision_no))

  const signals = s.items.filter(
    ({ finding_id, analysis_kind, item_kind }) =>
      finding_id !== null &&
      analysis_kind !== undefined &&
      Object.hasOwn(technicalLabels.analysisKind, analysis_kind) &&
      (item_kind === 'accepted' ||
        item_kind === 'newly_observed' ||
        (s.base_sha !== null &&
          (item_kind === 'new' || item_kind === 'resolved'))),
  )
  const comparisonItem =
    signals.find(({ component_id }) => component_id !== undefined) ??
    signals[0] ??
    s.items.find(
      ({ component_id, analysis_kind, item_kind }) =>
        item_kind === 'not_evaluated' &&
        component_id !== undefined &&
        analysis_kind !== undefined &&
        Object.hasOwn(technicalLabels.analysisKind, analysis_kind),
    )

  return (
    <article className="cp-mr-summary">
      <SummaryHeader
        api={api}
        summary={s}
        refresh={() => void query.refetch({ cancelRefetch: false })}
        refreshing={query.isFetching}
      />
      {canReadCI && (
        <div className="cp-summary-line">
          <InspectionLink
            id="summary-baselines"
            to={{
              pathname: generatePath(routePaths.baselines, {
                projectId: readTechnicalId(params.get('project_id')) ?? null,
              }),
              search: baselineContext(findingSearch).toString(),
            }}
          >
            Базовые линии
          </InspectionLink>
        </div>
      )}
      <section
        className="cp-summary-card cp-surface"
        aria-labelledby="summary-ci"
      >
        <h2 id="summary-ci">Проверки и структура изменения</h2>
        {canReadCI && s.access_limited && !s.ci && (
          <Link
            to={routePaths.sourceLinks}
            state={{ deniedFrom: pathname + search + hash }}
          >
            Доступ к источникам
          </Link>
        )}
        <SummaryAttempts
          api={api}
          ci={s.ci}
          canReadCI={canReadCI}
          showLiveAttempts={revision === undefined && s.status === 'ready'}
          scope={scope}
        />
        <SummaryMetrics api={api} summary={s} canReadCI={canReadCI} />
      </section>
      <section className="cp-summary-card cp-surface cp-summary-findings">
        <h2>
          {s.base_sha
            ? 'Находки относительно базового коммита'
            : 'Наблюдения без сопоставимой базы'}
        </h2>
        <RestrictedResults
          access_limited={s.access_limited}
          access_notes={s.access_notes}
          redactions={s.redactions}
        />
        {canReadFindings && (
          <InspectionLink
            id="summary-comparison"
            to={summaryComparisonLink(comparisonSearch, comparisonItem)}
          >
            Причины изменения результата
          </InspectionLink>
        )}
        <SummarySignals
          items={s.items}
          hasBase={s.base_sha !== null}
          canReadFindings={canReadFindings}
          comparisonSearch={comparisonSearch}
          findingSearch={findingSearch}
        />
        {(s.not_evaluated.length > 0 ||
          s.redactions.includes('not_evaluated')) && (
          <section>
            <h2>Непроверенные области</h2>
            {s.redactions.includes('not_evaluated') && (
              <p>Часть непроверенных областей скрыта.</p>
            )}
            <ul>
              {s.not_evaluated.map(({ analysis_kind, reason_code }, i) => (
                <li key={`${analysis_kind}-${reason_code}-${String(i)}`}>
                  {contractLabel(technicalLabels.analysisKind, analysis_kind)}{' '}
                  <DataStateBadge
                    state="NOT_EVALUATED"
                    reason={contractLabel(notEvaluatedReasons, reason_code)}
                  />
                </li>
              ))}
            </ul>
          </section>
        )}
      </section>
    </article>
  )
}

function UnpublishedSummary({
  api,
  mr,
  requestedHead,
  revision,
  onRead,
}: {
  api: ApiClient
  mr: string
  requestedHead: string | undefined
  revision: number | undefined
  onRead: () => void
}) {
  const current = useQuery({
    ...getMergeRequest(api, mr),
    refetchOnMount: 'always',
  })
  const [params] = useSearchParams()
  const search = mergeRequestScope(params).toString()
  if (current.isPending || (!current.isFetchedAfterMount && current.isFetching))
    return (
      <SummaryState>
        <LoadingState />
      </SummaryState>
    )
  if (current.isError) {
    if (isUnavailableError(current.error))
      return <UnavailableRedirect error={current.error} />
    return (
      <SummaryState>
        <ErrorState
          reason="Не удалось загрузить запрос на слияние"
          onRetry={() => void current.refetch()}
        />
      </SummaryState>
    )
  }
  const item = current.data
  const runs =
    requestedHead === undefined || requestedHead === item.head_sha
      ? (item.links ?? []).filter(
          ({ link_type, status, to }) =>
            link_type === 'mr_run' &&
            status === 'confirmed' &&
            to.kind === 'pipeline',
        )
      : []
  return (
    <section className="cp-summary-unpublished">
      <PageHeading
        title={item.title ?? 'Запрос на слияние'}
        icon={CodePullRequest}
        description={
          item.iid == null
            ? item.area.display_name
            : `${item.area.display_name} · !${String(item.iid)}`
        }
        footer={
          <SectionNavigation label="Возврат">
            <InspectionBack outlined />
          </SectionNavigation>
        }
      />
      <EmptyState
        title={
          revision
            ? `Сводка №${String(revision)} недоступна.`
            : requestedHead && requestedHead !== item.head_sha
              ? 'Сводка для выбранного коммита недоступна.'
              : 'Для текущего коммита пока нет доступной сводки проверок.'
        }
      />
      {item.source_url && (
        <SourceLink url={item.source_url}>
          Открыть запрос на слияние в источнике
        </SourceLink>
      )}
      {item.import_receipt_id && (
        <Link
          to={generatePath(routePaths.receipt, {
            receiptId: item.import_receipt_id,
          })}
        >
          Квитанция импорта MR
        </Link>
      )}
      {runs.length > 0 && (
        <ul aria-label="Сборки текущего коммита">
          {runs.map(({ id, to }) => (
            <li key={id}>
              <InspectionLink
                id={`summary-pipeline-${to.id}`}
                to={{
                  pathname: generatePath(routePaths.pipeline, {
                    pipelineId: to.id,
                  }),
                  search,
                }}
              >
                {to.display_key
                  ? `Результаты сборки ${to.display_key}`
                  : 'Результаты сборки'}
              </InspectionLink>
            </li>
          ))}
        </ul>
      )}
      <p>
        <Button size="xl" onClick={onRead}>
          Обновить сводку
        </Button>
      </p>
      <details className="cp-summary-technical">
        <summary>Технические сведения</summary>
        <p>
          Текущий коммит <code>{item.head_sha}</code>
        </p>
        {requestedHead && requestedHead !== item.head_sha && (
          <p>
            Запрошенный коммит <code>{requestedHead}</code>
          </p>
        )}
      </details>
      <Link to={{ pathname: routePaths.mergeRequestQueue, search }}>
        К очереди ревью
      </Link>
    </section>
  )
}
