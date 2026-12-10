import { FlowChart } from './metric-block'
import { ReportHighlights } from './report-highlights'
import type { ApiClient } from '@/shared/api'
import type { TeamReportScope } from '@/shared/config'
import type { ReportBlockProps } from '../model/metrics'
import { CompletenessBlock } from './completeness-block'
import { CycleTimeBlock } from './cycle-time-block'
import { FlowBalanceBlock } from './flow-balance-block'
import { ReopeningsBlock, TargetComplianceBlock } from './outcome-metrics-block'
import { ThroughputBlock } from './throughput-block'
import { CrossMetricsBlock } from './cross-metrics-block'
import { TeamMRQueue } from './team-mr-queue'
import { TechnicalChecksBlock } from './technical-checks-block'
import { WorkAgeBlock } from './work-age-block'
import { WorkflowEvidenceBlock } from './workflow-evidence-block'

export function ReportBlocks({
  block,
  api,
  canReadVersions,
  canReadTasks,
  canReadMRs = false,
  queueProjects,
}: {
  block: ReportBlockProps
  api: ApiClient
  canReadVersions: boolean
  canReadTasks?: boolean
  canReadMRs?: boolean
  queueProjects?: TeamReportScope['projects']
}) {
  return (
    <div className="cp-team-report__blocks" key={block.report.revision.id}>
      <ReportHighlights block={block} />
      {block.report.metrics.length > 0 && (
        <>
          <ThroughputBlock block={block} api={api} />
          <CycleTimeBlock
            block={block}
            api={api}
            canReadTasks={canReadTasks ?? false}
          />
          <FlowBalanceBlock block={block} />
          {canReadTasks && <WorkflowEvidenceBlock block={block} />}
          {canReadMRs && <WorkflowEvidenceBlock block={block} review />}
          {canReadMRs &&
            block.report.metrics.some(
              (series) => series.metric_id === 'A09',
            ) && (
              <section
                className="cp-team-report__block"
                aria-label="После ревью до слияния"
              >
                <FlowChart
                  block={block}
                  chartId="review-to-merge"
                  title="После ревью до слияния"
                  summary="Медиана и 85-й процентиль по слитым MR с подтверждённым ревью. Точка ведёт к выборке изменений."
                  metricIds={['A09']}
                />
              </section>
            )}
          <WorkAgeBlock
            block={block}
            api={api}
            canReadTasks={canReadTasks ?? false}
          />
          <TargetComplianceBlock
            block={block}
            api={api}
            canReadVersions={canReadVersions}
          />
          <ReopeningsBlock block={block} />
        </>
      )}
      {canReadTasks !== undefined && (
        <CrossMetricsBlock
          block={block}
          api={api}
          canReadTasks={canReadTasks}
        />
      )}
      {canReadTasks !== undefined && (
        <TechnicalChecksBlock
          block={block}
          api={api}
          canReadTasks={canReadTasks}
          canReadMRs={canReadMRs}
        />
      )}
      {queueProjects && (
        <TeamMRQueue api={api} report={block.report} projects={queueProjects} />
      )}
      {block.report.metrics.length > 0 && <CompletenessBlock block={block} />}
    </div>
  )
}
