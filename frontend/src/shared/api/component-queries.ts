import { queryOptions } from '@tanstack/react-query'
import { readGitHistory } from './git-history'
import type { ApiClient } from './client'
import type { components, operations } from './generated/schema'
import type { OpenCodes } from './read-fields'
import {
  readAccessNotes,
  readMetricValue,
  readNullableNumber,
  readNumber,
} from './read-fields'
import { readArray, readBoolean, readRecord, readString } from './response'

type Schema = components['schemas']

function readCloneReport(
  value: unknown,
): OpenCodes<Schema['ComponentCloneReport']> {
  const report = readRecord(value)
  return {
    language: readString(report.language),
    sha: readString(report.sha),
    state: readString(report.state),
    ...(report.commit_url === undefined
      ? {}
      : { commit_url: readString(report.commit_url) }),
    locations: readArray(report.locations, (value) => {
      const location = readRecord(value)
      return {
        path: readString(location.path),
        line_start: readNumber(location.line_start),
        line_end: readNumber(location.line_end),
        ...(location.source_url === undefined
          ? {}
          : { source_url: readString(location.source_url) }),
      }
    }),
  }
}

function readComponentOverview(
  value: unknown,
): OpenCodes<Schema['ComponentOverview']> {
  const raw = readRecord(value)
  const component = readRecord(raw.component)
  return {
    ...(raw.repository_name === undefined
      ? {}
      : { repository_name: readString(raw.repository_name) }),
    ...(raw.facts_reason === undefined
      ? {}
      : { facts_reason: readString(raw.facts_reason) }),
    component: {
      id: readString(component.id),
      service_id: readString(component.service_id),
      repository_area_id: readString(component.repository_area_id),
      path_prefix: readString(component.path_prefix),
      status: readString(component.status),
      origin: readString(component.origin),
    },
    findings_by_state: readArray(raw.findings_by_state, (value) => {
      const row = readRecord(value)
      return {
        finding_kind: readString(row.finding_kind),
        state: readString(row.state),
        count: readMetricValue(row.count),
      }
    }),
    facts: readArray(raw.facts, (value) => {
      const fact = readRecord(value)
      const window = readRecord(fact.window)
      return {
        metric_id: readString(fact.metric_id),
        ...(fact.estimator === undefined
          ? {}
          : { estimator: readString(fact.estimator) }),
        ...(fact.producer === undefined
          ? {}
          : { producer: readString(fact.producer) }),
        ...(fact.language === undefined
          ? {}
          : { language: readString(fact.language) }),
        source: readString(fact.source),
        window: { from: readString(window.from), to: readString(window.to) },
        value: readMetricValue(fact.value),
      }
    }),
    ...(raw.measured_functions === undefined
      ? {}
      : {
          measured_functions: readArray(raw.measured_functions, (value) => {
            const row = readRecord(value)
            return {
              name: readString(row.name),
              path: readString(row.path),
              line_start: readNumber(row.line_start),
              line_end: readNumber(row.line_end),
              ccn: readNumber(row.ccn),
              nloc: readNumber(row.nloc),
              producer: readString(row.producer),
              sha: readString(row.sha),
              ...(row.ccn_threshold === undefined
                ? {}
                : { ccn_threshold: readNumber(row.ccn_threshold) }),
              ...(row.nloc_threshold === undefined
                ? {}
                : { nloc_threshold: readNumber(row.nloc_threshold) }),
              ...(row.source_url === undefined
                ? {}
                : { source_url: readString(row.source_url) }),
            }
          }),
        }),
    ...(raw.git_histories === undefined
      ? {}
      : { git_histories: readArray(raw.git_histories, readGitHistory) }),
    ...(raw.clone_reports === undefined
      ? {}
      : { clone_reports: readArray(raw.clone_reports, readCloneReport) }),
    hotspots: readArray(raw.hotspots, (value) => {
      const spot = readRecord(value)
      return {
        path: readString(spot.path),
        complexity: readNullableNumber(spot.complexity),
        churn: readNullableNumber(spot.churn),
        authors_share: readNullableNumber(spot.authors_share),
      }
    }),
    access_limited: readBoolean(raw.access_limited),
    access_notes: readAccessNotes(raw.access_notes),
    redactions: readArray(raw.redactions, readString),
  }
}

export async function loadComponentOverview(
  api: ApiClient,
  componentId: operations['getComponentOverview']['parameters']['path']['component_id'],
  signal: AbortSignal,
) {
  const { data } = await api.read(
    '/components/{component_id}/overview',
    readComponentOverview,
    {
      pathParams: { component_id: componentId },
      signal,
    },
  )
  return data
}

export function getComponentOverview(
  api: ApiClient,
  componentId: operations['getComponentOverview']['parameters']['path']['component_id'],
) {
  return queryOptions({
    queryKey: ['components', 'overview', componentId],
    queryFn: ({ signal }) => loadComponentOverview(api, componentId, signal),
  })
}
