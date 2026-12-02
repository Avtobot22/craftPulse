import type { ReportPointFocus } from '@/shared/config'
import type { ReportSeries, RevisionMetadata, TeamReport } from '@/shared/api'

import { metricTitle } from '@/entities/metric'

export const outcomeReasons: Readonly<Record<string, string>> = {
  cancelled: 'Отменены',
  duplicate: 'Признаны дубликатами',
  other: 'Другая или неизвестная причина',
}

const estimators: Readonly<Record<string, string>> = {
  'T38:size': 'Размер',
  'T38:type': 'Тип',
  'T38:team': 'Команда',
  'T38:start': 'Начало работы',
  'T38:epic': 'Эпик',
  'T40:lag': 'Задержка данных',
  'T40:last_success_age': 'Давность последней успешной синхронизации',
  'T41:tasks': 'Задачи',
  'T41:transitions': 'Переходы',
  'T42:missing': 'Пропущены',
  'T42:changed': 'Изменены',
  'X01:no_reviewer': 'Нет ревьюера',
  'X01:no_first_response': 'Нет первого ответа человека',
  'X02:failed': 'Ошибка или тайм-аут CI',
  'X02:passed_after_retry': 'Fail → pass',
  'X02:missing_report': 'Отсутствует ожидаемый отчёт',
}

export function seriesTitle(series: ReportSeries, groupBy: string) {
  const { metric_id, estimator, group } = series
  const title = metricTitle(metric_id)
  const label =
    estimator &&
    (estimators[`${metric_id}:${estimator}`] ??
      (metric_id === 'T07' ? outcomeReasons[estimator] : undefined) ??
      estimator)
  return [title, label, seriesGroupLabel(group, groupBy)]
    .filter(Boolean)
    .join(' · ')
}

export function seriesGroupLabel(
  group: ReportSeries['group'],
  groupBy: string,
) {
  if (!group || !groupBy) return undefined
  return groupBy === 'size_label'
    ? (group.size_label ?? 'Без размера')
    : (group.task_type ?? 'Тип неизвестен')
}

export function seriesKey(series: ReportSeries) {
  return JSON.stringify([series.metric_id, series.estimator, series.group])
}

export function latestPoint(series: ReportSeries) {
  return series.points.reduce<ReportSeries['points'][number] | undefined>(
    (latest, point) =>
      !latest || Date.parse(point.point_start) > Date.parse(latest.point_start)
        ? point
        : latest,
    undefined,
  )
}

export interface ReportBlockProps {
  report: TeamReport
  technicalFilters?: { min_task_age_seconds?: number; over_target?: boolean }
  detailsCacheKey?: string
  metadata: RevisionMetadata | undefined
  groupBy: string
  focus: ReportPointFocus | undefined
  projectIds: string[] | undefined
  taskType: string | undefined
  size: string | undefined
  selectPoint: (
    series: ReportSeries,
    pointStart: string,
    targetId: string,
    chartSeries?: string,
    cohort?: { taskType: string | null | undefined; size: string | null },
    destination?: 'metricCohort',
  ) => void
}

export function formatTime(value: string, timeZone: string) {
  return new Intl.DateTimeFormat('ru-RU', {
    dateStyle: 'medium',
    timeStyle: 'medium',
    timeZone,
  }).format(new Date(value))
}

// Re-read the published pointer without requesting a new calculation.
export const reportRevisionPollMs = 15_000
