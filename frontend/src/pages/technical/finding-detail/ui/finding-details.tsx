import { SectionCard } from '@/shared/ui'
import { FindingRow } from '@/entities/finding'
import { RestrictedResults } from '@/entities/result-access'
import type { ApiClient } from '@/shared/api'
import { findingSourceUrl } from '../model/finding-links'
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
  scope,
  canReadPipeline,
}: {
  finding: FindingDetail
  api: ApiClient
  scope: URLSearchParams
  canReadPipeline: boolean
}) {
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

  return (
    <>
      <RestrictedResults redactions={finding.redactions} />
      <div className="cp-finding-detail__columns">
        <SectionCard title="Правило и место">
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
              Пакет: <code>{finding.package.purl}</code>
              {finding.package.version && `, ${finding.package.version}`}
            </p>
          )}
        </SectionCard>
        <SectionCard
          title={resolved ? 'Исправление зафиксировано' : 'Что проверить'}
        >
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
        </SectionCard>
      </div>
      <FindingReport
        report={finding.report}
        scope={scope}
        canReadPipeline={canReadPipeline}
      />
      <FindingDecisions finding={finding} api={api} />
    </>
  )
}
