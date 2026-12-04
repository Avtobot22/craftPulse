import { Button, Text } from '@gravity-ui/uikit'
import { ActivityTime, SourceLink } from '@/entities/activity'
import type { ServiceDocument } from '@/shared/api'

const gitFormats: Readonly<Record<string, string>> = {
  markdown: 'Markdown',
  openapi: 'OpenAPI',
}

export function DocumentList({
  documents,
  hasMore,
  loading,
  loadMore,
}: {
  documents: ServiceDocument[]
  hasMore: boolean
  loading: boolean
  loadMore: () => void
}) {
  return (
    <section aria-labelledby="service-document-list">
      <Text as="h2" variant="subheader-2" id="service-document-list">
        Документы текущей версии
      </Text>
      {documents.length > 0 ? (
        <ul className="cp-service-docs__cards">
          {documents.map((document) => {
            const wiki = document.doc_format === 'confluence'
            const gitFormat = gitFormats[document.doc_format]
            const source = wiki ? 'Confluence' : gitFormat ? 'Git' : null
            return (
              <li key={document.id}>
                <Text as="h3" variant="subheader-1">
                  {document.title ?? document.path ?? 'Документ'}
                </Text>
                <dl>
                  {source && (
                    <>
                      <dt>Источник</dt>
                      <dd>{source}</dd>
                    </>
                  )}
                  {gitFormat && (
                    <>
                      <dt>Формат</dt>
                      <dd>{gitFormat}</dd>
                    </>
                  )}
                  {!wiki && document.path && (
                    <>
                      <dt>Путь в репозитории</dt>
                      <dd>{document.path}</dd>
                    </>
                  )}
                  <dt>Версия</dt>
                  <dd>
                    {wiki ? (
                      document.version_ref
                    ) : (
                      <code>{document.version_ref}</code>
                    )}
                  </dd>
                  {document.source_updated_at && (
                    <>
                      <dt>Изменено в Confluence</dt>
                      <dd>
                        <ActivityTime instant={document.source_updated_at} />
                      </dd>
                    </>
                  )}
                  <dt>Проверка</dt>
                  <dd>
                    {document.last_checked_at ? (
                      <ActivityTime instant={document.last_checked_at} />
                    ) : (
                      'Нет результата'
                    )}
                  </dd>
                  {document.open_violations !== null && (
                    <>
                      <dt>Открытые нарушения</dt>
                      <dd>{document.open_violations}</dd>
                    </>
                  )}
                </dl>
                {document.source_url && (
                  <SourceLink url={document.source_url}>
                    {wiki
                      ? 'Открыть в Confluence'
                      : gitFormat
                        ? 'Открыть файл в репозитории'
                        : 'Открыть источник'}
                  </SourceLink>
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        <p>Нет доступных документов.</p>
      )}
      {hasMore && (
        <Button size="l" disabled={loading} onClick={loadMore}>
          Ещё документы
        </Button>
      )}
    </section>
  )
}
