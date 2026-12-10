import { EmptyState } from '@/shared/ui'
import { SourceLink } from '@/entities/activity'
import { formatFindingLocation } from '@/entities/finding'
import type { components, OpenCodes } from '@/shared/api'
import { contractLabel } from '@/shared/config'

type Report = OpenCodes<components['schemas']['ComponentCloneReport']>

const states = {
  observed: 'Два фрагмента одной группы дубликатов.',
  observed_partial:
    'Два фрагмента одной группы дубликатов из частичного отчёта.',
  no_duplicates: 'В проанализированных строках дубликаты не найдены.',
  report_unavailable: 'Наблюдения из последнего отчёта недоступны.',
  report_incomplete: 'Отчёт неполный. Наличие дубликатов не установлено.',
  scope_unverified: 'Объём проверенного кода не подтверждён.',
  no_analyzed_lines: 'В отчёте нет проанализированных строк.',
  locations_unavailable:
    'В отчёте есть дубликаты, но две позиции одной группы недоступны.',
} satisfies Record<
  components['schemas']['ComponentCloneReport']['state'],
  string
>

const languages = {
  go: 'Go',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  python: 'Python',
}

export function OverviewClones({ reports }: { reports: readonly Report[] }) {
  return (
    <section
      className="cp-surface cp-detail-panel cp-component-overview__section"
      aria-labelledby="overview-clones-heading"
    >
      <h2 id="overview-clones-heading">Дублирование кода (jscpd)</h2>
      {reports.length === 0 ? (
        <EmptyState title="Нет доступного отчёта штатной проверки jscpd." />
      ) : (
        <ul className="cp-component-overview__function-list">
          {reports.map((report, index) => (
            <li className="cp-surface cp-component-overview__card" key={index}>
              {report.language && (
                <h3>{contractLabel(languages, report.language)}</h3>
              )}
              <p>
                {Object.hasOwn(states, report.state)
                  ? contractLabel(states, report.state)
                  : 'Результат проверки дублирования недоступен.'}
              </p>
              {report.locations.length === 2 && (
                <ul aria-label="Фрагменты на одном коммите">
                  {report.locations.map((location) => {
                    const label = formatFindingLocation(location)
                    return (
                      <li key={label}>
                        <SourceLink url={location.source_url ?? null}>
                          {label}
                        </SourceLink>
                      </li>
                    )
                  })}
                </ul>
              )}
              {report.commit_url && (
                <SourceLink url={report.commit_url}>
                  Открыть проверенный коммит
                </SourceLink>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
