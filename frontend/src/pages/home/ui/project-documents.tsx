import { useVisualMode } from '@/shared/lib/visual-mode'
import { DocumentOverview } from './document-overview'
import { EmptyState } from '@/shared/ui'
import { useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { ActivityTime, SourceLink } from '@/entities/activity'
import { RestrictedResults } from '@/entities/result-access'
import { projectDocuments } from '@/shared/api'
import type { ApiClient, ServiceDocument } from '@/shared/api'
import { documentationCorpus, technicalScope } from '@/shared/config'
import { DocumentCheckChart } from './document-check-chart'
import { WikiReview } from './wiki-review'
import './project-documents.css'

const origins: Readonly<Record<string, string>> = {
  confluence: 'Confluence',
  markdown: 'Markdown в Git',
  openapi: 'OpenAPI в Git',
}

function DocumentCheck({ document }: { document: ServiceDocument }) {
  if (!document.last_checked_at) return 'Нет результата проверки'
  return (
    <>
      Проверено <ActivityTime instant={document.last_checked_at} />
      {document.open_violations !== null && (
        <>, замечаний {document.open_violations.toLocaleString('ru-RU')}</>
      )}
    </>
  )
}

export function ProjectDocuments(props: {
  api: ApiClient
  project: string
  canReadTimeline?: boolean
}) {
  const visual = useVisualMode()
  return visual ? (
    <DocumentOverview key={props.project} {...props} />
  ) : (
    <DocumentPreview {...props} />
  )
}

function DocumentPreview({
  api,
  project,
}: {
  api: ApiClient
  project: string
}) {
  const [search] = useSearchParams()
  const context = technicalScope(search)
  context.set('project_id', project)
  const query = useQuery({
    ...projectDocuments(api, project),
    refetchOnMount: 'always',
  })
  const loading =
    query.isPending || (query.isFetching && !query.isFetchedAfterMount)
  const data = query.isError || loading ? undefined : query.data
  const byFormat = new Map<string, NonNullable<typeof data>['data']>()
  for (const row of data?.data ?? []) {
    const rows = byFormat.get(row.document.doc_format) ?? []
    rows.push(row)
    byFormat.set(row.document.doc_format, rows)
  }
  const services = new Map(
    data?.data.flatMap(({ services }) =>
      services.map(
        ({ service_id, service_name }) => [service_id, service_name] as const,
      ),
    ),
  )

  return (
    <section
      className="cp-ops__panel cp-ops__wide cp-project-documents"
      aria-labelledby="project-documents-title"
    >
      <h2 id="project-documents-title">Документы проекта</h2>
      <Link className="cp-ops__more" to={documentationCorpus(context)}>
        Все документы проекта →
      </Link>
      {data?.check_counts && data.check_counts.length > 0 && (
        <DocumentCheckChart
          key={project}
          api={api}
          project={project}
          rows={data.check_counts}
        />
      )}
      {data?.matched_count !== undefined &&
        (data.access_limited ||
          data.check_counts?.some(
            (row) => row.doc_format === 'confluence',
          )) && (
          <WikiReview key={'wiki-' + project} api={api} project={project} />
        )}
      {data && data.data.length > 0 ? (
        <>
          <h3>Доступные документы</h3>
          {[...byFormat].map(([format, rows]) => (
            <section key={format} aria-label={origins[format] ?? format}>
              <h4>{origins[format] ?? format}</h4>
              <ul>
                {rows.map(({ document, services: linked }) => (
                  <li key={document.id}>
                    <strong>
                      <SourceLink url={document.source_url}>
                        {document.title ?? document.path ?? 'Документ'}
                      </SourceLink>
                    </strong>
                    <small className="cp-project-documents__details">
                      {linked
                        .map(({ service_name }) => service_name)
                        .join(', ') || 'Общий документ'}
                    </small>
                    {document.doc_format === 'confluence' &&
                      document.source_updated_at && (
                        <small className="cp-project-documents__details">
                          Страница изменена{' '}
                          <ActivityTime instant={document.source_updated_at} />
                        </small>
                      )}
                    <small className="cp-project-documents__details">
                      <DocumentCheck document={document} />
                    </small>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <div className="cp-project-documents__catalogs">
            {[...services].map(([id, name]) => (
              <Link
                key={id}
                className="cp-ops__more"
                to={documentationCorpus(context, id)}
              >
                Каталог сервиса «{name}»
              </Link>
            ))}
          </div>
          <p className="cp-ops__note">
            В ленте учитываются версии Git с датой из исходного отчёта. Страницы
            Confluence доступны в каталоге.
          </p>
        </>
      ) : query.isError || loading ? (
        <p role="status">
          {query.isError
            ? 'Не удалось загрузить документы.'
            : 'Загружаем документы…'}
        </p>
      ) : (
        <EmptyState title="В проекте пока нет доступных документов." />
      )}
      {data && (
        <RestrictedResults
          access_limited={data.access_limited}
          access_notes={data.access_notes}
        />
      )}
    </section>
  )
}
