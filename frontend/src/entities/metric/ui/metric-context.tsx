import { EmptyState } from '@/shared/ui'
import type { components, OpenCodes } from '@/shared/api'

type Value = OpenCodes<components['schemas']['MetricValue']>

const nextSteps: Readonly<Record<string, string>> = {
  source_not_configured: 'Проверьте, назначен ли источник проекту.',
  history_incomplete: 'Проверьте границу загрузки истории у источника.',
  history_window_short:
    'Выберите период, который покрывает полученная история.',
  collection_incomplete:
    'Проверьте последний сбор в разделе «Полнота данных» и сверку источника.',
  watermark_missing: 'Проверьте, завершился ли первый сбор источника.',
  mapping_missing:
    'Владельцу процесса нужно сопоставить статусы трекера с этапами работы.',
  event_order_conflict:
    'Откройте исходную задачу и сверьте порядок переходов в её истории.',
  reconcile_missing:
    'Администратор подключения может запустить сверку с источником.',
  reconcile_unfinished:
    'Проверьте исход последней сверки в состоянии подключения.',
  scan_missing:
    'Откройте связанную сборку и проверьте, загрузилось ли задание с отчётом.',
  report_missing:
    'Откройте связанную сборку и проверьте, загрузилось ли задание с отчётом.',
  incomparable_base:
    'Для сравнения нужна сборка базы с сопоставимым отчётом того же вида.',
  mr_diff_missing:
    'Проверьте, получен ли список изменённых файлов для коммита MR.',
  target_missing:
    'Владельцу процесса нужно задать срок для типа и размера задачи.',
  no_start: 'Проверьте в истории задачи первый переход в работу.',
  reviewer_field_unavailable:
    'Откройте свой MR в источнике и проверьте назначение ревьюера.',
  pipeline_unknown:
    'Проверьте, есть ли сборка того же коммита и связана ли она с MR.',
  expected_report_profile_unavailable:
    'Проверьте, подтверждён ли профиль ожидаемых отчётов CI.',
  as_of_only: 'Откройте точку на дату среза отчёта.',
}

const number = new Intl.NumberFormat('ru-RU')

export function MetricContext({
  metric,
  value,
  showActions = true,
}: {
  metric: string
  value: Value
  showActions?: boolean
}) {
  const {
    numerator,
    denominator,
    reason_code: reason,
    missing_count: missing,
    state,
  } = value
  if (
    metric === 'T23' &&
    (state === 'ASSESSED' || state === 'PROVISIONAL') &&
    numerator !== null &&
    denominator !== null &&
    denominator > 0
  ) {
    return (
      <p>
        Переоткрыты {number.format(numerator)} из {number.format(denominator)}{' '}
        завершённых задач, по которым истёк срок наблюдения.
      </p>
    )
  }
  if (!showActions) return null
  if (reason && Object.hasOwn(nextSteps, reason))
    return <p>{nextSteps[reason]}</p>
  if (value.unit === 'ratio' && denominator === 0) {
    return (
      <EmptyState
        title={
          missing > 0
            ? 'Среди полученных данных пока нет подходящих объектов.'
            : 'В этом периоде ни один объект не вошёл в расчёт доли.'
        }
      />
    )
  }
  return null
}
