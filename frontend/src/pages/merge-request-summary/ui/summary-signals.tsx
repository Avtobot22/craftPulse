import { generatePath } from 'react-router'
import {
  findingRuleTitle,
  findingSeverity,
  formatFindingLocation,
} from '@/entities/finding'
import type { components, OpenCodes } from '@/shared/api'
import { contractLabel, routePaths, technicalLabels } from '@/shared/config'
import { InspectionLink, EmptyState } from '@/shared/ui'
import { summaryComparisonLink } from '../model/comparison-link'

type Item = OpenCodes<components['schemas']['SummaryItem']>

const sections = [
  { kind: 'new', title: 'Новые находки' },
  { kind: 'resolved', title: 'Устранённые находки' },
  { kind: 'newly_observed', title: 'Впервые замечено без сравнения' },
  { kind: 'accepted', title: 'Находки с действующим исключением' },
  { kind: 'unchanged', title: 'Находки без изменений' },
] satisfies {
  kind: components['schemas']['SummaryItem']['item_kind']
  title: string
}[]

const modes = {
  import: 'Отчёт клиента',
  builtin: 'Штатный профиль',
} satisfies Record<
  NonNullable<components['schemas']['SummaryItem']['mode']>,
  string
>

const findingKinds: Record<string, string> = {
  code: 'code',
  sast: 'security',
  sca: 'dependency',
  secrets: 'secret',
  iac: 'iac',
  docs: 'docs',
  openapi: 'openapi',
}

export function SummarySignals({
  items,
  hasBase,
  canReadFindings,
  comparisonSearch,
  findingSearch,
}: {
  items: Item[]
  hasBase: boolean
  canReadFindings: boolean
  comparisonSearch: URLSearchParams
  findingSearch: URLSearchParams
}) {
  const groups = sections.filter(
    ({ kind }) => hasBase || kind === 'accepted' || kind === 'newly_observed',
  )
  const hasFindingRows = items.some(({ item_kind }) =>
    sections.some(({ kind }) => kind === item_kind),
  )
  return groups.map(({ kind, title }) => {
    const group = items.filter((item) => item.item_kind === kind)
    const ranked =
      kind === 'new'
        ? group
            .filter(({ rank }) => rank !== null && rank >= 1 && rank <= 5)
            .sort((left, right) => (left.rank ?? 0) - (right.rank ?? 0))
        : []
    const rest = group.filter((item) => !ranked.includes(item))
    const renderItem = (item: Item) => (
      <SignalItem
        key={item.item_no}
        item={item}
        canReadFindings={canReadFindings}
        comparisonSearch={comparisonSearch}
        findingSearch={findingSearch}
      />
    )

    if (group.length === 0) {
      if (kind === (hasBase ? 'new' : 'newly_observed') && !hasFindingRows)
        return (
          <EmptyState
            key={kind}
            title="В доступных результатах нет находок для разбора. Состав проверок указан рядом."
          />
        )
      return null
    }
    if (kind === 'unchanged') {
      return (
        <details className="cp-summary-technical" key={kind}>
          <summary>
            {title} · {group.length}
          </summary>
          <ul>{rest.map(renderItem)}</ul>
        </details>
      )
    }
    return (
      <section key={kind}>
        <h3>{title}</h3>
        {ranked.length > 0 && (
          <>
            <h4 id="summary-priority-heading">Приоритетные находки</h4>
            <ol
              aria-labelledby="summary-priority-heading"
              className="cp-summary-priority"
            >
              {ranked.map(renderItem)}
            </ol>
          </>
        )}
        {rest.length > 0 && <ul>{rest.map(renderItem)}</ul>}
      </section>
    )
  })
}

function SignalItem({
  item,
  canReadFindings,
  comparisonSearch,
  findingSearch,
}: {
  item: Item
  canReadFindings: boolean
  comparisonSearch: URLSearchParams
  findingSearch: URLSearchParams
}) {
  const {
    finding_id,
    rule_id,
    rank,
    location,
    severity,
    analysis_kind,
    mode,
    item_kind,
    item_no,
  } = item
  const findingPath =
    finding_id &&
    generatePath(routePaths.findingDetail, {
      findingId: encodeURIComponent(finding_id),
    })
  const context = new URLSearchParams(findingSearch)
  if (
    analysis_kind &&
    Object.hasOwn(technicalLabels.analysisKind, analysis_kind)
  )
    context.set('analysis_kind', analysis_kind)
  const title = rule_id
    ? findingRuleTitle(
        analysis_kind ? (findingKinds[analysis_kind] ?? '') : '',
        rule_id,
      )
    : 'Находка'
  const rule = title === rule_id ? <code>{rule_id}</code> : title
  const mappedSeverity =
    severity && Object.hasOwn(technicalLabels.severity, severity)
      ? severity
      : null
  const level = findingSeverity({
    native: mappedSeverity === null ? severity : null,
    mapped: mappedSeverity,
    mapping_version: null,
  })
  const severityLabel =
    level.mapped ??
    (level.native ? `Уровень анализатора · ${level.native}` : undefined)

  return (
    <li
      id={
        item_kind === 'new' && finding_id ? `finding-${finding_id}` : undefined
      }
    >
      {item_kind === 'new' && rank !== null && rank >= 1 && rank <= 5 && (
        <strong>Приоритет {rank} · </strong>
      )}
      {canReadFindings && findingPath ? (
        <InspectionLink
          id={`summary-item-${String(item_no)}`}
          to={{ pathname: findingPath, search: context.toString() }}
        >
          {rule}
        </InspectionLink>
      ) : (
        rule
      )}
      {rule_id && rule_id !== title && (
        <>
          {' '}
          · <code>{rule_id}</code>
        </>
      )}
      {severityLabel && ` · ${severityLabel}`}
      {analysis_kind &&
        ` · ${contractLabel(technicalLabels.analysisKind, analysis_kind)}`}
      {mode && ` · ${contractLabel(modes, mode)}`}
      {location && (
        <>
          {' '}
          · <code>{formatFindingLocation(location)}</code>
        </>
      )}
      {item_kind === 'accepted' && ' · Принята по исключению'}
      {canReadFindings && finding_id && analysis_kind && (
        <div>
          <InspectionLink
            id={`summary-comparison-${String(item_no)}`}
            to={summaryComparisonLink(comparisonSearch, item)}
          >
            Причины изменения · {rule}
          </InspectionLink>
        </div>
      )}
    </li>
  )
}
