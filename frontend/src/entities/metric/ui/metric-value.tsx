import { Flex, Text } from '@gravity-ui/uikit'
import type { ReactNode } from 'react'
import type { components, OpenCodes } from '@/shared/api'
import { DataStateBadge } from '@/shared/ui'
import { boundedFlowCount } from '../model/task-flow'
import './metric-value.css'
import type { DataState } from '@/shared/ui'

type Value = OpenCodes<components['schemas']['MetricValue']>

export interface MetricValueProps {
  value: Value
  metricId?: string
  showCompleteness?: boolean
  showBreakdown?: boolean
  excludedLabel?: string
  missingLabel?: string
  sampleLabel?: string
  renderValue?: (display: string) => ReactNode
}

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })

const reasons: Readonly<Record<string, string>> = {
  finding_history_unavailable: 'Нет сопоставимых полных отчётов в этом окне',
  finding_history_partial:
    'Для части находок нет непрерывной сопоставимой истории',
  no_eligible_findings: 'В этом окне нет находок для расчёта',
  documentation_quality_evidence_missing: 'Нет отчёта с этими измерениями',
  documentation_policy_not_configured: 'Проверка не настроена',
  documentation_report_partial: 'Отчёт охватывает часть документов',
  no_eligible_documents: 'В этой версии нет документов для расчёта',
  documentation_impact_base_unavailable: 'Нет базового коммита для сравнения',
  documentation_impact_invalid_policy:
    'Настройки пар файлов не прошли проверку',
  history_incomplete: 'История получена не полностью',
  history_window_short: 'Доступная история короче периода расчёта',
  event_order_conflict: 'Данные о порядке событий противоречат друг другу',
  mapping_missing: 'Соответствие статусов не настроено',
  collection_incomplete: 'Данные собраны не полностью',
  as_of_only: 'Показатель рассчитывается только на дату среза',
  watermark_missing:
    'Нет отметки о свежести данных по одному или нескольким подключениям',
  reconcile_missing: 'Сверка с источником ещё не проводилась',
  reconcile_unfinished: 'Нет результата завершённой сверки с источником',
  scan_missing: 'Отчёт проверки отсутствует',
  report_missing: 'Отчёт проверки отсутствует',
  incomparable_base: 'Нет сопоставимой базы',
  mr_diff_missing: 'Нет данных об изменённых строках',
  target_missing: 'Целевой срок не задан',
  type_unknown: 'Тип задачи неизвестен',
  size_unknown: 'Размер задачи неизвестен',
  no_start: 'В истории задачи нет даты начала работы',
  code_required_policy_missing:
    'Не настроено, для каких задач требуется изменение кода',
  mr_unknown: 'Неизвестно, слит ли связанный запрос на слияние',
  first_external_response:
    'Первый ответ определён по комментарию другого участника',
  review_actor_unknown: 'Не подтверждён участник ревью',
  review_target_missing: 'Команда ещё не задала срок первого ревью',
  review_window_not_elapsed: 'Окно наблюдения за ответом ещё не закончилось',
  review_within_target: 'Первое ревью получено в пределах срока',
  acceptance_gate_policy_missing: 'Укажите этапы приёмки и порядок статусов',
  acceptance_return: 'Из приёмки в предыдущий статус',
  team_history_policy_missing: 'Нет подтверждённого соответствия поля команды',
  transfer_progress_not_observed:
    'Продвижение после передачи ещё не наблюдалось',
  transfer_progress: 'Продвижение после передачи',
  team_transfer: 'Передача другой команде',
  rework_episode: 'Работа возобновлена после принятого завершения',
  ownership_zone_unavailable: 'Зоны CODEOWNERS неизвестны',
  ownership_zone_unmatched: 'Нет соответствующей зоны CODEOWNERS',
  ownership_at_most_one_reviewer:
    'За период подтверждено не более одного ревьюера',
  ownership_owner_accounts_unconfirmed:
    'Аккаунты формальных владельцев не подтверждены',
  ownership_no_outside_reviewer:
    'Ревью вне группы формальных владельцев за период не наблюдалось',
  review_discussions_unavailable: 'Источник не подтвердил состояние обсуждений',
  no_confirmed_review: 'Нет подтверждённого ревью',
  reviewer_field_unavailable: 'Нет данных о назначении ревьюера',
  pipeline_unknown: 'Нет данных о запуске CI',
  expected_report_profile_unavailable: 'Нет настроек ожидаемых отчётов CI',
  no_runs_yet: 'Запусков ещё не было',
}

function normalizeState(state: unknown): DataState {
  switch (state) {
    case 'ASSESSED':
    case 'PROVISIONAL':
    case 'BOUNDED':
    case 'NOT_EVALUATED':
    case 'NOT_APPLICABLE':
      return state
    default:
      return 'UNKNOWN'
  }
}

export function formatValue(
  value: number,
  unit: string,
  boundKind?: 'lower' | 'upper',
) {
  const roundingMode =
    boundKind === 'lower'
      ? 'floor'
      : boundKind === 'upper'
        ? 'ceil'
        : 'halfExpand'

  if (unit === 'seconds') {
    const rawHours = value / 3600
    if (Math.abs(rawHours) < 1) {
      const hours = new Intl.NumberFormat('ru-RU', {
        maximumFractionDigits: 2,
        maximumSignificantDigits: 2,
        roundingPriority: 'morePrecision',
        roundingMode,
      }).format(rawHours)
      return `${hours} ч`
    }

    const rounded =
      boundKind === 'lower'
        ? Math.floor(rawHours)
        : boundKind === 'upper'
          ? Math.ceil(rawHours)
          : Math.sign(rawHours) * Math.round(Math.abs(rawHours))
    const hours = Math.abs(rounded)
    const days = Math.floor(hours / 24)
    const sign = rounded < 0 ? '−' : ''
    return days
      ? `${sign}${number.format(days)} д ${number.format(hours % 24)} ч`
      : `${sign}${number.format(hours)} ч`
  }
  const display = new Intl.NumberFormat('ru-RU', {
    style: unit === 'ratio' ? 'percent' : 'decimal',
    maximumFractionDigits: 2,
    roundingMode,
  }).format(value)
  const label = unit === 'count' ? 'шт.' : unit === 'percent' ? '%' : unit
  return unit !== 'ratio' && label ? `${display} ${label}` : display
}

export function metricReason(code: string | null) {
  return code
    ? Object.hasOwn(reasons, code)
      ? reasons[code]
      : 'Описание причины недоступно'
    : undefined
}

export function MetricValue({
  value,
  renderValue,
  metricId,
  showCompleteness = false,
  showBreakdown = false,
  excludedLabel = 'Исключено',
  missingLabel = 'Пропущено',
  sampleLabel = 'n',
}: MetricValueProps) {
  const { unit, numerator, denominator, n, bound, low_sample, reason_code } =
    value
  const state = normalizeState(value.state)
  const showCoverage =
    showCompleteness || state === 'PROVISIONAL' || state === 'BOUNDED'
  const hasDenominator = denominator !== null && denominator > 0
  const missingDenominator =
    (unit === 'ratio' || unit === 'percent' || unit === '%') && !hasDenominator
  let display: string | undefined
  if (!missingDenominator) {
    if (
      state === 'BOUNDED' &&
      (bound?.kind === 'lower' || bound?.kind === 'upper')
    ) {
      const direction = bound.kind === 'lower' ? 'Не менее' : 'Не более'
      const count =
        metricId && unit === 'count'
          ? boundedFlowCount(metricId, value)
          : undefined
      display = count
        ? count.label + ' шт.'
        : `${direction} ${formatValue(bound.value, unit, bound.kind)}`
    }
    if (
      (state === 'ASSESSED' || state === 'PROVISIONAL') &&
      value.value !== null
    ) {
      display = formatValue(value.value, unit)
    }
  }

  const reason = metricReason(reason_code)
  const label = display ?? 'Не рассчитано'
  return (
    <Flex
      className="cp-metric-value"
      data-measured={display !== undefined}
      direction="column"
      alignItems="flex-start"
      gap="spacing-2"
    >
      <Text className="cp-metric-value__reading" variant="header-1">
        {renderValue ? renderValue(label) : label}
      </Text>
      <DataStateBadge state={state} {...(reason ? { reason } : {})} />
      {missingDenominator && (
        <Text>Знаменатель отсутствует или равен нулю</Text>
      )}
      {!display && !reason && !missingDenominator && (
        <Text>Причина отсутствия значения не указана</Text>
      )}
      {n !== null && (
        <Text>
          {sampleLabel}
          {sampleLabel === 'n' ? ' = ' : ': '}
          {number.format(n)}
        </Text>
      )}
      {showCoverage && numerator !== null && hasDenominator && (
        <Text>
          Охват: {number.format(numerator)} из {number.format(denominator)}
        </Text>
      )}
      {showBreakdown && (
        <dl className="cp-metric-value__basis">
          <dt>Числитель</dt>
          <dd>
            {numerator === null ? 'Нет данных' : number.format(numerator)}
          </dd>
          <dt>Знаменатель</dt>
          <dd>
            {denominator === null ? 'Нет данных' : number.format(denominator)}
          </dd>
          <dt>{missingLabel}</dt>
          <dd>{number.format(value.missing_count)}</dd>
          <dt>{excludedLabel}</dt>
          <dd>{number.format(value.excluded_count)}</dd>
        </dl>
      )}
      {showCoverage && !showBreakdown && (
        <Text>
          Пропущено: {number.format(value.missing_count)}. Исключено:{' '}
          {number.format(value.excluded_count)}.
        </Text>
      )}
      {low_sample && <Text>Малая выборка</Text>}
    </Flex>
  )
}
