import { generatePath, useOutletContext, useSearchParams } from 'react-router'
import { FindingRow } from '@/entities/finding'
import { RestrictedResults } from '@/entities/result-access'
import type { ApiClient } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { routePaths } from '@/shared/config'
import { InspectionLink } from '@/shared/ui'
import {
  findingComparisonLink,
  findingSourceUrl,
  readFindingContext,
} from '../model/finding-links'
import type { FindingDetail } from '../model/finding-links'
import { FindingDecisions } from './finding-decisions'
import { FindingReport } from './finding-report'

const evidenceLabels: Record<string, string> = {
  rule_name: 'Название правила',
  target_path: 'Целевой путь',
  anchor: 'Якорь',
}

export function FindingDetails({
  finding,
  api,
}: {
  finding: FindingDetail
  api: ApiClient
}) {
  const [search] = useSearchParams()
  const context = readFindingContext(search)
  const current = useOutletContext<CurrentUser | undefined>()
  const canReadMr = current?.actions.includes('mr.read') ?? false
  const locationUrl = findingSourceUrl(finding.source_url)
  const sonarIssue = finding.report.producer.toLowerCase() === 'sonarqube'
  const secret = finding.finding_kind === 'secret'
  const resolved = finding.state === 'resolved'
  const evidence = secret
    ? []
    : Object.entries(evidenceLabels).flatMap(([key, title]) => {
        const value = finding.evidence[key]
        return value ? [{ key, title, value }] : []
      })
  const description = secret ? undefined : finding.evidence.rule_description
  const remediation = secret ? undefined : finding.evidence.remediation
  const fixedVersion =
    finding.finding_kind === 'dependency'
      ? finding.evidence.fixed_version
      : undefined
  const exceptionSearch = new URLSearchParams(search)
  exceptionSearch.set('finding_id', finding.id)
  exceptionSearch.set('state', 'pending')

  return (
    <>
      <RestrictedResults redactions={finding.redactions} />
      <div className="cp-finding-detail__columns">
        <section>
          <h2>Правило и место</h2>
          <FindingRow
            finding={finding}
            locationUrl={sonarIssue ? undefined : locationUrl}
          />
          {locationUrl && (sonarIssue || !finding.location) && (
            <p>
              <a href={locationUrl}>
                {sonarIssue
                  ? 'Открыть находку в SonarQube'
                  : 'Открыть место в источнике'}
              </a>
            </p>
          )}
          {finding.package && !secret && (
            <p>
              Пакет · <code>{finding.package.purl}</code>
              {finding.package.version && ` · ${finding.package.version}`}
            </p>
          )}
        </section>
        <section>
          <h2>{resolved ? 'Исправление зафиксировано' : 'Что проверить'}</h2>
          {resolved && (
            <p>
              Проверка больше не обнаруживает находку. Сравнение покажет, на
              каком коммите она исчезла.
            </p>
          )}
          {description && <p>{description}</p>}
          {secret && !resolved && (
            <p>
              Значение секрета скрыто. Проверьте указанное место, отзовите или
              замените секрет, удалите его из дерева и проверьте историю Git.
            </p>
          )}
          {!resolved && remediation && <p>{remediation}</p>}
          {!resolved && fixedVersion && (
            <p>
              Выберите исправленную версию из отчёта <code>{fixedVersion}</code>{' '}
              и повторите проверку.
            </p>
          )}
          {!secret && !resolved && !remediation && !fixedVersion && (
            <p>
              {locationUrl
                ? 'Откройте указанное место в источнике и сверьтесь с правилом анализатора.'
                : 'Сверьтесь с правилом анализатора в исходном отчёте.'}
            </p>
          )}
          {evidence.length > 0 && (
            <dl>
              {evidence.map(({ key, title, value }) => (
                <div key={key}>
                  <dt>{title}</dt>
                  <dd className="cp-finding-detail__evidence">{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      </div>
      <FindingReport
        report={finding.report}
        scope={context.scope}
        canReadPipeline={current?.actions.includes('ci.read') ?? false}
      />
      <FindingDecisions finding={finding} api={api} />
      <nav aria-label="Действия и связанные результаты">
        {finding.actions.includes('create_exception') && (
          <InspectionLink
            id="finding-create-exception"
            to={{
              pathname: generatePath(routePaths.exceptionCreate, {
                findingId: encodeURIComponent(finding.id),
              }),
              search: search.toString(),
            }}
          >
            Оформить исключение
          </InspectionLink>
        )}
        {finding.actions.includes('review_exception') && (
          <InspectionLink
            id="finding-review-exception"
            to={{
              pathname: generatePath(routePaths.exceptions),
              search: exceptionSearch.toString(),
            }}
          >
            Решение ревьюера
          </InspectionLink>
        )}
        <InspectionLink
          id="finding-comparison"
          to={findingComparisonLink(finding, context)}
        >
          Причины изменения результата
        </InspectionLink>
        {canReadMr && context.summary && (
          <InspectionLink id="finding-summary" to={context.summary}>
            Сводка MR
          </InspectionLink>
        )}
      </nav>
    </>
  )
}
