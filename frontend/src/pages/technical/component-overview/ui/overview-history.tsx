import { useState } from 'react'
import { SourceLink } from '@/entities/activity'
import type { components } from '@/shared/api'
import {
  FactBar,
  DataTable,
  HistoryDisclosure,
  SingleSelect,
  EmptyState,
  SectionCard,
} from '@/shared/ui'

type History = components['schemas']['ComponentGitHistory']
type Measure = components['schemas']['GitHistoryMeasure']
const titles: Record<string, string> = {
  human: 'Коммиты подтверждённых участников',
  bot: 'Коммиты ботов',
  unknown: 'Коммиты с неопределённым автором',
  merge: 'Коммиты слияний',
  files: 'Файлы с изменениями между двумя снимками',
  added: 'Добавлено строк в итоговом сравнении',
  deleted: 'Удалено строк в итоговом сравнении',
  binary: 'Изменено бинарных файлов',
  active_weeks: 'Доля полных недель с изменениями участников',
  top_1: 'Доля изменений файлов у одного участника',
  top_3: 'Доля изменений файлов у трёх участников',
  touches: 'Изменения файлов в основной линии истории',
  churn: 'Добавления и удаления строк по истории',
  top_decile: 'Доля оборота строк в верхних 10% изменённых файлов',
  hotspots: 'Часто меняющиеся файлы со сложными функциями',
  coupled_pairs: 'Пары файлов, менявшиеся вместе от пяти раз',
  highest_file_share: 'Максимальная доля изменений одного участника в файле',
}
const ratios = new Set(['A04', 'A17', 'C19', 'C23'])
const fmt = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
const pct = new Intl.NumberFormat('ru-RU', {
  style: 'percent',
  maximumFractionDigits: 1,
})

function Commit({
  report,
  sha,
  label,
}: {
  report: History
  sha: string
  label: string
}) {
  const url = report.commit_url?.endsWith('/' + report.sha)
    ? report.commit_url.slice(0, -report.sha.length) + sha
    : null
  return (
    <SourceLink url={url}>
      {label} <code>{sha.slice(0, 8)}</code>
    </SourceLink>
  )
}

function evidenceDetail(detail: string | undefined) {
  return detail
    ?.replace('touches=', 'изменений: ')
    .replace('max_cc=', 'макс. сложность: ')
    .replace('nloc=', 'строк кода: ')
    .replace('support=', 'совместных коммитов: ')
    .replace('union=', 'коммитов хотя бы с одним файлом: ')
    .replace('rank=', 'место по числу изменений: ')
}

function Measurement({ report, row }: { report: History; row: Measure }) {
  const formatted =
    row.value === null
      ? 'Недостаточно данных'
      : (ratios.has(row.id) ? pct : fmt).format(row.value)
  return (
    <tr>
      <td>{titles[row.measure] ?? row.measure}</td>
      <td>
        {formatted}
        {ratios.has(row.id) && <FactBar label={formatted} value={row.value} />}
      </td>
      <td>
        {row.samples}
        {row.missing > 0 && (
          <div className="cp-component-overview__note">
            Без классификации: {row.missing}
          </div>
        )}
      </td>
      <td>
        {row.evidence.length > 0 && (
          <details>
            <summary>Примеры</summary>
            <ul>
              {row.evidence.map((e, i) => (
                <li key={i}>
                  <code>{e.path}</code>
                  {e.other_path && (
                    <>
                      {' '}
                      и <code>{e.other_path}</code>
                    </>
                  )}
                  {e.value !== undefined && (
                    <>
                      {': '}
                      {(row.id === 'C19' || row.id === 'A17'
                        ? fmt
                        : row.id === 'C20' ||
                            row.id === 'C21' ||
                            row.id === 'C23'
                          ? pct
                          : fmt
                      ).format(e.value)}
                    </>
                  )}
                  {e.detail && <div>{evidenceDetail(e.detail)}</div>}
                  {e.sha && (
                    <div>
                      <Commit report={report} sha={e.sha} label="Ревизия" />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </details>
        )}
      </td>
    </tr>
  )
}

export function OverviewHistory({ reports }: { reports: readonly History[] }) {
  const [days, setDays] = useState(90)
  if (!reports.length)
    return (
      <SectionCard
        className="cp-detail-panel cp-component-overview__section"
        title="История изменений Git"
      >
        <p>
          В отчёте нет истории Git. Для её сбора запустите штатный анализ кода в
          CI на полной копии репозитория с историей коммитов. Облачная проверка
          получает только архив файлов.
        </p>
      </SectionCard>
    )
  return (
    <SectionCard
      className="cp-detail-panel cp-component-overview__section"
      title="История изменений Git"
    >
      <label>
        Период до проверенной ревизии{' '}
        <SingleSelect
          value={days}
          onValueChange={(value) => {
            setDays(Number(value))
          }}
          options={[
            { value: 30, content: '30 дней' },
            { value: 90, content: '90 дней' },
          ]}
        />
      </label>
      {reports.map((r, index) => (
        <article
          className="cp-component-overview__history-report"
          key={[r.sha, r.language, index].join('-')}
        >
          <h3>
            {r.language}{' '}
            <span className="cp-component-overview__note">
              {new Date((r.end - 1) * 1000).toLocaleDateString('ru-RU', {
                timeZone: 'UTC',
              })}
            </span>
          </h3>
          <div>
            <Commit report={r} sha={r.sha} label="Проверенная ревизия" />
          </div>
          {r.partial ? (
            <p>
              {r.reason === 'shallow_history'
                ? 'Доступна сокращённая история Git. Запустите проверку на полной копии репозитория.'
                : r.reason === 'history_limit'
                  ? 'История превышает предел одного отчёта. Данные Git для этой ревизии недоступны.'
                  : 'Проверке не удалось прочитать историю ревизии.'}
            </p>
          ) : (
            <>
              <DataTable label="Измерения Git">
                <thead>
                  <tr>
                    <th>Показатель</th>
                    <th>Значение</th>
                    <th>Размер выборки</th>
                    <th>Основание</th>
                  </tr>
                </thead>
                <tbody>
                  {r.rows
                    .filter((row) => row.days === days)
                    .map((row) => (
                      <Measurement
                        key={row.id + row.measure}
                        report={r}
                        row={row}
                      />
                    ))}
                </tbody>
              </DataTable>
              <HistoryDisclosure
                disclosureId={`git-history-${r.sha}-${r.language}-${String(index)}`}
              >
                <summary>Как рассчитаны показатели</summary>
                <p>
                  Область — файлы компонента в проверенной ревизии. Для долей по
                  участникам учитываются подтверждённые учётные записи. Для
                  горячих точек и совместных изменений используется окно 90
                  дней.
                </p>
              </HistoryDisclosure>
              <h4>Явные откаты за 90 дней</h4>
              {r.reverts.length === 30 && (
                <p>Показаны первые 30 откатов в порядке обхода истории Git.</p>
              )}
              {r.reverts.length ? (
                <ul>
                  {r.reverts.map((v) => (
                    <li key={v.sha + v.original}>
                      <code>{v.path}</code>
                      {': '}
                      <Commit
                        report={r}
                        sha={v.original}
                        label="Исходное изменение"
                      />
                      {', '}
                      <Commit report={r} sha={v.sha} label="Откат" />
                      {v.fix ? (
                        <>
                          {', '}
                          <Commit
                            report={r}
                            sha={v.fix}
                            label="Связанное исправление"
                          />
                        </>
                      ) : (
                        <>
                          {'. '}
                          Связанного исправления в просмотренной истории пока
                          нет. Проверьте перед релизом.
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState title="В этом окне у файлов компонента явных откатов не найдено." />
              )}
            </>
          )}
        </article>
      ))}
    </SectionCard>
  )
}
