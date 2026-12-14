import { Distribution } from '@/shared/ui'
import { useVisualMode } from '@/shared/lib/visual-mode'
import { Button } from '@gravity-ui/uikit'
import { useState } from 'react'
import { FilteredDocuments } from './filtered-documents'
import type { ApiClient, components, DocumentCheckFilter } from '@/shared/api'

export const formats = {
  markdown: 'Markdown в Git',
  openapi: 'OpenAPI в Git',
  confluence: 'Confluence',
}
const states = {
  findings: 'С замечаниями',
  clear: 'Проверены без замечаний',
  unchecked: 'Без проверки',
  incomplete: 'Нет полного результата',
}
const tones = {
  findings: 'issue',
  clear: undefined,
  incomplete: 'partial',
  unchecked: 'muted',
} as const
const stateKeys = Object.keys(states) as (keyof typeof states)[]
type Group = components['schemas']['DocumentCheckCounts']
export function knownFormat(value: string): value is keyof typeof formats {
  return value === 'markdown' || value === 'openapi' || value === 'confluence'
}

export function DocumentCheckChart({
  api,
  project,
  rows,
}: {
  api: ApiClient
  project: string
  rows: Group[]
}) {
  const [picked, setPicked] = useState<DocumentCheckFilter>()
  const visual = useVisualMode()
  const size = (row: Group) => stateKeys.reduce((n, k) => n + row[k], 0)
  const all = rows.reduce((sum, c) => sum + size(c), 0)
  const complete = rows.reduce((sum, c) => sum + c.clear, 0)
  const findings = rows.reduce((sum, c) => sum + c.findings, 0)
  if (visual && !all) return <p>Разбивка по результатам проверки недоступна.</p>
  return (
    <section
      className={visual ? 'cp-doc-map__checks' : 'cp-doc-checks'}
      aria-label="Проверки документов по источникам"
    >
      {visual ? (
        <>
          <h3>Проверки по форматам</h3>
          <div className="cp-doc-map__score">
            <strong>
              {complete} из {all}
            </strong>
            <div>
              проверены без замечаний
              <div>
                С замечаниями · {findings} &nbsp; Без полного результата ·{' '}
                {all - complete - findings}
              </div>
            </div>
          </div>
        </>
      ) : (
        <>
          <h3>Документы требуют внимания</h3>
          <p>
            Полоса показывает доли среди доступных документов одного формата.
            Выберите группу, чтобы открыть документы.
          </p>
        </>
      )}
      {rows.map((row) => {
        const format = row.doc_format
        const title = knownFormat(format) ? formats[format] : format
        const total = size(row)
        if (!total) return null
        if (visual) {
          const selected =
            picked?.doc_format === format ? picked.check_state : undefined
          return (
            <div className="cp-doc-map__format" key={format}>
              <h4>
                {title}
                <span>{total}</span>
              </h4>
              <Distribution
                label={title}
                selected={selected}
                parts={stateKeys
                  .filter((k) => row[k] > 0)
                  .map((k) => ({
                    key: k,
                    label: states[k],
                    tone: tones[k],
                    count: row[k],
                    accessibleName: [title, states[k], row[k]].join(', '),
                  }))}
                onSelect={
                  knownFormat(format)
                    ? (key) => {
                        setPicked(
                          key === selected
                            ? undefined
                            : { doc_format: format, check_state: key },
                        )
                      }
                    : undefined
                }
              />
            </div>
          )
        }
        return (
          <div key={format} className="cp-doc-checks__row">
            <h4>
              {title} <span>({total})</span>
            </h4>
            <div className="cp-doc-checks__bar" aria-hidden="true">
              {stateKeys
                .filter((k) => row[k] > 0)
                .map((k) => (
                  <i key={k} data-state={k} style={{ flexGrow: row[k] }} />
                ))}
            </div>
            <div className="cp-doc-checks__legend">
              {stateKeys
                .filter((k) => row[k] > 0)
                .map((k) =>
                  knownFormat(format) ? (
                    <Button
                      view="flat"
                      size="m"
                      type="button"
                      key={k}
                      data-state={k}
                      aria-label={
                        title + ', ' + states[k] + ', ' + String(row[k])
                      }
                      selected={
                        picked?.doc_format === format &&
                        picked.check_state === k
                      }
                      onClick={() => {
                        setPicked({ doc_format: format, check_state: k })
                      }}
                    >
                      <span
                        className="cp-doc-checks__marker"
                        aria-hidden="true"
                      />
                      {states[k]} <b>{row[k]}</b>
                    </Button>
                  ) : (
                    <span key={k}>
                      {states[k]}, {row[k]}
                    </span>
                  ),
                )}
            </div>
          </div>
        )
      })}
      {picked && (
        <FilteredDocuments
          title={
            formats[picked.doc_format] +
            (visual ? ' · ' : ', ') +
            states[picked.check_state]
          }
          api={api}
          project={project}
          filter={picked}
          onClose={() => {
            setPicked(undefined)
          }}
        />
      )}
    </section>
  )
}
