import type { ReactNode } from 'react'
import { CircleCheck, CircleMinus, Clock } from '@gravity-ui/icons'
import { Text } from '@gravity-ui/uikit'
import { ActivityTime, SourceLink } from '@/entities/activity'
import type { ServiceDocument } from '@/shared/api'
import {
  DataTable,
  EmptyState,
  LoadMoreRows,
  StatusLabel,
  SectionTitle,
} from '@/shared/ui'

const formatNames: Readonly<Record<string, string>> = {
  markdown: 'Markdown',
  openapi: 'OpenAPI',
  confluence: 'Confluence',
}

function DocumentStatus({ document }: { document: ServiceDocument }) {
  const count = document.open_violations
  if (count === null)
    return (
      <StatusLabel text="Нет результата" icon={CircleMinus} theme="unknown" />
    )
  if (count > 0)
    return (
      <StatusLabel
        text={`Открытые нарушения: ${String(count)}`}
        icon={Clock}
        theme="warning"
      />
    )
  return (
    <StatusLabel
      text="Нет открытых нарушений в отчёте"
      icon={CircleCheck}
      theme="normal"
    />
  )
}

export function DocumentList({
  documents,
  memberships,
  hasMore,
  loading,
  limited,
  loadMore,
}: {
  memberships?: Map<string, ReactNode>
  documents: ServiceDocument[]
  hasMore: boolean
  loading: boolean
  limited: boolean
  loadMore: () => void
}) {
  return (
    <section aria-labelledby="service-document-list">
      <SectionTitle id="service-document-list">
        Документы текущей версии
      </SectionTitle>
      {documents.length > 0 ? (
        <DataTable label="Документы текущей версии">
          <thead>
            <tr>
              <th scope="col">Документ</th>
              {memberships && <th scope="col">Сервисы</th>}
              <th scope="col">Источник</th>
              <th scope="col">Версия</th>
              <th scope="col">Проверка</th>
            </tr>
          </thead>
          <tbody>
            {documents.map((document) => {
              const wiki = document.doc_format === 'confluence'
              const format = formatNames[document.doc_format]
              return (
                <tr key={document.id}>
                  <th scope="row">
                    <Text as="h3" variant="subheader-1">
                      {document.title ?? document.path ?? 'Документ'}
                    </Text>
                    {!wiki && document.title && document.path && (
                      <Text as="div" color="secondary" variant="caption-2">
                        {document.path}
                      </Text>
                    )}
                    {document.source_url && (
                      <SourceLink url={document.source_url}>
                        {wiki
                          ? 'Открыть в Confluence'
                          : format
                            ? 'Открыть файл в репозитории'
                            : 'Открыть источник'}
                      </SourceLink>
                    )}
                  </th>
                  {memberships && <td>{memberships.get(document.id)}</td>}
                  <td>
                    {wiki ? (
                      'Confluence'
                    ) : format ? (
                      <>
                        <div>Git</div>
                        {format}
                      </>
                    ) : (
                      'Неизвестен'
                    )}
                  </td>
                  <td>
                    {wiki ? (
                      document.version_ref
                    ) : (
                      <code>{document.version_ref}</code>
                    )}
                    {document.source_updated_at && (
                      <div>
                        Изменено{' '}
                        <ActivityTime instant={document.source_updated_at} />
                      </div>
                    )}
                  </td>
                  <td>
                    <DocumentStatus document={document} />
                    {document.last_checked_at && (
                      <div>
                        <ActivityTime instant={document.last_checked_at} />
                      </div>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </DataTable>
      ) : (
        !hasMore && (
          <EmptyState
            reason="source"
            title={
              limited
                ? 'Нет доступных документов.'
                : 'В источнике пока нет документов.'
            }
          />
        )
      )}
      {hasMore && (
        <LoadMoreRows
          label="Страницы документов"
          buttonLabel="Ещё документы"
          received={limited ? undefined : documents.length}
          loading={loading}
          onLoad={loadMore}
        />
      )}
    </section>
  )
}
