import {
  ArrowRotateRight,
  CircleCheck,
  CircleQuestion,
  CircleXmark,
  Clock,
  CirclePause,
  Square,
} from '@gravity-ui/icons'
import { Text } from '@gravity-ui/uikit'
import type { components, OpenCodes } from '@/shared/api'
import { adminLabels, contractLabel } from '@/shared/config'
import {
  ContractReason,
  DataStateBadge,
  StatusLabel,
  StatusTime,
  TechnicalValue,
} from '@/shared/ui'
import './sync-data-kind.css'

const hours = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })

const unknown = { icon: CircleQuestion, theme: 'unknown' } as const
const phases: Readonly<
  Record<string, Omit<Parameters<typeof StatusLabel>[0], 'text'> | undefined>
> = {
  backfill: { icon: Clock, theme: 'info' },
  incremental: { icon: ArrowRotateRight, theme: 'info' },
  paused: { icon: CirclePause, theme: 'warning' },
  stopped: { icon: Square, theme: 'normal' },
} as const

function formatLag(seconds: number | null) {
  if (seconds === null) return 'Нет данных'
  if (seconds === 0) return '0 ч'
  if (seconds < 360) return 'Менее 0,1 ч'
  const tenths = Math.floor(seconds / 360)
  const days = Math.floor(tenths / 240)
  const remainder = hours.format((tenths % 240) / 10)
  return days > 0
    ? `${hours.format(days)} дн. ${remainder} ч`
    : `${remainder} ч`
}

export function SyncDataKind({
  data,
  summary = false,
}: {
  data: OpenCodes<components['schemas']['SyncDataKindStatus']>
  summary?: boolean
}) {
  const phase = Object.hasOwn(phases, data.phase)
    ? phases[data.phase]
    : undefined
  return (
    <section>
      <Text as="h2" variant={summary ? 'subheader-1' : 'subheader-2'}>
        {contractLabel(adminLabels.dataKind, data.data_kind)}
      </Text>
      <dl className="cp-sync-data-kind">
        <dt>Фаза</dt>
        <dd>
          <StatusLabel
            {...(phase ?? unknown)}
            text={contractLabel(adminLabels.syncPhase, data.phase)}
          />
        </dd>
        {!summary && (
          <>
            <dt>Последняя попытка</dt>
            <dd>
              <StatusTime value={data.last_attempt_at} />
            </dd>
            <dt>Исход попытки</dt>
            <dd>
              {data.last_outcome === null
                ? 'Нет данных'
                : contractLabel(adminLabels.syncOutcome, data.last_outcome)}
            </dd>
          </>
        )}
        <dt>Ошибка</dt>
        <dd>
          {data.last_error_code !== null || data.last_outcome === 'error' ? (
            <>
              <StatusLabel
                icon={CircleXmark}
                theme="danger"
                text="Сбой сбора"
              />
              {data.last_error_code === null ? (
                <div>Причина не указана</div>
              ) : (
                <ContractReason
                  code={data.last_error_code}
                  labels={adminLabels.syncError}
                />
              )}
            </>
          ) : data.last_outcome === 'success' ? (
            'Нет ошибок'
          ) : (
            'Нет данных'
          )}
        </dd>
        <dt>Страница с ошибкой</dt>
        <dd>
          {data.failed_page_present
            ? 'Сбор остановился на странице, повтор продолжит с неё'
            : 'Нет'}
        </dd>
        {(data.last_error_code === 'timeout' ||
          data.last_error_code === 'unavailable' ||
          data.last_error_code === 'adapter_unavailable') && (
          <>
            <dt>Повтор</dt>
            <dd>Сбор повторится автоматически с сохранённой точки</dd>
          </>
        )}
        <dt>Последний успешный сбор</dt>
        <dd>
          <StatusTime value={data.last_success_at} />
        </dd>
        {!summary && (
          <>
            <dt>Выборка подтверждена сверкой до</dt>
            <dd>
              <StatusTime value={data.watermark} />
            </dd>
          </>
        )}
        <dt>Отставание</dt>
        <dd>{formatLag(data.lag_seconds)}</dd>
        {!summary && (
          <>
            <dt>История известна с</dt>
            <dd>
              <StatusTime value={data.history_from} />
            </dd>
          </>
        )}
        <dt>Полнота</dt>
        <dd>
          {data.completeness === 'partial' ? (
            <DataStateBadge state="PROVISIONAL" />
          ) : data.completeness === 'complete' ? (
            <StatusLabel
              icon={CircleCheck}
              theme="success"
              text={adminLabels.syncCompleteness.complete}
            />
          ) : data.completeness === 'unknown' ? (
            <DataStateBadge state="UNKNOWN" />
          ) : (
            <StatusLabel
              {...unknown}
              text={contractLabel(
                adminLabels.syncCompleteness,
                data.completeness,
              )}
            />
          )}
        </dd>
        {!summary && data.unknown_fields.length > 0 && (
          <>
            <dt>Поля с неизвестными значениями</dt>
            <dd>
              <ul className="cp-sync-data-kind__fields">
                {data.unknown_fields.map((field) => (
                  <li key={field}>
                    <TechnicalValue label="Код поля" value={field} />
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}
        {!summary && data.affected_metrics.length > 0 && (
          <>
            <dt>Затронутые показатели</dt>
            <dd>{data.affected_metrics.join(', ')}</dd>
          </>
        )}
      </dl>
    </section>
  )
}
