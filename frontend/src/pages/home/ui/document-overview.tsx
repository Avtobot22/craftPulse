import { Button } from '@gravity-ui/uikit'
import { useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { ActivityTime, SourceLink } from '@/entities/activity'
import { RestrictedResults } from '@/entities/result-access'
import { filteredProjectDocuments, listProjectTimeline } from '@/shared/api'
import type { ApiClient, components, OpenCodes } from '@/shared/api'
import {
  technicalScope,
  documentationCorpus,
  routePaths,
} from '@/shared/config'
import { EmptyState, ErrorState, LoadingState, SectionTitle } from '@/shared/ui'
import {
  formats,
  DocumentCheckChart,
  knownFormat,
} from './document-check-chart'
import { WikiReview } from './wiki-review'
import { PreviewList } from './preview-list'
import './document-overview.css'

type Entry = OpenCodes<components['schemas']['ProjectDocumentEntry']>
interface Props {
  api: ApiClient
  project: string
}
const label = (format: string) =>
  knownFormat(format) ? formats[format] : format
const title = (row: Entry) =>
  row.document.title ?? row.document.path ?? 'Документ'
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
  return (
    <section
      className="cp-doc-map__recent"
      aria-label="Последние события документации"
    >
      <SectionTitle as="h3">Что нового</SectionTitle>
      <div className="cp-doc-map__switch">
        {[false, true].map((value) => (
          <Button
            type="button"
            key={String(value)}
            size="s"
            view={checks === value ? 'raised' : 'flat'}
            aria-pressed={checks === value}
            onClick={() => {
              toggle(value)
            }}
          >
            {value ? 'Последние проверки' : 'Версии за 30 дней'}
          </Button>
        ))}
      </div>
      {!checks && canReadTimeline && query.isPending && (
        <p role="status">Загружаем версии Git…</p>
      )}
      {!checks && canReadTimeline && query.isError && (
        <p role="status">
          Не удалось загрузить версии Git.{' '}
          <Button
            view="flat"
            type="button"
            onClick={() => void query.refetch()}
          >
            Повторить
          </Button>
        </p>
      )}
      {items.length > 0 ? (
        <PreviewList
          key={String(checks)}
          className="cp-doc-map__stream"
          items={items}
          limit={4}
          label={checks ? 'Проверки' : 'Версии'}
        >
          {(e) => (
            <div role="listitem" key={e.id}>
              <SourceLink url={e.url}>{e.name}</SourceLink>
              <small>{e.info}</small>
              <small>
                <ActivityTime instant={e.date} />
              </small>
            </div>
          )}
        </PreviewList>
      ) : (
        (checks || !canReadTimeline || !query.isPending) && (
          <p>
            {checks
              ? 'Нет доступных дат проверок.'
              : 'Среди загруженных документов нет версий с датой за этот период.'}
          </p>
        )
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
      <SectionTitle as="h3">Документы по сервисам</SectionTitle>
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
        <SectionTitle id="project-documents-title">
          Документы проекта
        </SectionTitle>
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
                  <DocumentCheckChart
                    api={api}
                    project={project}
                    rows={first.check_counts ?? []}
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
                <Button
                  view="flat"
                  disabled={query.isFetching}
                  type="button"
                  onClick={() => void query.fetchNextPage()}
                >
                  {query.isFetching ? 'Загружаем…' : 'Загрузить ещё'}
                </Button>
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
