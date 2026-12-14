import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import type { ApiClient } from './client'
import type { components, operations } from './generated/schema'
import { operationPolling } from './operation-polling'
import type { OpenCodes } from './read-fields'
import {
  readAccessNotes,
  readCursorPage,
  readNullableNumber,
  readNumber,
  readScopedPage,
} from './read-fields'
import {
  InvalidResponse,
  readArray,
  readBoolean,
  readNullableString,
  readRecord,
  readString,
} from './response'
import { readScopedMetric } from './scoped-metrics'

type Schema = components['schemas']
export type ServiceDocumentListParams = NonNullable<
  operations['listServiceDocuments']['parameters']['query']
>

function readDocumentPage(value: unknown): OpenCodes<Schema['DocumentPage']> {
  const raw = readRecord(value)
  return {
    ...readScopedPage(raw),
    documentation_state: readString(raw.documentation_state),
    ...(raw.quality === undefined
      ? {}
      : { quality: readArray(raw.quality, readDocumentationQuality) }),
    data: readArray(raw.data, readDocument),
  }
}

function readDocumentationQuality(
  value: unknown,
): OpenCodes<Schema['DocumentationQuality']> {
  const raw = readRecord(value)
  return {
    root_id: readString(raw.root_id),
    path_prefix: readString(raw.path_prefix),
    sha: readString(raw.sha),
    ...(raw.base_sha === undefined
      ? {}
      : { base_sha: readString(raw.base_sha) }),
    ...(raw.impact_state === undefined
      ? {}
      : { impact_state: readString(raw.impact_state) }),
    ...(raw.impact_limited === undefined
      ? {}
      : { impact_limited: readBoolean(raw.impact_limited) }),
    metrics: readArray(raw.metrics, readScopedMetric),
    impact: readArray(raw.impact, (value) => {
      const row = readRecord(value)
      return {
        document_id: readString(row.document_id),
        source_path: readString(row.source_path),
        document_path: readString(row.document_path),
        owner: readString(row.owner),
        check: readString(row.check),
        state: readString(row.state),
        ...(row.operation === undefined
          ? {}
          : { operation: readString(row.operation) }),
        ...(row.anchor === undefined ? {} : { anchor: readString(row.anchor) }),
        ...(row.source_sha256 === undefined
          ? {}
          : { source_sha256: readString(row.source_sha256) }),
        ...(row.document_sha256 === undefined
          ? {}
          : { document_sha256: readString(row.document_sha256) }),
        ...(row.document_url === undefined
          ? {}
          : { document_url: readString(row.document_url) }),
        ...(row.before_url === undefined
          ? {}
          : { before_url: readString(row.before_url) }),
        ...(row.after_url === undefined
          ? {}
          : { after_url: readString(row.after_url) }),
      }
    }),
  }
}

function readDocument(value: unknown): ServiceDocument {
  const doc = readRecord(value)
  return {
    id: readString(doc.id),
    title: readNullableString(doc.title),
    doc_format: readString(doc.doc_format),
    path: readNullableString(doc.path),
    version_ref: readString(doc.version_ref),
    ...(doc.source_updated_at == null
      ? {}
      : { source_updated_at: readString(doc.source_updated_at) }),
    last_checked_at: readNullableString(doc.last_checked_at),
    open_violations: readNullableNumber(doc.open_violations),
    source_url: readNullableString(doc.source_url),
  }
}

function readProjectDocuments(
  value: unknown,
): OpenCodes<Schema['ProjectDocumentCatalog']> {
  const raw = readRecord(value)
  return {
    ...(raw.next_cursor == null
      ? {}
      : { next_cursor: readString(raw.next_cursor) }),
    ...(raw.matched_count == null
      ? {}
      : { matched_count: readNumber(raw.matched_count) }),
    ...(raw.check_counts === undefined
      ? {}
      : {
          check_counts: readArray(raw.check_counts, (value) => {
            const row = readRecord(value)
            return {
              doc_format: readString(row.doc_format),
              clear: readNumber(row.clear),
              findings: readNumber(row.findings),
              unchecked: readNumber(row.unchecked),
              incomplete: readNumber(row.incomplete),
            }
          }),
        }),
    access_limited: readBoolean(raw.access_limited),
    access_notes: readAccessNotes(raw.access_notes),
    data: readArray(raw.data, (value) => {
      const item = readRecord(value)
      const services = readArray(item.services ?? [item], (value) => {
        const service = readRecord(value)
        return {
          service_id: readString(service.service_id),
          service_name: readString(service.service_name),
        }
      })
      return {
        ...services[0],
        services,
        document: readDocument(item.document),
      }
    }),
  }
}

export type DocumentationRoots = OpenCodes<Schema['DocumentationRootList']>
export type DocumentationRoot = DocumentationRoots['data'][number]
export type DocumentationRootInput =
  Schema['DocumentationRootListInput']['data'][number]
export type ServiceDocument = OpenCodes<Schema['Document']>

export function projectDocuments(api: ApiClient, project: string) {
  return queryOptions({
    queryKey: ['documentation', 'project-preview', project],
    queryFn: async ({ signal }) =>
      (
        await api.read(
          '/projects/{project_id}/documents',
          readProjectDocuments,
          {
            pathParams: { project_id: project },
            signal,
          },
        )
      ).data,
  })
}

type ProjectDocumentParams = NonNullable<
  operations['listProjectDocuments']['parameters']['query']
>
export type DocumentCheckFilter = Required<
  Pick<ProjectDocumentParams, 'doc_format' | 'check_state'>
>

export type DocumentFilter =
  DocumentCheckFilter | { doc_format: 'confluence'; modified_before: string }

export function filteredProjectDocuments(
  api: ApiClient,
  project: string,
  filter: Omit<ProjectDocumentParams, 'limit' | 'cursor'>,
  limit = 20,
) {
  return infiniteQueryOptions({
    queryKey: ['documentation', 'project-checks', project, filter, limit],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) =>
      (
        await api.read(
          '/projects/{project_id}/documents',
          readProjectDocuments,
          {
            pathParams: { project_id: project },
            query: {
              ...filter,
              limit,
              ...(pageParam ? { cursor: pageParam } : {}),
            },
            signal,
          },
        )
      ).data,
    getNextPageParam: (page) => page.next_cursor,
  })
}

function readRoots(value: unknown): DocumentationRoots {
  return {
    data: readArray(readRecord(value).data, (value) => {
      const root = readRecord(value)
      return {
        id: readString(root.id),
        area_id: readString(root.area_id),
        path_prefix: readString(root.path_prefix),
        profile_id: readString(root.profile_id),
        owner_person_id: readNullableString(root.owner_person_id),
        audience: readString(root.audience),
      }
    }),
  }
}

async function readServiceDocuments(
  api: ApiClient,
  serviceId: string,
  query: ServiceDocumentListParams,
  signal: AbortSignal,
) {
  return (
    await api.read('/services/{service_id}/documents', readDocumentPage, {
      pathParams: { service_id: serviceId },
      query,
      signal,
    })
  ).data
}

export function listServiceDocuments(
  api: ApiClient,
  serviceId: operations['listServiceDocuments']['parameters']['path']['service_id'],
  params: ServiceDocumentListParams = {},
) {
  return queryOptions({
    queryKey: ['documentation', 'documents', serviceId, params],
    queryFn: ({ signal }) =>
      readServiceDocuments(api, serviceId, params, signal),
  })
}

export function listDocumentationRoots(
  api: ApiClient,
  serviceId: operations['listDocumentationRoots']['parameters']['path']['service_id'],
) {
  return queryOptions({
    queryKey: ['documentation', 'roots', serviceId],
    queryFn: ({ signal }) => readDocumentationRoots(api, serviceId, signal),
  })
}

export function serviceDocumentPages(api: ApiClient, serviceId: string) {
  return infiniteQueryOptions({
    queryKey: ['documentation', 'document-pages', serviceId],
    initialPageParam: '',
    queryFn: ({ pageParam, signal }) =>
      readServiceDocuments(
        api,
        serviceId,
        pageParam ? { cursor: pageParam } : {},
        signal,
      ),
    getNextPageParam: ({ next_cursor }, _pages, _cursor, cursors) =>
      next_cursor && !cursors.includes(next_cursor) ? next_cursor : undefined,
  })
}

export function readDocumentationRoots(
  api: ApiClient,
  serviceId: string,
  signal: AbortSignal,
) {
  return api.read('/services/{service_id}/documentation-roots', readRoots, {
    pathParams: { service_id: serviceId },
    signal,
  })
}

export function replaceDocumentationRoots(
  api: ApiClient,
  serviceId: string,
  data: DocumentationRootInput[],
  ifMatch: string,
  idempotencyKey: string,
  signal: AbortSignal,
) {
  return api.update(
    'PUT',
    '/services/{service_id}/documentation-roots',
    { data },
    readRoots,
    {
      pathParams: { service_id: serviceId },
      ifMatch,
      idempotencyKey,
      signal,
    },
  )
}

function readDocumentationOperation(value: unknown) {
  const raw = readRecord(value)
  const status = readString(raw.status)
  const error = raw.error === null ? null : readRecord(raw.error)
  const id = readString(raw.id)
  if (
    raw.kind !== 'documentation_check' ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(id) ||
    !['queued', 'running', 'succeeded', 'failed'].includes(status)
  )
    throw new InvalidResponse()

  return {
    id,
    status,
    error: error && { code: readString(error.code) },
    retry_after_seconds: readNullableNumber(raw.retry_after_seconds),
  }
}

export async function requestDocumentationCheck(
  api: ApiClient,
  serviceId: string,
  rootId: string,
) {
  return (
    await api.requestDocumentationCheck(
      serviceId,
      { root_id: rootId },
      readDocumentationOperation,
    )
  ).data
}

export function getDocumentationCheck(api: ApiClient, operationId: string) {
  return queryOptions({
    queryKey: ['documentation', 'check', operationId],
    ...operationPolling('queued', 'running'),
    queryFn: async ({ signal }) => {
      const { data } = await api.read(
        '/operations/{operation_id}',
        readDocumentationOperation,
        {
          pathParams: { operation_id: operationId },
          signal,
        },
      )
      if (data.id !== operationId) throw new InvalidResponse()
      return data
    },
  })
}

export function repositoryAreas(api: ApiClient) {
  return queryOptions({
    queryKey: ['documentation', 'repository-areas'],
    queryFn: async ({ signal }) => {
      const areas = new Map<string, string>()
      const cursors = new Set<string>()
      let cursor: string | undefined
      do {
        const { data: page } = await api.read(
          '/areas',
          (value) =>
            readCursorPage(value, (item) => {
              const raw = readRecord(item)
              if (raw.kind !== 'repository') throw new InvalidResponse()
              return {
                id: readString(raw.id),
                name: readString(raw.display_name),
              }
            }),
          { query: { kind: 'repository', cursor }, signal },
        )
        for (const { id, name } of page.data) areas.set(id, name)
        cursor = page.next_cursor ?? undefined
        if (cursor && cursors.has(cursor)) throw new InvalidResponse()
        if (cursor) cursors.add(cursor)
      } while (cursor)
      return areas
    },
  })
}
