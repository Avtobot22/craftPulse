import { useVisualMode } from '@/shared/lib/visual-mode'
import { FactBar, FactTable, SectionCard, SectionTitle } from '@/shared/ui'
import { SourceLink } from '@/entities/activity'
import { formatFindingLocation } from '@/entities/finding'
import type { components } from '@/shared/api'

export function OverviewFunctions({
  functions,
}: {
  functions: readonly components['schemas']['MeasuredFunction'][]
}) {
  const visual = useVisualMode()
  if (!functions.length) return null
  return (
    <SectionCard
      className="cp-detail-panel cp-component-overview__section"
      titleId="overview-function-heading"
      title="Измеренные функции"
    >
      {visual ? (
        <FactTable
          label="Измеренные функции"
          dimension="Функция"
          columns={[
            'Цикломатическая сложность',
            'Строк кода в функции',
            'Результат',
          ]}
          rows={functions.map((item, index) => {
            const high =
              (item.ccn_threshold !== undefined &&
                item.ccn > item.ccn_threshold) ||
              (item.nloc_threshold !== undefined &&
                item.nloc > item.nloc_threshold)
            return {
              key: String(index),
              label: (
                <>
                  {item.name || 'Функция'}
                  <span className="cp-fact-note">
                    <SourceLink url={item.source_url ?? null}>
                      {formatFindingLocation(item)}
                    </SourceLink>
                  </span>
                </>
              ),
              cells: [
                <Threshold
                  key="ccn"
                  amount={item.ccn}
                  limit={item.ccn_threshold}
                />,
                <Threshold
                  key="nloc"
                  amount={item.nloc}
                  limit={item.nloc_threshold}
                />,
                <span key="status" className="cp-fact-note" data-alert={high}>
                  {high ? 'Порог превышен' : 'Пример измерения'} (
                  {item.producer})
                </span>,
              ],
            }
          })}
        />
      ) : (
        <ul className="cp-component-overview__function-list">
          {functions.map((item, index) => {
            const location = formatFindingLocation(item)
            const aboveComplexity =
              item.ccn_threshold !== undefined && item.ccn > item.ccn_threshold
            const aboveLength =
              item.nloc_threshold !== undefined &&
              item.nloc > item.nloc_threshold
            return (
              <li
                className="cp-surface cp-component-overview__card"
                key={index}
              >
                <SectionTitle as="h3">{item.name || 'Функция'}</SectionTitle>
                <SourceLink url={item.source_url ?? null}>
                  {location}
                </SourceLink>
                <dl className="cp-component-overview__values">
                  <div>
                    <dt>Цикломатическая сложность</dt>
                    <dd>
                      {item.ccn}
                      {item.ccn_threshold !== undefined &&
                        ` (порог ${String(item.ccn_threshold)})`}
                    </dd>
                  </div>
                  <div>
                    <dt>Строк кода в функции</dt>
                    <dd>
                      {item.nloc}
                      {item.nloc_threshold !== undefined &&
                        ` (порог ${String(item.nloc_threshold)})`}
                    </dd>
                  </div>
                </dl>
                <p>
                  {aboveComplexity || aboveLength
                    ? 'Порог превышен'
                    : 'Пример измерения'}{' '}
                  ({item.producer})
                </p>
              </li>
            )
          })}
        </ul>
      )}
    </SectionCard>
  )
}

function Threshold({
  amount,
  limit,
}: {
  amount: number
  limit: number | undefined
}) {
  return (
    <>
      <strong>{amount}</strong>
      {limit !== undefined && (
        <>
          <span className="cp-fact-note" data-alert={amount > limit}>
            Порог {limit}
            {amount > limit && ' · превышение на ' + String(amount - limit)}
          </span>
          <FactBar
            value={amount}
            maximum={limit}
            kind="threshold"
            label={String(amount) + ' при пороге ' + String(limit)}
          />
        </>
      )}
    </>
  )
}
