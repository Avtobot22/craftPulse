import { Fragment } from 'react'
import { Text } from '@gravity-ui/uikit'
import type { components, OpenCodes } from '@/shared/api'
import { contractLabel } from '@/shared/config'
import { useVisualMode } from '@/shared/lib/visual-mode'
import { FactList, StatusTime } from '@/shared/ui'

type Reconcile = NonNullable<
  components['schemas']['SyncStatus']['last_reconcile']
>

const outcomes = {
  running: 'Сверка выполняется',
  complete: 'Сверка завершена',
  incomplete: 'Пробел в истории: сверка выявила расхождения',
  failed: 'Пробел в истории: сверка завершилась ошибкой',
} satisfies Record<Reconcile['outcome'], string>

export function ReconcileSummary({
  reconcile,
}: {
  reconcile: OpenCodes<Reconcile> | null
}) {
  const visual = useVisualMode()
  const counts =
    reconcile &&
    ([
      ['Ожидаемые объекты', reconcile.expected_count],
      ['Найдено в сверке (объектов загружено)', reconcile.observed_count],
      ['Отсутствующие объекты', reconcile.missing_count],
      ['Изменённые объекты', reconcile.changed_count],
    ] as const)
  return (
    <section>
      <Text as="h2" variant="subheader-2">
        Последняя сверка
      </Text>
      {reconcile === null ? (
        <p>Сверка ещё не проводилась</p>
      ) : (
        <>
          <dl className="cp-sync-status__details">
            <dt>Начало</dt>
            <dd>
              <StatusTime value={reconcile.started_at} />
            </dd>
            <dt>Конец</dt>
            <dd>
              <StatusTime value={reconcile.finished_at} />
            </dd>
            <dt>Исход</dt>
            <dd>{contractLabel(outcomes, reconcile.outcome)}</dd>
            {!visual &&
              counts?.map(([label, count]) => (
                <Fragment key={label}>
                  <dt>{label}</dt>
                  <dd>{count ?? 'Нет данных'}</dd>
                </Fragment>
              ))}
          </dl>
          {visual && (
            <FactList classicClassName="cp-sync-status__details">
              {counts?.map(([label, count]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{count ?? 'Нет данных'}</dd>
                </div>
              ))}
            </FactList>
          )}
        </>
      )}
    </section>
  )
}
