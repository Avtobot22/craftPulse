import { useVisualMode } from '@/shared/lib/visual-mode'
import { Button, Label } from '@gravity-ui/uikit'
import { useState } from 'react'
import type { ComponentProps } from 'react'
import { generatePath } from 'react-router'
import { CommitSha } from '@/entities/check-report'
import type { components, OpenCodes } from '@/shared/api'
import { contractLabel, routePaths, technicalLabels } from '@/shared/config'
import {
  DataTable,
  EmptyState,
  InspectionLink,
  StatusTime,
  SectionCard,
} from '@/shared/ui'

type Baseline = OpenCodes<components['schemas']['BaselineList']['data'][number]>

const reasons: Record<string, string> = {
  full_run_missing:
    'Нет полного прогона основной ветки. Запустите проверки на основной ветке.',
  scan_incomplete:
    'Проверка выполнена частично. Проверьте конфигурацию отчёта и повторите полный прогон.',
  scan_failed:
    'Проверка завершилась ошибкой. Откройте лог задания CI и повторите проверку после исправления.',
}

const languages = {
  go: 'Go',
  javascript: 'JavaScript',
  js: 'JavaScript',
  typescript: 'TypeScript',
  python: 'Python',
}

function componentTitle(row: Baseline) {
  if (row.component_path_prefix === undefined) return 'Компонент проверки'
  return row.component_path_prefix ? (
    <code>{row.component_path_prefix}</code>
  ) : (
    'Весь репозиторий'
  )
}

const themes: Record<string, ComponentProps<typeof Label>['theme']> = {
  ready: 'success',
  pending: 'warning',
  failed: 'danger',
}

function BaselineStatus({ state, reason_code, report_id }: Baseline) {
  if (state === 'ready' && !report_id)
    return <Label theme="warning">Нет отчёта для сравнения</Label>
  return (
    <>
      <Label
        theme={
          (Object.hasOwn(themes, state) ? themes[state] : undefined) ??
          'unknown'
        }
      >
        {contractLabel(technicalLabels.baselineState, state)}
      </Label>
      {reason_code ? (
        <p>{contractLabel(reasons, reason_code)}</p>
      ) : (
        state !== 'ready' && (
          <p>Проверьте итог последнего запуска основной ветки.</p>
        )
      )}
    </>
  )
}

function rowKey({ component_id, language, analysis_kind }: Baseline) {
  return [component_id, language, analysis_kind]
    .map(encodeURIComponent)
    .join('/')
}

export function BaselineMatrix({
  rows: all,
  projectId,
  context,
  canReadFindings,
}: {
  rows: Baseline[]
  projectId: string
  context: URLSearchParams
  canReadFindings: boolean
}) {
  const visual = useVisualMode()
  const [onlyMissing, filter] = useState(false)
  const missing = all.filter((r) => r.state !== 'ready' || !r.report_id)
  const filtered = visual && onlyMissing && missing.length > 0
  const rows = filtered ? missing : all
  const [view, setView] = useState<'list' | 'matrix'>('list')
  const checks = [...new Set(rows.map(({ analysis_kind }) => analysis_kind))]
  const components = new Map<string, Baseline[]>()
  for (const row of rows) {
    const group = components.get(row.component_id) ?? []
    group.push(row)
    components.set(row.component_id, group)
  }

  if (!rows.length)
    return (
      <EmptyState
        reason="history"
        title="В проекте пока нет базовых линий."
        description="Подтвердите матрицу проверок и выполните полный прогон основной ветки."
      />
    )
  return (
    <>
      {visual && (
        <SectionCard
          className="pv-card"
          title={
            <>
              Готовы к сравнению · {all.length - missing.length} из {all.length}
            </>
          }
          actions={
            missing.length > 0 && (
              <button
                className="pv-text"
                aria-pressed={filtered}
                onClick={() => {
                  filter(!filtered)
                }}
              >
                {filtered
                  ? 'Все проверки'
                  : 'Без базы · ' + String(missing.length)}
              </button>
            )
          }
        >
          <span className="pv-track pv-wait">
            <i
              className="pv-ok"
              style={{
                width:
                  String((100 * (all.length - missing.length)) / all.length) +
                  '%',
              }}
            />
          </span>
        </SectionCard>
      )}
      {(checks.length > 1 || view === 'matrix') && (
        <div
          role="group"
          aria-label="Вид базовых линий"
          className="cp-surface cp-baselines__view"
        >
          <Button
            size="m"
            selected={view === 'list'}
            onClick={() => {
              setView('list')
            }}
          >
            Список
          </Button>
          <Button
            size="m"
            selected={view === 'matrix'}
            onClick={() => {
              setView('matrix')
            }}
          >
            Компоненты × проверки
          </Button>
        </div>
      )}
      {view === 'matrix' && checks.length > 1 ? (
        <DataTable
          className="cp-baselines__matrix"
          label="Компоненты и проверки"
          bounded
        >
          <thead>
            <tr>
              <th scope="col">Компонент</th>
              {checks.map((check) => (
                <th scope="col" key={check}>
                  {contractLabel(technicalLabels.analysisKind, check)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...components].map(([component, group]) => (
              <tr key={component}>
                <th scope="row">{group[0] && componentTitle(group[0])}</th>
                {checks.map((check) => {
                  const entries = group.filter(
                    (row) => row.analysis_kind === check,
                  )
                  return (
                    <td key={check}>
                      {!entries.length
                        ? 'Нет данных'
                        : entries.map((row) => (
                            <div
                              key={rowKey(row)}
                              className="cp-baselines__cell"
                            >
                              {row.language && (
                                <small>
                                  {contractLabel(languages, row.language)}
                                </small>
                              )}
                              <BaselineStatus {...row} />
                              {row.established_at && (
                                <StatusTime value={row.established_at} />
                              )}
                              {row.report_id && (
                                <InspectionLink
                                  id={`matrix-baseline-${rowKey(row)}`}
                                  to={{
                                    pathname: generatePath(
                                      routePaths.baselineReport,
                                      { projectId, reportId: row.report_id },
                                    ),
                                    search: context.toString(),
                                  }}
                                >
                                  Открыть отчёт
                                </InspectionLink>
                              )}
                            </div>
                          ))}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : (
        <DataTable
          className="cp-baselines__matrix"
          label="Матрица базовых линий"
        >
          <thead role="rowgroup">
            <tr role="row">
              {[
                'Компонент',
                'Язык',
                'Вид анализа',
                'Состояние',
                'Ветка',
                'Отчёт',
              ].map((label) => (
                <th key={label} scope="col" role="columnheader">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {rows.map((row) => {
              const key = rowKey(row)
              const component = componentTitle(row)
              return (
                <tr key={key} role="row">
                  <th scope="row" role="rowheader">
                    {canReadFindings ? (
                      <InspectionLink
                        id={`baseline-component-${key}`}
                        to={{
                          pathname: generatePath(routePaths.componentOverview, {
                            componentId: encodeURIComponent(row.component_id),
                          }),
                          search: context.toString(),
                        }}
                      >
                        {component}
                      </InspectionLink>
                    ) : (
                      component
                    )}
                  </th>
                  <td>
                    {row.language
                      ? contractLabel(languages, row.language)
                      : 'Все языки'}
                  </td>
                  <td>
                    {contractLabel(
                      technicalLabels.analysisKind,
                      row.analysis_kind,
                    )}
                  </td>
                  <td>
                    <BaselineStatus {...row} />
                    {visual &&
                      canReadFindings &&
                      row.state === 'ready' &&
                      row.report_id &&
                      row.sha && (
                        <InspectionLink
                          id={'compare-' + key}
                          to={{
                            pathname: generatePath(
                              routePaths.technicalComparison,
                              { componentId: row.component_id },
                            ),
                            search: new URLSearchParams([
                              ...context,
                              ['base_sha', row.sha],
                              ['analysis_kind', row.analysis_kind],
                            ]).toString(),
                          }}
                        >
                          Сравнить с коммитом
                        </InspectionLink>
                      )}
                  </td>
                  <td>
                    {row.branch ? (
                      <code>{row.branch}</code>
                    ) : (
                      'Основная ветка недоступна'
                    )}
                    {row.established_at && (
                      <div>
                        <StatusTime value={row.established_at} />
                      </div>
                    )}
                  </td>
                  <td>
                    {row.report_id ? (
                      <InspectionLink
                        id={`baseline-report-${key}`}
                        to={{
                          pathname: generatePath(routePaths.baselineReport, {
                            projectId,
                            reportId: encodeURIComponent(row.report_id),
                          }),
                          search: context.toString(),
                        }}
                      >
                        Открыть отчёт{' '}
                        <span className="cp-baselines__sr-only">
                          {row.component_path_prefix}
                          {', '}
                          {contractLabel(
                            technicalLabels.analysisKind,
                            row.analysis_kind,
                          )}
                        </span>
                      </InspectionLink>
                    ) : (
                      'Нет отчёта'
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </DataTable>
      )}
    </>
  )
}

export function BaselineReport({
  reportId,
  rows,
}: {
  reportId: string
  rows: Baseline[]
}) {
  return (
    <section className="cp-section-stack" aria-label="Сведения об отчёте">
      {rows.map((row) => (
        <dl
          className="cp-surface cp-detail-panel cp-baselines__report"
          key={rowKey(row)}
        >
          <dt>Компонент</dt>
          <dd>{componentTitle(row)}</dd>
          <dt>Язык</dt>
          <dd>
            {row.language
              ? contractLabel(languages, row.language)
              : 'Все языки'}
          </dd>
          <dt>Вид анализа</dt>
          <dd>
            {contractLabel(technicalLabels.analysisKind, row.analysis_kind)}
          </dd>
          <dt>Состояние</dt>
          <dd>
            <BaselineStatus {...row} />
          </dd>
          <dt>Ветка</dt>
          <dd>{row.branch ? <code>{row.branch}</code> : 'Не определена'}</dd>
          <dt>Время установления</dt>
          <dd>
            <StatusTime value={row.established_at} />
          </dd>
        </dl>
      ))}
      <details className="cp-surface">
        <summary>Технические сведения</summary>
        <p>
          ID отчёта <code>{reportId}</code>
        </p>
        <ul>
          {rows.map((row) => (
            <li key={rowKey(row)}>
              ID компонента <code>{row.component_id}</code>
              {row.sha && (
                <>
                  {', '}
                  Коммит <CommitSha sha={row.sha} />
                </>
              )}
            </li>
          ))}
        </ul>
      </details>
    </section>
  )
}
