import { Button } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import {
  isRevisionAccessDenied,
  MetricContext,
  MetricValue,
  metricReason,
  useMetricPoint,
} from '@/entities/metric'
import type { MetricInspection } from '@/entities/metric'
import { RestrictedResults } from '@/entities/result-access'
import { ApiError } from '@/shared/api'
import type { ApiClient, MetricRevision } from '@/shared/api'
import {
  technicalCohortTaskType,
  technicalReportFilters,
} from '@/shared/config'
import {
  CursorPagination,
  ErrorState,
  LoadingState,
  UnavailableRedirect,
  pageSizes,
} from '@/shared/ui'
import { loadCohort, parseRole } from '@/shared/api'
import { readCohortPagination } from '../model/pagination'
import { matchesReportSlice } from '../model/scope'
import { CohortTable } from './cohort-table'

export function CohortResults({
  api,
  selection,
  revision,
}: {
  api: ApiClient
  selection: MetricInspection
  revision: MetricRevision
}) {
  const returnState: unknown = useLocation().state
  const [pagination, setPagination] = useState(() =>
    readCohortPagination(returnState),
  )
  const { limit, cursors, page } = pagination
  const focusPage = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const role = parseRole(selection.search.get('role'))
  const projectIds = selection.project
    ? [selection.project]
    : selection.params.projects
  const { params, group } = selection
  const taskType =
    params.groupBy === 'task_type' && group !== null
      ? group || null
      : params.taskType
  const size =
    params.groupBy === 'size_label' && group !== null
      ? group || 'unknown'
      : params.size
  const cursor = cursors[page - 1]
  const query = {
    metric_id: selection.metricId,
    point_start: selection.point,
    ...(selection.estimator ? { estimator: selection.estimator } : {}),
    ...(role ? { role } : {}),
    ...(projectIds.length ? { project_id: projectIds } : {}),
    ...technicalCohortTaskType(selection.metricId, taskType),
    ...(size ? { size_label: size } : {}),
    ...(selection.metricId === 'X03' ? technicalReportFilters(params) : {}),
    limit,
    ...(cursor ? { cursor } : {}),
  }
  const result = useQuery({
    queryKey: ['revision-cohort', revision.id, query],
    queryFn: ({ signal }) => loadCohort(api, revision.id, query, signal),
    gcTime: 0,
  })
  const point = useMetricPoint(api, selection, revision)
  const data = result.isError ? undefined : result.data
  const previous = page === 0 ? [] : ['', ...cursors.slice(0, page - 1)]
  const next =
    data?.next && !cursors.slice(0, page).includes(data.next) ? data.next : null
  const items =
    data?.items.filter((item) => matchesReportSlice(item, selection)) ?? []
  const limited =
    data?.accessLimited === true || point.data?.accessLimited === true
  const definition = revision.definitions.find(
    ({ metric_id }) => metric_id === selection.metricId,
  )
  const value = point.isError ? undefined : point.data?.value
  const metricUnit = value?.unit ?? definition?.unit ?? ''
  const contributionUnit =
    selection.metricId === 'T15' || selection.metricId === 'X01'
      ? 'seconds'
      : selection.metricId === 'T11'
        ? 'ratio'
        : metricUnit === 'ratio'
          ? 'count'
          : metricUnit

  useEffect(() => {
    if (focusPage.current && !result.isPending) {
      heading.current?.focus()
      focusPage.current = false
    }
  }, [limit, page, result.isPending])

  if (
    isRevisionAccessDenied(result.error) ||
    isRevisionAccessDenied(point.error)
  )
    return (
      <UnavailableRedirect
        error={
          isRevisionAccessDenied(result.error) ? result.error : point.error
        }
      />
    )

  const diagnostic =
    result.error instanceof ApiError
      ? result.error.problem?.correlation_id
      : undefined
  return (
    <section aria-labelledby="cohort-results">
      <h2 id="cohort-results" tabIndex={-1} ref={heading}>
        Объекты точки
      </h2>
      {result.isPending ? (
        <LoadingState />
      ) : result.isError ? (
        <>
          <ErrorState
            reason="Не удалось загрузить страницу когорты"
            {...(diagnostic ? { correlationId: diagnostic } : {})}
            onRetry={() => void result.refetch()}
            retrying={result.isFetching}
          />
          {page > 0 && (
            <Button
              size="xl"
              onClick={() => {
                focusPage.current = true
                setPagination({ limit, page: 0, cursors: [] })
              }}
            >
              Загрузить когорту с начала
            </Button>
          )}
        </>
      ) : (
        <>
          <RestrictedResults access_limited={limited} />
          {!limited &&
            value &&
            (value.numerator !== null || value.denominator !== null) &&
            selection.metricId !== 'T23' && (
              <p>
                {value.numerator !== null &&
                  `Числитель: ${String(value.numerator)}.`}{' '}
                {value.denominator !== null &&
                  `Знаменатель: ${String(value.denominator)}.`}
              </p>
            )}
          {!limited && value && (
            <MetricContext metric={selection.metricId} value={value} />
          )}
          {limited && selection.metricId === 'T23' && items.length > 0 && (
            <p>
              В числителе — переоткрытые задачи. В знаменателе — завершённые
              задачи, по которым истёк срок наблюдения.
            </p>
          )}
          {!limited && items.length === 0 && value && (
            <MetricValue value={value} />
          )}
          {limited && !items.length && value?.state === 'NOT_EVALUATED' && (
            <p>Не рассчитано. {metricReason(value.reason_code)}</p>
          )}
          {items.length > 0 ? (
            <CohortTable
              key={page}
              api={api}
              items={items}
              unit={contributionUnit}
              asOf={revision.as_of}
              publishedAt={revision.published_at}
              taskParams={{
                revision_id: revision.id,
                as_of: revision.as_of,
                from: selection.search.get('from') ?? revision.window.from,
                to: selection.search.get('to') ?? revision.window.to,
                ...(selection.teamId ? { team_id: selection.teamId } : {}),
                ...(selection.project ? { project_id: selection.project } : {}),
              }}
              pagination={pagination}
            />
          ) : (
            <p role="status">
              {limited
                ? 'На странице нет доступных объектов.'
                : page > 0 ||
                    next ||
                    role ||
                    selection.group !== null ||
                    selection.params.taskType ||
                    selection.params.size
                  ? 'На странице нет объектов по выбранным фильтрам.'
                  : 'В точке нет объектов.'}
            </p>
          )}
        </>
      )}
      <CursorPagination
        label="Страницы когорты"
        cursor={cursor ?? ''}
        previous={previous}
        next={next}
        limit={limit}
        received={data && !limited ? items.length : undefined}
        loading={result.isPending}
        goTo={(nextCursor, history, size) => {
          const nextLimit = pageSizes.find((option) => String(option) === size)
          if (nextLimit === undefined) return
          setPagination({
            limit: nextLimit,
            page: history.length,
            cursors: nextCursor ? [...history.slice(1), nextCursor] : [],
          })
          focusPage.current = true
        }}
      />
    </section>
  )
}
