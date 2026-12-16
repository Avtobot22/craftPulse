import { generatePath } from 'react-router'
import { CommitSha } from '@/entities/check-report'
import type { components } from '@/shared/api'
import { contractLabel, routePaths } from '@/shared/config'
import { InspectionLink, SectionCard } from '@/shared/ui'
import type { FindingDetail } from '../model/finding-links'

type Report = components['schemas']['FindingDetail']['report']

const reportModes = {
  import: 'Отчёт клиента',
  builtin: 'Штатный профиль',
} satisfies Record<NonNullable<Report['mode']>, string>

const completenessLabels = {
  complete: 'Полный',
  partial: 'Частичный',
  unknown: 'Неизвестна',
} satisfies Record<Report['completeness'], string>

export function FindingReport({
  report,
  scope,
  canReadPipeline,
}: {
  report: FindingDetail['report']
  scope: URLSearchParams
  canReadPipeline: boolean
}) {
  return (
    <SectionCard title="Источник проверки">
      <dl className="cp-finding-detail__facts">
        <div>
          <dt>Инструмент</dt>
          <dd>{report.producer}</dd>
        </div>
        {report.producer_version && (
          <div>
            <dt>Версия инструмента</dt>
            <dd>{report.producer_version}</dd>
          </div>
        )}
        {report.profile_id && (
          <div>
            <dt>Профиль проверки</dt>
            <dd>
              <code>{report.profile_id}</code>
            </dd>
          </div>
        )}
        {report.mode && (
          <div>
            <dt>Режим</dt>
            <dd>{contractLabel(reportModes, report.mode)}</dd>
          </div>
        )}
        {report.sha && (
          <div>
            <dt>Коммит</dt>
            <dd>
              <CommitSha sha={report.sha} />
            </dd>
          </div>
        )}
        <div>
          <dt>Полнота отчёта</dt>
          <dd>{contractLabel(completenessLabels, report.completeness)}</dd>
        </div>
        {report.rules_version && (
          <div>
            <dt>Версия правил</dt>
            <dd>{report.rules_version}</dd>
          </div>
        )}
        {report.db_version && (
          <div>
            <dt>Версия базы</dt>
            <dd>{report.db_version}</dd>
          </div>
        )}
        <div>
          <dt>ID отчёта</dt>
          <dd>
            <code>{report.id}</code>
          </dd>
        </div>
      </dl>
      {canReadPipeline && report.pipeline_id && (
        <InspectionLink
          id="finding-pipeline"
          to={{
            pathname: generatePath(routePaths.pipeline, {
              pipelineId: report.pipeline_id,
            }),
            search: scope.toString(),
          }}
        >
          Открыть запуск CI на этом коммите
        </InspectionLink>
      )}
    </SectionCard>
  )
}
