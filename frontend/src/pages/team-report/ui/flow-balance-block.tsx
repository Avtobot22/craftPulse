import { SectionDivider } from '@/shared/ui'
import type { ReportBlockProps } from '../model/metrics'
import { FlowChart } from './metric-block'

export function FlowBalanceBlock({ block }: { block: ReportBlockProps }) {
  return (
    <section
      className="cp-team-report__block"
      aria-labelledby="team-report-balance"
    >
      <SectionDivider id="team-report-balance">
        Баланс потока и незавершённая работа
      </SectionDivider>
      <div className="cp-team-report__charts">
        <FlowChart
          block={block}
          chartId="demand"
          title="Приток и очередь до старта"
          summary="Созданные задачи за интервал и задачи, ожидающие первого старта на конец интервала. Дата создания берётся из трекера. Группировка по команде использует структуру отчёта."
          metricIds={['T01', 'T02']}
        />
        <FlowChart
          block={block}
          chartId="backlog-age"
          title="Сколько задачи ждут старта"
          summary="Медиана и 85-й процентиль возраста задач в очереди на конец интервала."
          metricIds={['T03']}
        />
        <FlowChart
          block={block}
          chartId="lead-time"
          title="Сколько ждёт заказчик"
          summary="От создания до первого принятого завершения. Выберите точку, чтобы открыть задачи периода."
          metricIds={['T09']}
        />
        <FlowChart
          block={block}
          chartId="balance"
          title="Баланс потока"
          summary="Начатые и впервые завершённые задачи на одной шкале. Баланс показан по T18."
          metricIds={['T18', 'T04', 'T05']}
        />
        <FlowChart
          block={block}
          chartId="wip"
          title="Задачи в работе и блокировки"
          summary="Заблокированные задачи входят в общее число задач в работе (WIP)."
          metricIds={['T12', 'T13']}
        />
      </div>
    </section>
  )
}
