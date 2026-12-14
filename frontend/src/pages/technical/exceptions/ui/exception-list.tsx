import { Label } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { generatePath, Link } from 'react-router'
import { RestrictedResults } from '@/entities/result-access'
import {
  describeExceptionScope,
  exceptionOrigin,
  exceptionStatus,
  formatExceptionDate,
} from '@/entities/exception'
import { isUnavailableError, listExceptions } from '@/shared/api'
import type { ApiClient, ExceptionListParams } from '@/shared/api'
import {
  contractLabel,
  routePaths,
  technicalLabels,
  technicalScope,
} from '@/shared/config'
import {
  EventJournal,
  useInspectionSearchParams,
  FilterPanel,
  FilterRow,
  SingleSelect,
  DataTable,
  EmptyState,
  UnavailableRedirect,
  useCursorSearch,
  CursorPagination,
  ErrorState,
  InspectionLink,
  LoadingState,
  useInspectionReturn,
} from '@/shared/ui'
import {
  readExceptionSearch,
  sorts,
  states,
  uuid,
} from '../model/exception-search'

export function ExceptionList({ api }: { api: ApiClient }) {
  const [search, setSearch] = useInspectionSearchParams()
  const [now] = useState(Date.now)
  const filters = readExceptionSearch(search)
  const filtered = Boolean(
    filters.state ??
    filters.finding_id ??
    filters.component_id ??
    filters.cursor,
  )
  const { page: pagination } = useCursorSearch()
  const page = useQuery({
    ...listExceptions(api, filters),
    refetchOnMount: 'always',
  })
  const waiting = !page.isFetchedAfterMount
  const ready = page.isSuccess && !waiting
  useInspectionReturn(ready)
  const origin = exceptionOrigin(search, filters.finding_id)

  if (isUnavailableError(page.error))
    return <UnavailableRedirect error={page.error} />

  const due = page.data?.data.filter(
    ({ state, current_version: v }) =>
      state === 'active' &&
      Date.parse(v.expires_at) > now &&
      Date.parse(v.expires_at) - now <= 7 * 86400000,
  ).length
  return (
    <>
      <ExceptionFilters
        key={JSON.stringify(filters)}
        filters={filters}
        onFilter={(values) => {
          const next = new URLSearchParams(search)
          next.delete('cursor')
          for (const [key, value] of Object.entries(values)) {
            if (value) next.set(key, value)
            else next.delete(key)
          }
          setSearch(next, { state: null })
        }}
      />
      {waiting && <LoadingState />}
      {page.isError && (
        <ErrorState
          reason="Не удалось загрузить список исключений"
          onRetry={() => void page.refetch()}
          retrying={page.isFetching}
        />
      )}
      {ready && (
        <>
          <RestrictedResults
            access_notes={page.data.access_notes}
            access_limited={page.data.access_limited}
          />
          {page.data.data.length === 0 ? (
            !filtered &&
            !page.data.access_limited &&
            !page.data.access_notes.length ? (
              <EmptyState
                title="Исключений пока нет"
                description="Если исправление нужно отложить, откройте карточку находки и выберите «Оформить исключение». Укажите причину и срок пересмотра. Исключение не помечает находку как исправленную."
                action={{
                  label: 'Перейти к находкам',
                  to: {
                    pathname: routePaths.findings,
                    search: technicalScope(search).toString(),
                  },
                }}
              />
            ) : (
              <EmptyState
                reason="filters"
                title={
                  page.data.access_limited || page.data.access_notes.length
                    ? 'Нет доступных исключений по этим фильтрам.'
                    : 'Исключений по этим фильтрам нет.'
                }
              />
            )
          ) : (
            <EventJournal
              id="exception-log"
              label="Сроки пересмотра на странице"
              disclosure="Таблица исключений"
              notice={
                due ? (
                  <span className="cp-fact-note" data-alert>
                    Пересмотр в ближайшие 7 дней · {due}
                  </span>
                ) : undefined
              }
              entries={page.data.data.map(
                ({ id, state, current_version: v }) => ({
                  id,
                  at: v.expires_at,
                  state: exceptionStatus(state),
                  ...(state === 'expired'
                    ? { tone: 'issue' }
                    : state === 'pending'
                      ? { tone: 'partial' }
                      : {}),
                  title:
                    contractLabel(
                      technicalLabels.exceptionDecisionType,
                      v.decision_type,
                    ) +
                    ' · ' +
                    v.reason,
                  note: (
                    <>
                      {describeExceptionScope(v.scope)} ·{' '}
                      <InspectionLink
                        id={'exception-preview-' + id}
                        to={{
                          pathname: generatePath(routePaths.exceptions, {
                            exceptionId: id,
                          }),
                          search: search.toString(),
                        }}
                      >
                        Открыть решение
                      </InspectionLink>
                    </>
                  ),
                }),
              )}
            >
              <DataTable label="Исключения">
                <thead>
                  <tr>
                    <th scope="col">Решение</th>
                    <th scope="col">Состояние</th>
                    <th scope="col">Область</th>
                    <th scope="col">Срок пересмотра</th>
                  </tr>
                </thead>
                <tbody>
                  {page.data.data.map(
                    ({ id, state, current_version: version }) => (
                      <tr key={id}>
                        <th scope="row">
                          <InspectionLink
                            id={`exception-${id}`}
                            to={{
                              pathname: generatePath(routePaths.exceptions, {
                                exceptionId: id,
                              }),
                              search: search.toString(),
                            }}
                          >
                            {contractLabel(
                              technicalLabels.exceptionDecisionType,
                              version.decision_type,
                            )}
                            {', '}
                            {version.reason}
                          </InspectionLink>
                        </th>
                        <td>
                          <Label
                            theme={
                              state === 'active'
                                ? 'success'
                                : state === 'pending'
                                  ? 'warning'
                                  : 'normal'
                            }
                          >
                            {exceptionStatus(state)}
                          </Label>
                          {version.status === 'pending' &&
                            state === 'active' && (
                              <p>Новая версия ждёт подтверждения ревьюером.</p>
                            )}
                        </td>
                        <td>{describeExceptionScope(version.scope)}</td>
                        <td>
                          {state === 'expired' && 'Срок истёк '}
                          {state === 'active' &&
                            Date.parse(version.expires_at) > now &&
                            Date.parse(version.expires_at) - now <=
                              7 * 86400000 && (
                              <Label size="s" theme="warning">
                                В ближайшие 7 дней
                              </Label>
                            )}
                          <time dateTime={version.expires_at}>
                            {formatExceptionDate(version.expires_at)}
                          </time>
                        </td>
                      </tr>
                    ),
                  )}
                </tbody>
              </DataTable>
            </EventJournal>
          )}
          {(page.data.data.length > 0 ||
            Boolean(filters.cursor ?? page.data.next_cursor)) && (
            <CursorPagination
              label="Страницы истории"
              cursor={filters.cursor ?? ''}
              previous={pagination.previous}
              next={page.data.next_cursor}
              limit={filters.limit ?? 25}
              received={
                page.data.access_limited || page.data.access_notes.length
                  ? undefined
                  : page.data.data.length
              }
              goTo={pagination.goTo}
            />
          )}
        </>
      )}
      {origin && <Link to={origin}>К исходной находке</Link>}
    </>
  )
}

function ExceptionFilters({
  filters,
  onFilter,
}: {
  filters: ExceptionListParams
  onFilter: (values: Record<string, string>) => void
}) {
  const [state, setState] = useState(filters.state ?? '')
  const [component, setComponent] = useState(filters.component_id ?? '')
  const [finding, setFinding] = useState(filters.finding_id ?? '')
  const [sort, setSort] = useState<string>(filters.sort ?? 'expires_at')

  return (
    <FilterPanel
      label="Фильтры исключений"
      onReset={() => {
        setState('')
        setComponent('')
        setFinding('')
        setSort('expires_at')
        onFilter({ state: '', component_id: '', finding_id: '', sort: '' })
      }}
      onApply={() => {
        onFilter({
          state,
          component_id: component.trim(),
          finding_id: finding.trim(),
          sort,
        })
      }}
    >
      <FilterRow>
        <label>
          Состояние
          <SingleSelect
            value={state}
            onValueChange={(value) => {
              setState(value)
            }}
            options={[
              { value: '', content: 'Все' },
              ...states.map((value) => ({
                value: value,
                content: exceptionStatus(value),
              })),
            ]}
          />
        </label>
        <label>
          ID компонента
          <input
            value={component}
            pattern={uuid.source.replace('a-f', 'a-fA-F')}
            onChange={(event) => {
              setComponent(event.target.value)
            }}
          />
        </label>
        <label>
          ID находки
          <input
            value={finding}
            pattern={uuid.source.replace('a-f', 'a-fA-F')}
            onChange={(event) => {
              setFinding(event.target.value)
            }}
          />
        </label>
        <label>
          Порядок
          <SingleSelect
            value={sort}
            onValueChange={(value) => {
              setSort(value)
            }}
            options={Object.entries(sorts).map(([value, label]) => ({
              value: value,
              content: label,
            }))}
          />
        </label>
      </FilterRow>
    </FilterPanel>
  )
}
