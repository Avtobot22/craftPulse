import {
  DataTable,
  HistoryDisclosure,
  EmptyState,
  SectionTitle,
} from '@/shared/ui'
import { MetricValue, percentileScale } from '@/entities/metric'
import type { components, OpenCodes } from '@/shared/api'
import './documentation-quality.css'

type Quality = OpenCodes<components['schemas']['DocumentationQuality']>
type Impact = OpenCodes<components['schemas']['DocumentationImpactEvidence']>
type Measurement = Pick<Quality['metrics'][number], 'metric_id' | 'estimator'>

const metricNames: Readonly<Record<string, string>> = {
  D02: 'Документы, которые удалось разобрать',
  D04: 'Указаны назначение и аудитория',
  'D08/count': 'Просроченные проверки документов',
  'D08/share': 'Доля просроченных проверок',
  'D09/p50': 'Возраст содержания, медиана',
  'D09/p85': 'Возраст содержания, p85',
  D12: 'Документы вне заданной навигации',
  'D13/rules': 'Нарушения структуры',
  'D13/affected_documents': 'Документы с нарушениями структуры',
  'D13/share': 'Доля документов с нарушениями структуры',
  'D14/operations': 'Операции API с описаниями',
  'D14/parameters': 'Параметры API с описаниями',
  D17: 'Изменённые операции API с незакрытой проверкой инструкции',
  D18: 'Документы с ревью текущей версии',
}

const impactLabels: Readonly<Record<Impact['state'], string>> = {
  needs_review: 'Требуется проверка',
  anchor_missing: 'Раздел не найден',
  reviewed: 'Проверка подтверждена',
  unknown: 'Недостаточно данных',
}

const unavailableLabels: Readonly<Record<string, string>> = {
  base_unavailable: 'Нет доступного базового коммита для сравнения.',
  invalid_policy: 'Проверьте настройки в .craftpulse/docs-quality.json.',
  not_configured: 'Пары файлов и инструкций не настроены.',
}

function metricName(metric: Measurement) {
  const key = [metric.metric_id, metric.estimator].filter(Boolean).join('/')
  return metricNames[key] ?? metric.metric_id
}

function QualityMetrics({
  metrics,
  rootId,
}: {
  metrics: Quality['metrics']
  rootId: string
}) {
  return (
    <DataTable label="Показатели качества документации">
      <thead>
        <tr>
          <th scope="col">Показатель</th>
          <th scope="col">Значение</th>
          <th scope="col">Документы</th>
        </tr>
      </thead>
      <tbody>
        {metrics.map((metric) => (
          <tr
            key={[metric.metric_id, metric.estimator, metric.group].join('/')}
          >
            <th scope="row">
              {metricName(metric)}
              {metric.group && `, ${metric.group}`}
            </th>
            <td>
              <MetricValue
                scale={percentileScale(metrics, metric)}
                value={metric.value}
                showBreakdown
              />
            </td>
            <td>
              {metric.evidence.length > 0 && (
                <HistoryDisclosure
                  disclosureId={JSON.stringify([
                    rootId,
                    metric.metric_id,
                    metric.estimator,
                    metric.group,
                  ])}
                >
                  <summary>Открыть список</summary>
                  <ul>
                    {metric.evidence.map(({ id, label, url }) => (
                      <li key={id}>
                        {url ? <a href={url}>{label}</a> : label}
                      </li>
                    ))}
                  </ul>
                </HistoryDisclosure>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  )
}

function SourceFile({ impact }: { impact: Impact }) {
  return (
    <>
      {impact.source_path}
      {impact.operation && (
        <>
          {', '}
          <code>{impact.operation}</code>
        </>
      )}
      {(impact.before_url ?? impact.after_url) && (
        <ul className="cp-documentation-quality__versions">
          {impact.before_url && (
            <li>
              <a href={impact.before_url}>До изменения</a>
            </li>
          )}
          {impact.after_url && (
            <li>
              <a href={impact.after_url}>После изменения</a>
            </li>
          )}
        </ul>
      )}
    </>
  )
}

function Instructions({ root }: { root: Quality }) {
  if (root.impact_state !== 'compared') {
    const message = root.impact_state && unavailableLabels[root.impact_state]
    return message ? <EmptyState title={message} /> : null
  }
  if (root.impact.length === 0) {
    return (
      <EmptyState
        title={
          root.impact_limited
            ? 'Нет доступных изменений инструкций.'
            : 'У настроенных пар файлов и инструкций нет изменений.'
        }
      />
    )
  }
  return (
    <>
      <h4>Что проверить в инструкциях</h4>
      {root.base_sha && (
        <p>
          Сравнение <code>{root.base_sha}</code> → <code>{root.sha}</code>
        </p>
      )}
      {root.impact_limited && <p>Часть инструкций недоступна.</p>}
      <ul className="cp-documentation-quality__impact">
        {root.impact.map((impact) => (
          <li
            key={[
              impact.source_path,
              impact.document_path,
              impact.operation,
            ].join('\0')}
          >
            <strong>
              {impactLabels[impact.state] ?? 'Недостаточно данных'}
            </strong>
            <dl>
              <dt>Что изменилось</dt>
              <dd>
                <SourceFile impact={impact} />
              </dd>
              <dt>Инструкция</dt>
              <dd>
                {impact.document_url ? (
                  <a href={impact.document_url}>{impact.document_path}</a>
                ) : (
                  impact.document_path
                )}
                {impact.anchor && (
                  <>
                    {', '}
                    <code>#{impact.anchor}</code>
                  </>
                )}
              </dd>
              <dt>Владелец</dt>
              <dd>{impact.owner}</dd>
              <dt>Проверить</dt>
              <dd>{impact.check}</dd>
            </dl>
            {impact.source_sha256 && impact.document_sha256 && (
              <HistoryDisclosure
                disclosureId={JSON.stringify([
                  root.root_id,
                  impact.source_path,
                  impact.document_path,
                  impact.anchor,
                ])}
              >
                <summary>Хеши для подтверждения проверки</summary>
                <dl>
                  <dt>Исходный файл или операция</dt>
                  <dd>
                    <code>{impact.source_sha256}</code>
                  </dd>
                  <dt>Инструкция</dt>
                  <dd>
                    <code>{impact.document_sha256}</code>
                  </dd>
                </dl>
              </HistoryDisclosure>
            )}
          </li>
        ))}
      </ul>
    </>
  )
}

export function DocumentationQuality({ roots }: { roots: Quality[] }) {
  return (
    <section
      className="cp-documentation-quality"
      aria-labelledby="documentation-quality-heading"
    >
      <SectionTitle id="documentation-quality-heading">
        Качество документации Git
      </SectionTitle>
      {roots.map((root) => (
        <section
          key={root.root_id}
          aria-label={root.path_prefix || 'Корень репозитория'}
        >
          <h3>{root.path_prefix || 'Корень репозитория'}</h3>
          <p>
            Версия <code>{root.sha}</code>
          </p>
          <Instructions root={root} />
          <HistoryDisclosure disclosureId={root.root_id}>
            <summary>Показатели и документы</summary>
            <QualityMetrics metrics={root.metrics} rootId={root.root_id} />
          </HistoryDisclosure>
        </section>
      ))}
    </section>
  )
}
