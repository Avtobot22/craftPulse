import type { ReportPointFocus } from '@/shared/config'
import type { ReportSeries, RevisionMetadata, TeamReport } from '@/shared/api'

import { metricTitle } from '@/entities/metric'

export const outcomeReasons: Readonly<Record<string, string>> = {
  cancelled: 'Отменены',
  duplicate: 'Признаны дубликатами',
  other: 'Другая или неизвестная причина',
}

const estimators: Readonly<Record<string, string>> = {
  'A13:p50': 'Медиана',
  'A13:p85': '85-й процентиль',
  'A14:p50': 'Медиана',
  'A14:p85': '85-й процентиль',
  'A15:top_1': 'Доля наибольшего вклада',
  'A15:top_3': 'Доля трёх наибольших вкладов',
  'A16:queue_count': 'Ожидают ревью',
  'A16:oldest_seconds': 'Самое долгое ожидание',
  'A16:without_second_review': 'Без второго ревьюера в периоде',
  'A16:reviewer_coverage': 'Разные ревьюеры',
  'A16:outside_owner': 'Ревьюеры вне формальных владельцев',
  'A25:episodes': 'Эпизоды',
  'A25:elapsed_seconds': 'Время до продвижения или среза',
  'T16:active': 'В работе',
  'T16:wait': 'Ожидание',
  'T16:blocked': 'Блокировка',
  'T34:p50': 'Медиана',
  'T34:p85': '85-й процентиль',
  'T36:episodes': 'Эпизоды',
  'T36:elapsed_seconds': 'Календарное время',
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

export function seriesHeading(series: ReportSeries, groupBy: string) {
  const { metric_id, estimator, group } = series
  const title = isOwnershipCoverage(series)
    ? 'Участие в ревью по зонам CODEOWNERS'
    : metricTitle(metric_id)
  const estimatorLabel =
    metric_id === 'A16' ? (estimator?.split(':', 1)[0] ?? estimator) : estimator
  const label =
    estimatorLabel &&
    (estimators[`${metric_id}:${estimatorLabel}`] ??
      (metric_id === 'T07' ? outcomeReasons[estimatorLabel] : undefined) ??
      estimatorLabel)
  const zone = metric_id === 'A16' ? group?.signal : undefined
  const zoneLabel =
    zone === 'ownership_zone_unavailable'
      ? 'Зона неизвестна'
      : zone === 'ownership_zone_unmatched'
        ? 'Без зоны'
        : zone
  const detail = [label, zoneLabel, seriesGroupLabel(group, groupBy)]
    .filter(Boolean)
    .join(', ')
  return detail ? { title, detail } : { title }
}

export function seriesTitle(series: ReportSeries, groupBy: string) {
  const { title, detail } = seriesHeading(series, groupBy)
  return detail ? `${title}, ${detail}` : title
}

export function isOwnershipCoverage({ metric_id, estimator }: ReportSeries) {
  const kind = estimator?.split(':', 1)[0]
  return (
    metric_id === 'A16' &&
    (kind === 'reviewer_coverage' || kind === 'outside_owner')
  )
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
