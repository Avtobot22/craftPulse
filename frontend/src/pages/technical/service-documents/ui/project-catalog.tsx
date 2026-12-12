import { FileText } from '@gravity-ui/icons'
import { Button, Select, TextInput } from '@gravity-ui/uikit'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { RestrictedResults } from '@/entities/result-access'
import { ApiError, filteredProjectDocuments } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { documentationCorpus, routePaths } from '@/shared/config'
import {
  PageHeading,
  FormField,
  LoadingState,
  ErrorState,
  EmptyState,
  UnavailableRedirect,
} from '@/shared/ui'
import { DocumentList } from './document-list'

const formats = [
  { value: 'all', content: 'Все форматы' },
  { value: 'markdown', content: 'Git · Markdown' },
  { value: 'openapi', content: 'Git · OpenAPI' },
  { value: 'confluence', content: 'Confluence' },
]

export function ProjectCatalog({
  api,
  project,
  services,
}: {
  api: ApiClient
  project: string
  services: CurrentUser['areas']['services']
}) {
  const [params] = useSearchParams()
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [format, setFormat] = useState('all')
  const [scope, setScope] = useState('all')
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(input.trim())
    }, 300)
    return () => {
      window.clearTimeout(timer)
    }
  }, [input])
  const query = useInfiniteQuery({
    ...filteredProjectDocuments(api, project, {
      ...(search && { search }),
      ...(scope === 'common'
        ? { unassigned: true }
        : scope === 'all'
          ? {}
          : { service_id: scope }),
      ...(format === 'markdown' ||
      format === 'openapi' ||
      format === 'confluence'
        ? { doc_format: format }
        : {}),
    }),
    refetchOnMount: 'always',
  })
  if (
    query.error instanceof ApiError &&
    ['forbidden', 'not-found'].includes(query.error.kind)
  )
    return <UnavailableRedirect error={query.error} />
  const pages =
    query.isFetchedAfterMount && (query.isSuccess || query.isFetchNextPageError)
      ? query.data.pages
      : []
  const entries = [
    ...new Map(
      pages.flatMap((page) =>
        page.data.map((row) => [row.document.id, row] as const),
      ),
    ).values(),
  ]
  const limited = pages.some(
    (page) => page.access_limited || page.access_notes.length > 0,
  )
  const filtered = scope !== 'all' || format !== 'all' || input.length > 0
  const loadMore = () => void query.fetchNextPage({ cancelRefetch: false })
  const memberships = new Map(
    entries.map(({ document, services: linked }) => [
      document.id,
      linked.length === 0 ? (
        <span className="cp-catalog__common">Общий документ</span>
      ) : (
        <div className="cp-catalog__links">
          {linked.map(({ service_id, service_name }) => (
            <Link key={service_id} to={documentationCorpus(params, service_id)}>
              {service_name}
            </Link>
          ))}
        </div>
      ),
    ]),
  )
  return (
    <article className="cp-service-docs">
      <PageHeading
        icon={FileText}
        title="Документация проекта"
        description="Общие материалы, схемы и контракты сервисов из Git и Confluence."
      />
      <section
        className="cp-surface cp-detail-panel"
        aria-label="Поиск и фильтры"
      >
        <div className="cp-catalog__filters">
          <FormField label="Поиск по названию или пути">
            {(id) => (
              <TextInput
                id={id}
                placeholder="README, схема, api/…"
                hasClear
                value={input}
                onUpdate={setInput}
                controlProps={{ maxLength: 160 }}
              />
            )}
          </FormField>
          <FormField label="Привязка документа">
            {(id) => (
              <Select
                id={id}
                width="max"
                value={[scope]}
                options={[
                  { content: 'Все документы', value: 'all' },
                  { content: 'Общие документы', value: 'common' },
                  ...services
                    .filter((s) => s.status === 'active')
                    .map((s) => ({ content: s.name, value: s.id })),
                ]}
                onUpdate={([value = 'all']) => {
                  setScope(value)
                }}
              />
            )}
          </FormField>
          <FormField label="Формат">
            {(id) => (
              <Select
                id={id}
                width="max"
                value={[format]}
                options={formats}
                onUpdate={([value = 'all']) => {
                  setFormat(value)
                }}
              />
            )}
          </FormField>
        </div>
        <div className="cp-catalog__summary">
          <span role="status">
            {pages[0] && !limited && pages[0].matched_count !== undefined && (
              <>Найдено документов · {pages[0].matched_count}</>
            )}
          </span>
          {filtered && (
            <Button
              view="flat"
              onClick={() => {
                setInput('')
                setSearch('')
                setFormat('all')
                setScope('all')
              }}
            >
              Сбросить фильтры
            </Button>
          )}
        </div>
        {limited && (
          <>
            <RestrictedResults access_limited />
            <Link to={routePaths.sourceLinks}>
              Проверить доступ к источникам
            </Link>
          </>
        )}
      </section>
      {!query.isFetchedAfterMount && !query.isError && (
        <LoadingState
          minHeight={240}
          blocks={[{ width: '100%', height: 240 }]}
        />
      )}
      {query.isError && (
        <ErrorState
          reason="Не удалось загрузить каталог"
          retrying={query.isFetching}
          onRetry={
            query.isFetchNextPageError ? loadMore : () => void query.refetch()
          }
        />
      )}
      {pages.length > 0 &&
        (entries.length === 0 && !query.hasNextPage ? (
          <EmptyState
            title={
              filtered
                ? 'Нет документов по этим условиям.'
                : 'В проекте пока нет доступных документов.'
            }
          />
        ) : (
          <DocumentList
            documents={entries.map((row) => row.document)}
            memberships={memberships}
            hasMore={query.hasNextPage}
            loading={query.isFetching}
            limited={limited}
            loadMore={loadMore}
          />
        ))}
    </article>
  )
}
