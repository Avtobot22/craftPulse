import { useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { ActivityTime, SourceLink } from '@/entities/activity'
import { RestrictedResults } from '@/entities/result-access'
import { filteredProjectDocuments, listProjectTimeline } from '@/shared/api'
import type {
  ApiClient,
  components,
  OpenCodes,
  DocumentCheckFilter,
} from '@/shared/api'
import {
  technicalScope,
  documentationCorpus,
  routePaths,
} from '@/shared/config'
import { EmptyState, ErrorState, LoadingState } from '@/shared/ui'
import { formats, states, stateKeys, knownFormat } from './document-check-chart'
import { FilteredDocuments } from './filtered-documents'
import { WikiReview } from './wiki-review'
import './document-overview.css'

type Entry = OpenCodes<components['schemas']['ProjectDocumentEntry']>
type Counts = components['schemas']['DocumentCheckCounts']
interface Props {
  api: ApiClient
  project: string
}
const label = (format: string) =>
  knownFormat(format) ? formats[format] : format
const title = (row: Entry) =>
  row.document.title ?? row.document.path ?? 'Документ'
function DocumentChecks({
  api,
  project,
  counts,
}: { counts: Counts[] } & Props) {
  const [picked, pick] = useState<DocumentCheckFilter>()
  const total = (row: Counts) => stateKeys.reduce((n, k) => n + row[k], 0)
  const all = counts.reduce((sum, c) => sum + total(c), 0)
  const complete = counts.reduce((sum, c) => sum + c.clear, 0)
  const findings = counts.reduce((sum, c) => sum + c.findings, 0)
  if (!all) return <p>Разбивка по результатам проверки недоступна.</p>
  return (
    <section
      className="cp-doc-map__checks"
      aria-label="Проверки документов по источникам"
    >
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
      {counts.map((c) => {
        const format = c.doc_format
        const name = label(format)
        const size = total(c)
        if (!size) return null
        return (
          <div key={format} className="cp-doc-map__format">
            <h4>
              {name}
              <span>{size}</span>
            </h4>
            <div className="cp-doc-map__bar" aria-hidden="true">
              {stateKeys.map(
                (k) =>
                  c[k] > 0 && (
                    <i key={k} data-state={k} style={{ flex: c[k] }} />
                  ),
              )}
            </div>
            <div className="cp-doc-map__filters">
              {stateKeys.map((k) => {
                if (!c[k]) return null
                const active =
                  picked?.doc_format === format && picked.check_state === k
                return knownFormat(format) ? (
                  <button
                    type="button"
                    key={k}
                    aria-label={[name, states[k], c[k]].join(', ')}
                    aria-pressed={active}
                    onClick={() => {
                      pick(
                        active
                          ? undefined
                          : { doc_format: format, check_state: k },
                      )
                    }}
                  >
                    <i data-state={k} />
                    {states[k]} <b>{c[k]}</b>
                  </button>
                ) : (
                  <span key={k}>
                    {states[k]} · {c[k]}
                  </span>
                )
              })}
            </div>
          </div>
        )
      })}
      {picked && (
        <FilteredDocuments
          api={api}
          project={project}
          filter={picked}
          title={
            formats[picked.doc_format] + ' · ' + states[picked.check_state]
          }
          onClose={() => {
            pick(undefined)
          }}
        />
      )}
    </section>
  )
}

function RecentVersions({
  rows,
  api,
  project,
  canReadTimeline,
  partial,
}: { rows: Entry[]; partial: boolean; canReadTimeline: boolean } & Props) {
  const [period] = useState(() => {
    const to = new Date()
    return {
      from: new Date(to.getTime() - 30 * 86400000).toISOString(),
      to: to.toISOString(),
    }
  })
  const query = useQuery({
    ...listProjectTimeline(api, project, {
      ...period,
      object_kind: 'document',
      limit: 20,
    }),
    enabled: canReadTimeline,
    refetchOnMount: 'always',
  })
  const page =
    canReadTimeline && query.isFetchedAfterMount && !query.isError
      ? query.data
      : undefined
  const [checks, toggle] = useState(false)
  const wiki = rows.flatMap((r) => {
    const d = r.document
    const date = d.source_updated_at
    if (
      !date ||
      !Number.isFinite(Date.parse(date)) ||
      Date.parse(date) < Date.parse(period.from) ||
      Date.parse(date) >= Date.parse(period.to)
    )
      return []
    return [
      {
        id: 'version-' + d.id,
        date,
        name: title(r),
        url: d.source_url,
        info: label(d.doc_format) + ' · версия ' + d.version_ref,
      },
    ]
  })
  const git = (page?.data ?? [])
    .filter(
      (e) => e.object.kind === 'document' && e.event_kind === 'version_created',
    )
    .map((e) => ({
      id: 'git-' + e.id,
      date: e.event_time,
      name: e.object.title ?? e.object.display_key ?? 'Документ',
      url: e.object.source_url,
      info: 'Git · новая версия',
    }))
  const reviewed = rows.flatMap((r) => {
    const d = r.document
    if (!d.last_checked_at) return []
    return [
      {
        id: d.id,
        date: d.last_checked_at,
        name: title(r),
        url: d.source_url,
        info:
          label(d.doc_format) +
          (d.open_violations === null
            ? ' · число замечаний неизвестно'
            : ' · замечаний ' + String(d.open_violations)),
      },
    ]
  })
  const items = (checks ? reviewed : [...wiki, ...git]).sort(
    (a, b) => Date.parse(b.date) - Date.parse(a.date),
  )
  const [more, expand] = useState(false)
  return (
    <section
      className="cp-doc-map__recent"
      aria-label="Последние события документации"
    >
      <h3>Что нового</h3>
      <div className="cp-doc-map__switch">
        <button
          type="button"
          aria-pressed={!checks}
          onClick={() => {
            toggle(false)
            expand(false)
          }}
        >
          Версии за 30 дней
        </button>
        <button
          type="button"
          aria-pressed={checks}
          onClick={() => {
            toggle(true)
            expand(false)
          }}
        >
          Последние проверки
        </button>
      </div>
      {!checks && canReadTimeline && query.isPending && (
        <p role="status">Загружаем версии Git…</p>
      )}
      {!checks && canReadTimeline && query.isError && (
        <p role="status">
          Не удалось загрузить версии Git.{' '}
          <button type="button" onClick={() => void query.refetch()}>
            Повторить
          </button>
        </p>
      )}
      {items.length > 0 ? (
        <div role="list" className="cp-doc-map__stream">
          {items.slice(0, more ? undefined : 4).map((e) => (
            <div role="listitem" key={e.id}>
              <SourceLink url={e.url}>{e.name}</SourceLink>
              <small>{e.info}</small>
              <small>
                <ActivityTime instant={e.date} />
              </small>
            </div>
          ))}
        </div>
      ) : (
        (checks || !canReadTimeline || !query.isPending) && (
          <p>
            {checks
              ? 'Нет доступных дат проверок.'
              : 'Среди загруженных документов нет версий с датой за этот период.'}
          </p>
        )
      )}
      {items.length > 4 && (
        <button
          type="button"
          aria-expanded={more}
          onClick={() => {
            expand(!more)
          }}
        >
          {more ? 'Свернуть' : 'Показать ещё ' + String(items.length - 4)}
        </button>
      )}
      {!checks && (
        <>
          <small>
            {canReadTimeline
              ? 'Текущие версии Confluence и события Git с датой в отчёте.'
              : 'Текущие версии с известной датой источника. Лента Git недоступна.'}
          </small>
          {page && (
            <>
              <RestrictedResults
                access_limited={page.access_limited}
                access_notes={page.access_notes}
              />
              {page.history_from &&
                Date.parse(page.history_from) > Date.parse(period.from) && (
                  <small>
                    История Git доступна только с{' '}
                    <ActivityTime instant={page.history_from} />
                  </small>
                )}
              {page.next_cursor && (
                <Link
                  to={{
                    pathname: routePaths.projectTimeline,
                    search: new URLSearchParams({
                      ...period,
                      project_id: project,
                      object_kind: 'document',
                    }).toString(),
                  }}
                >
                  Все события документов →
                </Link>
              )}
            </>
          )}
        </>
      )}
      {partial && <small>Каталог загружен частично.</small>}
    </section>
  )
}

function DocumentTree({
  rows,
  context,
}: {
  rows: Entry[]
  context: URLSearchParams
}) {
  const groups = new Map<string, { name: string; items: Entry[] }>()
  for (const r of rows) {
    for (const service of r.services.length
      ? r.services
      : [{ service_id: '', service_name: 'Общие документы' }]) {
      const group = groups.get(service.service_id) ?? {
        name: service.service_name,
        items: [],
      }
      group.items.push(r)
      groups.set(service.service_id, group)
    }
  }
  return (
    <section className="cp-doc-map__tree">
      <h3>Документы по сервисам</h3>
      {rows.some((r) => r.services.length > 1) && (
        <small>Один документ может относиться к нескольким сервисам.</small>
      )}
      {[...groups]
        .sort(([a, x], [b, y]) =>
          !a ? -1 : !b ? 1 : x.name.localeCompare(y.name, 'ru'),
        )
        .map(([id, { name, items }]) => {
          const counts = new Map<string, number>()
          for (const { document: d } of items)
            counts.set(d.doc_format, (counts.get(d.doc_format) ?? 0) + 1)
          return (
            <details key={id}>
              <summary>
                <b>{name}</b> · {items.length}
                <small>
                  {[...counts]
                    .map(
                      ([format, count]) =>
                        label(format) + ' · ' + String(count),
                    )
                    .join('  /  ')}
                </small>
              </summary>
              {id && (
                <Link to={documentationCorpus(context, id)}>
                  Каталог сервиса «{name}» →
                </Link>
              )}
              {items.map((r) => (
                <div key={r.document.id} className="cp-doc-map__entry">
                  <div>
                    <SourceLink url={r.document.source_url}>
                      {title(r)}
                    </SourceLink>
                    <small>
                      {label(r.document.doc_format)}
                      {r.document.path &&
                        r.document.path !== title(r) &&
                        ' · ' + r.document.path}
                    </small>
                    {r.document.source_updated_at && (
                      <small>
                        Версия от{' '}
                        <ActivityTime instant={r.document.source_updated_at} />
                      </small>
                    )}
                  </div>
                  <div>
                    {r.document.last_checked_at ? (
                      <>
                        <span>
                          Проверено{' '}
                          <ActivityTime instant={r.document.last_checked_at} />
                        </span>
                        <small>
                          {r.document.open_violations === null
                            ? 'Число замечаний неизвестно'
                            : 'Замечаний · ' +
                              String(r.document.open_violations)}
                        </small>
                      </>
                    ) : (
                      'Без проверки'
                    )}
                  </div>
                </div>
              ))}
            </details>
          )
        })}
    </section>
  )
}

export function DocumentOverview({
  api,
  project,
  canReadTimeline = false,
}: Props & { canReadTimeline?: boolean }) {
  const [search] = useSearchParams()
  const context = technicalScope(search)
  context.set('project_id', project)
  const query = useInfiniteQuery({
    ...filteredProjectDocuments(api, project, {}, 100),
    refetchOnMount: 'always',
  })
  const pages =
    query.isFetchedAfterMount && (query.isSuccess || query.isFetchNextPageError)
      ? query.data.pages
      : []
  const first = pages[0]
  const rows = [
    ...new Map(
      pages.flatMap((p) => p.data.map((r) => [r.document.id, r] as const)),
    ).values(),
  ]
  const partial = query.hasNextPage || rows.length < (first?.matched_count ?? 0)
  return (
    <section
      className="cp-ops__panel cp-ops__wide cp-doc-map cp-project-documents"
      aria-labelledby="project-documents-title"
    >
      <header>
        <h2 id="project-documents-title">Документы проекта</h2>
        <Link to={documentationCorpus(context)}>Все документы проекта →</Link>
      </header>
      {query.isError && !first ? (
        <ErrorState
          reason="Не удалось загрузить документы"
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : !first ? (
        <LoadingState />
      ) : (
        <>
          <RestrictedResults
            access_limited={pages.some((p) => p.access_limited)}
            access_notes={pages.flatMap((p) => p.access_notes)}
          />
          {rows.length ? (
            <>
              <div className="cp-doc-map__columns">
                <div>
                  <DocumentChecks
                    api={api}
                    project={project}
                    counts={first.check_counts ?? []}
                  />
                  <DocumentTree rows={rows} context={context} />
                </div>
                <RecentVersions
                  rows={rows}
                  api={api}
                  project={project}
                  canReadTimeline={canReadTimeline}
                  partial={partial}
                />
              </div>
            </>
          ) : (
            <EmptyState title="В проекте пока нет доступных документов." />
          )}
          {partial && (
            <div>
              Загружено документов · {rows.length}
              {first.matched_count !== undefined &&
                ' из ' + String(first.matched_count)}{' '}
              {query.isFetchNextPageError &&
                'Не удалось загрузить продолжение. '}
              {query.hasNextPage && (
                <button
                  disabled={query.isFetching}
                  type="button"
                  onClick={() => void query.fetchNextPage()}
                >
                  {query.isFetching ? 'Загружаем…' : 'Загрузить ещё'}
                </button>
              )}
            </div>
          )}
          {(first.access_limited ||
            (first.check_counts ?? []).some(
              (c) => c.doc_format === 'confluence',
            ) ||
            rows.some((r) => r.document.doc_format === 'confluence')) && (
            <details className="cp-doc-map__wiki">
              <summary>Найти страницы Confluence для пересмотра</summary>
              <WikiReview api={api} project={project} />
            </details>
          )}
        </>
      )}
    </section>
  )
}
