import { Label } from '@gravity-ui/uikit'
import type { ComponentProps, ReactNode } from 'react'
import { generatePath } from 'react-router'
import { CommitSha } from '@/entities/check-report'
import type { components, OpenCodes } from '@/shared/api'
import { contractLabel, routePaths, technicalLabels } from '@/shared/config'
import { InspectionLink, StatusTime } from '@/shared/ui'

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

function BaselineStatus({ state, reason_code }: Baseline) {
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

function MatrixCell({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <td role="cell">
      <span aria-hidden="true" className="cp-baselines__mobile-label">
        {label}
      </span>
      {children}
    </td>
  )
}

export function BaselineMatrix({
  rows,
  projectId,
  context,
  canReadFindings,
}: {
  rows: Baseline[]
  projectId: string
  context: URLSearchParams
  canReadFindings: boolean
}) {
  if (!rows.length)
    return (
      <p role="status">
        В проекте пока нет базовых линий. Подтвердите матрицу проверок и
        выполните полный прогон основной ветки.
      </p>
    )
  return (
    <table
      className="cp-baselines__matrix"
      role="table"
      aria-label="Матрица базовых линий"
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
                <span aria-hidden="true" className="cp-baselines__mobile-label">
                  Компонент
                </span>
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
              <MatrixCell label="Язык">
                {row.language
                  ? contractLabel(languages, row.language)
                  : 'Все языки'}
              </MatrixCell>
              <MatrixCell label="Вид анализа">
                {contractLabel(technicalLabels.analysisKind, row.analysis_kind)}
              </MatrixCell>
              <MatrixCell label="Состояние">
                <BaselineStatus {...row} />
              </MatrixCell>
              <MatrixCell label="Ветка">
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
              </MatrixCell>
              <MatrixCell label="Отчёт">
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
                      {row.component_path_prefix} ·{' '}
                      {contractLabel(
                        technicalLabels.analysisKind,
                        row.analysis_kind,
                      )}
                    </span>
                  </InspectionLink>
                ) : (
                  'Нет отчёта'
                )}
              </MatrixCell>
            </tr>
          )
        })}
      </tbody>
    </table>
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
    <section aria-label="Сведения об отчёте">
      {rows.map((row) => (
        <dl className="cp-baselines__report" key={rowKey(row)}>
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
      <details>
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
                  {' '}
                  · Коммит <CommitSha sha={row.sha} />
                </>
              )}
            </li>
          ))}
        </ul>
      </details>
    </section>
  )
}
