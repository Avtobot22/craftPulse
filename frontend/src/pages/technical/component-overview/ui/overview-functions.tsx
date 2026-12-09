import { SourceLink } from '@/entities/activity'
import { formatFindingLocation } from '@/entities/finding'
import type { components } from '@/shared/api'

export function OverviewFunctions({
  functions,
}: {
  functions: readonly components['schemas']['MeasuredFunction'][]
}) {
  if (!functions.length) return null
  return (
    <section
      className="cp-surface cp-detail-panel cp-component-overview__section"
      aria-labelledby="overview-function-heading"
    >
      <h2 id="overview-function-heading">Измеренные функции</h2>
      <ul className="cp-component-overview__function-list">
        {functions.map((item, index) => {
          const location = formatFindingLocation(item)
          const aboveComplexity =
            item.ccn_threshold !== undefined && item.ccn > item.ccn_threshold
          const aboveLength =
            item.nloc_threshold !== undefined && item.nloc > item.nloc_threshold
          return (
            <li className="cp-surface cp-component-overview__card" key={index}>
              <h3>{item.name || 'Функция'}</h3>
              <SourceLink url={item.source_url ?? null}>{location}</SourceLink>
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
    </section>
  )
}
