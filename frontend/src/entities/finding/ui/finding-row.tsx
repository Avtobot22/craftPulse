import type { components, OpenCodes } from '@/shared/api'
import { contractLabel, technicalLabels } from '@/shared/config'
import { FindingStatus } from './finding-status'
import { formatFindingLocation } from '../lib/finding-location'
import { findingRuleTitle, findingSeverity } from '../lib/finding-presentation'

type FindingRowData = Pick<
  OpenCodes<components['schemas']['Finding']>,
  'finding_kind' | 'rule_id' | 'location' | 'severity' | 'state' | 'confidence'
>

export function FindingRow({
  finding,
  locationUrl,
}: {
  finding: FindingRowData
  locationUrl?: string | undefined
}) {
  const { location, severity } = finding
  const { mapped, native } = findingSeverity(severity)
  const ruleTitle = findingRuleTitle(finding.finding_kind, finding.rule_id)
  return (
    <div>
      <div>
        <strong>
          {ruleTitle === finding.rule_id ? <code>{ruleTitle}</code> : ruleTitle}
        </strong>
        {ruleTitle !== finding.rule_id && (
          <>
            {', '}
            <code>{finding.rule_id}</code>
          </>
        )}
      </div>
      <div>
        {contractLabel(technicalLabels.findingKind, finding.finding_kind)}
      </div>
      {location && (
        <div>
          {locationUrl ? (
            <a href={locationUrl}>
              <code>{formatFindingLocation(location)}</code>
            </a>
          ) : (
            <code>{formatFindingLocation(location)}</code>
          )}
        </div>
      )}
      {mapped && <div>Серьёзность craftPulse: {mapped}</div>}
      {native && (
        <div>
          Уровень инструмента: {native}
          {severity.native !== native && (
            <>
              {', '}
              <code>{severity.native}</code>
            </>
          )}
        </div>
      )}
      {!native && !mapped && <div>Уровень не указан</div>}
      {severity.mapping_version != null && mapped && (
        <div>Версия сопоставления: {severity.mapping_version}</div>
      )}
      {finding.confidence && <div>Уверенность: {finding.confidence}</div>}
      <div>
        <FindingStatus state={finding.state} prefix="Состояние: " />
      </div>
    </div>
  )
}
