import { useInfiniteQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { SourceLink } from '@/entities/activity'
import { RestrictedResults } from '@/entities/result-access'
import { projectDocumentsByCheck } from '@/shared/api'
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

function CheckDocuments({
  api,
  project,
  filter,
  onClose,
}: {
  api: ApiClient
  project: string
  filter: DocumentCheckFilter
  onClose: () => void
}) {
  const query = useInfiniteQuery({
    ...projectDocumentsByCheck(api, project, filter),
    refetchOnMount: 'always',
  })
  const pages =
    query.isError || !query.isFetchedAfterMount ? [] : (query.data?.pages ?? [])
  return (
    <section
      className="cp-doc-checks__detail"
      aria-label="Выбранные документы"
      aria-live="polite"
    >
      <h4>
        {formats[filter.doc_format]} · {states[filter.check_state]}
      </h4>
      <button type="button" onClick={onClose}>
        Закрыть список
      </button>
      {query.isError ? (
        <p>
          Не удалось загрузить документы.{' '}
          <button type="button" onClick={() => void query.refetch()}>
            Повторить
          </button>
        </p>
      ) : pages.length === 0 ? (
        <p>Загружаем документы…</p>
      ) : (
        <>
          {pages[0]?.data.length === 0 && (
            <p>В этой группе больше нет доступных документов.</p>
          )}
          <ul>
            {pages
              .flatMap((page) => page.data)
              .map(({ document, service_name }) => (
                <li key={document.id}>
                  <SourceLink url={document.source_url}>
                    {document.title ?? document.path ?? 'Документ'}
                  </SourceLink>
                  <small>
                    {service_name}
                    {document.open_violations != null &&
                      ' · замечаний: ' + String(document.open_violations)}
                  </small>
                </li>
              ))}
          </ul>
          {query.hasNextPage && (
            <button
              type="button"
              disabled={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
            >
              Ещё документы
            </button>
          )}
          {pages[0] && (
            <RestrictedResults
              access_limited={pages[0].access_limited}
              access_notes={pages[0].access_notes}
            />
          )}
        </>
      )}
    </section>
  )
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
      <h3>Какие документы требуют внимания</h3>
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
                    <button
                      type="button"
                      key={k}
                      data-state={k}
                      aria-label={
                        title + ' · ' + states[k] + ' · ' + String(row[k])
                      }
                      aria-pressed={
                        picked?.doc_format === format &&
                        picked.check_state === k
                      }
                      onClick={() => {
                        setPicked({ doc_format: format, check_state: k })
                      }}
                    >
                      {states[k]} <b>{row[k]}</b>
                    </button>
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
        <CheckDocuments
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
