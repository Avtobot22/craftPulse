import { generatePath, useSearchParams } from 'react-router'
import { MetricValue, percentileScale } from '@/entities/metric'
import type { components, OpenCodes } from '@/shared/api'
import { routePaths, technicalLabels, technicalScope } from '@/shared/config'
import {
  HistoryDisclosure,
  InspectionLink,
  EmptyState,
  SectionTitle,
} from '@/shared/ui'

type Lifecycle = OpenCodes<components['schemas']['FindingLifecycle']>
const labels: Readonly<Record<string, string>> = {
  C24: 'Возраст открытых находок кода',
  C25: 'Изменение числа открытых находок кода',
  'C25/new': 'Новые и вернувшиеся находки кода',
  'C25/resolved': 'Устранённые находки кода',
  'C25/newly_observed': 'Впервые замеченные отдельным анализом',
  'C25/settings_changed': 'Смена правил или настроек проверки',
  'C25/moved': 'Находки, изменившие положение',
  'C25/accepted_risk': 'Принятый риск в коде',
  'C25/false_positive': 'Ложные срабатывания по коду',
  'C25/not_applicable': 'Неприменимые находки кода',
  S31: 'Возраст открытых находок безопасности',
  S32: 'Время до подтверждённого устранения',
  S33: 'Время до первого решения человека',
  S36: 'Вернулись после подтверждённого устранения',
  'S37/false_positive': 'Решение по безопасности, ложное срабатывание',
  'S37/accepted_risk': 'Решение по безопасности, принятый риск',
  'S37/not_applicable': 'Решение по безопасности, неприменимо',
  'S37/confirmed': 'Решение по безопасности, подтверждено',
}

const estimators: Readonly<Record<string, string>> = {
  p50: 'медиана',
  p85: 'p85',
  p90: 'p90',
  oldest: 'самая ранняя находка',
}

function measurementName(metric: Lifecycle['metrics'][number]) {
  const specific = metric.estimator
    ? labels[`${metric.metric_id}/${metric.estimator}`]
    : undefined
  const basic = labels[metric.metric_id] ?? metric.metric_id
  const qualifier = metric.estimator && estimators[metric.estimator]
  const [kind, severity] = metric.group?.split('/', 2) ?? []
  const availableKinds: Readonly<Record<string, string>> =
    technicalLabels.findingKind
  const group =
    kind && severity
      ? `${availableKinds[kind] ?? kind}, ${severity}`
      : metric.group
  return [specific ?? basic, qualifier, group].filter(Boolean).join(', ')
}

const date = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'medium',
  timeZone: 'UTC',
})

export function FindingLifecycle({
  lifecycle,
  pageCount,
}: {
  lifecycle: Lifecycle
  pageCount: number
}) {
  const [search] = useSearchParams()
  const scope = technicalScope(search)
  const service = search.get('service_id')
  if (service) scope.set('service_id', service)
  return (
    <section
      className="cp-findings__lifecycle"
      aria-labelledby="findings-lifecycle-heading"
    >
      <SectionTitle id="findings-lifecycle-heading">
        Возраст и история находок
      </SectionTitle>
      <p>
        <time dateTime={lifecycle.period.from}>
          {date.format(new Date(lifecycle.period.from))}
        </time>
        {' — '}
        <time dateTime={lifecycle.period.to}>
          {date.format(new Date(lifecycle.period.to))}
        </time>
      </p>
      {lifecycle.metrics.length === 0 ? (
        <EmptyState title="Нет доступных находок для расчёта." />
      ) : (
        <table aria-label="Показатели истории находок">
          <thead>
            <tr>
              <th scope="col">Показатель</th>
              <th scope="col">Значение</th>
              <th scope="col">Доказательства</th>
            </tr>
          </thead>
          <tbody>
            {lifecycle.metrics.map((metric, i) => (
              <tr
                key={[metric.metric_id, metric.estimator, metric.group].join(
                  '/',
                )}
              >
                <th scope="row">{measurementName(metric)}</th>
                <td>
                  <MetricValue
                    scale={percentileScale(lifecycle.metrics, metric)}
                    value={metric.value}
                    showBreakdown
                  />
                </td>
                <td>
                  {metric.evidence.length > 0 && (
                    <HistoryDisclosure
                      disclosureId={JSON.stringify([
                        metric.metric_id,
                        metric.estimator,
                        metric.group,
                      ])}
                    >
                      <summary>Открыть находки</summary>
                      <ul>
                        {metric.evidence.map(({ id, label }) => (
                          <li key={`${id}:${label}`}>
                            <InspectionLink
                              id={`lifecycle-${String(i)}-${id}`}
                              pageCount={pageCount}
                              to={{
                                pathname: generatePath(
                                  routePaths.findingDetail,
                                  { findingId: encodeURIComponent(id) },
                                ),
                                search: scope.toString(),
                              }}
                            >
                              {label}
                            </InspectionLink>
                          </li>
                        ))}
                      </ul>
                    </HistoryDisclosure>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
