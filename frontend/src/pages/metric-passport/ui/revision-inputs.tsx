import { isUtcTimeZone } from '@/shared/lib/date-time'
import { EmptyState, SectionTitle } from '@/shared/ui'
import { MetricTime } from '@/entities/metric'
import type { MetricRevision } from '@/shared/api'

const inputLabels: Readonly<Record<string, string>> = {
  definition: 'Определение',
  mapping: 'Сопоставление статусов',
  calendar: 'Рабочий календарь',
  target: 'Целевой срок',
  decision: 'Решение',
  structure: 'Структура',
  accounts: 'Учётные записи',
  links: 'Связи',
  source_watermark: 'Граница полноты истории источника',
  ci_rate: 'Ставка CI',
}

const completenessLabels: Readonly<Record<string, string>> = {
  complete: 'Полные данные',
  partial: 'Частичные данные',
  unknown: 'Полнота неизвестна',
}

function label(
  labels: Readonly<Record<string, string>>,
  key: string,
  fallback: string,
) {
  return Object.hasOwn(labels, key) ? labels[key] : fallback
}

function versionLabel(version: string | null) {
  if (version === 'current_structure') return 'Текущий состав команды'
  if (version === 'structure_at_date') return 'Состав команды на дату среза'
  if (version === null) return 'Версия не записана'
  return /^\d+(?:\.\d+)*$/u.test(version)
    ? `Версия ${version}`
    : 'Версия зафиксирована в ревизии'
}

export function RevisionInputs({
  revision,
  step,
}: {
  revision: MetricRevision
  step: string | null | undefined
}) {
  const inputs = new Map<string, number>()
  for (const input of revision.inputs) {
    const targetGroup =
      input.input_kind === 'target' &&
      /^[\p{L}\p{N} -]{1,60}\/[\p{L}\p{N} -]{1,30}$/u.test(input.input_id)
        ? input.input_id
        : null
    const name = [
      label(inputLabels, input.input_kind, 'Вход расчёта'),
      targetGroup,
      versionLabel(input.version),
    ]
      .filter(Boolean)
      .join(' · ')
    inputs.set(name, (inputs.get(name) ?? 0) + 1)
  }
  return (
    <>
      <section aria-labelledby="metric-revision">
        <SectionTitle id="metric-revision">
          Ревизия {revision.revision_no}
        </SectionTitle>
        <dl className="cp-metric-passport__details">
          <dt>Период</dt>
          <dd>
            <MetricTime
              timeZone={revision.timezone}
              value={revision.window.from}
            />{' '}
            —{' '}
            <MetricTime
              timeZone={revision.timezone}
              value={revision.window.to}
            />
          </dd>
          <dt>Шаг</dt>
          <dd>
            {step === 'day'
              ? 'День'
              : step === 'week'
                ? 'Неделя'
                : step === 'month'
                  ? 'Месяц'
                  : 'Нет данных'}
          </dd>
          <dt>Дата среза (as_of)</dt>
          <dd>
            <MetricTime timeZone={revision.timezone} value={revision.as_of} />
          </dd>
          {!isUtcTimeZone(revision.timezone) && (
            <>
              <dt>Часовой пояс</dt>
              <dd>{revision.timezone}</dd>
            </>
          )}
          <dt>Срез знания</dt>
          <dd>{revision.knowledge_seq}</dd>
          <dt>Опубликована</dt>
          <dd>
            <MetricTime
              timeZone={revision.timezone}
              value={revision.published_at}
            />
          </dd>
        </dl>
      </section>
      <section aria-labelledby="metric-inputs">
        <SectionTitle id="metric-inputs">Версии входов</SectionTitle>
        {inputs.size ? (
          <ul>
            {[...inputs].map(([name, count]) => (
              <li key={name}>
                {name}
                {count > 1 && ` · записей ${String(count)}`}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="Нет сведений о версиях входов." />
        )}
      </section>
      <section aria-labelledby="metric-watermarks">
        <SectionTitle id="metric-watermarks">
          Полнота по подключениям
        </SectionTitle>
        {revision.source_watermarks.length ? (
          <ul>
            {revision.source_watermarks.map((source) => (
              <li key={source.connection_id}>
                <strong>
                  {source.connection_name ?? 'Название источника недоступно'}
                </strong>
                {' · '}
                {label(
                  completenessLabels,
                  source.completeness,
                  'Полнота неизвестна',
                )}
                {source.watermark ? (
                  <>
                    {' '}
                    · история получена до{' '}
                    <MetricTime
                      timeZone={revision.timezone}
                      value={source.watermark}
                    />
                  </>
                ) : (
                  ' · отметка последней загрузки отсутствует'
                )}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="Нет сведений о полноте подключений." />
        )}
      </section>
    </>
  )
}
