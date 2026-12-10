import { Button } from '@gravity-ui/uikit'
import { useState } from 'react'
import { FilteredDocuments } from './filtered-documents'
import type { ApiClient, components, DocumentCheckFilter } from '@/shared/api'

const formats = {
  markdown: 'Git · Markdown',
  openapi: 'Git · OpenAPI',
  confluence: 'Confluence',
}
const states = {
  findings: 'С замечаниями',
  clear: 'Проверены без замечаний',
  unchecked: 'Без проверки',
  incomplete: 'Нет полного результата',
}
const stateKeys = Object.keys(states) as (keyof typeof states)[]
type Group = components['schemas']['DocumentCheckCounts']
function knownFormat(value: string): value is keyof typeof formats {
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
  return (
    <section
      className="cp-doc-checks"
      aria-label="Проверки документов по источникам"
    >
      <h3>Документы требуют внимания</h3>
      <p>
        Полоса показывает доли среди доступных документов одного формата.
        Выберите группу, чтобы открыть документы.
      </p>
      {rows.map((row) => {
        const format = row.doc_format
        const title = knownFormat(format) ? formats[format] : format
        const total = stateKeys.reduce((n, k) => n + row[k], 0)
        if (!total) return null
        return (
          <div key={format} className="cp-doc-checks__row">
            <h4>
              {title} <span>· {total}</span>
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
                        title + ' · ' + states[k] + ' · ' + String(row[k])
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
                      {states[k]} · {row[k]}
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
            formats[picked.doc_format] + ' · ' + states[picked.check_state]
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
