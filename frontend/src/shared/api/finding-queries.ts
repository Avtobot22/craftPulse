import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import type { ApiClient } from './client'
import type { components, operations } from './generated/schema'
import {
  readAccessNotes,
  readLocation,
  readScopedPage,
  readNullableNumber,
  readNumber,
  readStringMap,
} from './read-fields'
import type { OpenCodes } from './read-fields'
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
export type FindingListParams = NonNullable<
  operations['listFindings']['parameters']['query']
>
export type TechnicalComparisonParams =
  operations['compareTechnicalResults']['parameters']['query']

function readFinding(value: unknown): OpenCodes<Schema['Finding']> {
  const raw = readRecord(value)
  const severity = readRecord(raw.severity)
  const pkg = raw.package === null ? null : readRecord(raw.package)
  return {
    id: readString(raw.id),
    finding_kind: readString(raw.finding_kind),
    rule_id: readString(raw.rule_id),
    state: readString(raw.state),
    severity: {
      native: readNullableString(severity.native),
      mapped: readNullableString(severity.mapped),
      mapping_version: readNullableNumber(severity.mapping_version),
    },
    confidence: readNullableString(raw.confidence),
    location: readLocation(raw.location),
    package: pkg && {
      purl: readString(pkg.purl),
      version: readNullableString(pkg.version),
    },
    component_id: readNullableString(raw.component_id),
    first_seen_at: readString(raw.first_seen_at),
  }
}

function readFindingPage(value: unknown): OpenCodes<Schema['FindingPage']> {
  const raw = readRecord(value)
  return {
    ...readScopedPage(raw),
    data: readArray(raw.data, readFinding),
    ...(raw.lifecycle === undefined
      ? {}
      : { lifecycle: readFindingLifecycle(raw.lifecycle) }),
    ...(raw.rule_breakdown === undefined
      ? {}
      : { rule_breakdown: readRuleBreakdown(raw.rule_breakdown) }),
    ...(raw.state_counts === undefined
      ? {}
      : {
          state_counts: Object.fromEntries(
            Object.entries(readRecord(raw.state_counts)).map(([key, value]) => [
              key,
              readNumber(value),
            ]),
          ),
        }),
  }
}

function readFindingLifecycle(
  value: unknown,
): OpenCodes<Schema['FindingLifecycle']> {
  const raw = readRecord(value)
  const period = readRecord(raw.period)
  return {
    period: { from: readString(period.from), to: readString(period.to) },
    metrics: readArray(raw.metrics, readScopedMetric),
  }
}

function readRuleBreakdown(
  value: unknown,
): OpenCodes<Schema['FindingRuleBreakdown']> {
  const raw = readRecord(value)
  return {
    total_groups: readNumber(raw.total_groups),
    unattributed_findings: readNumber(raw.unattributed_findings),
    groups: readArray(raw.groups, (value) => {
      const row = readRecord(value)
      return {
        producer: readString(row.producer),
        rule_id: readString(row.rule_id),
        open_count: readNumber(row.open_count),
        ...(row.finding_kind === undefined
          ? {}
          : { finding_kind: readString(row.finding_kind) }),
        ...(row.affected_files === undefined
          ? {}
          : { affected_files: readNumber(row.affected_files) }),
      }
    }),
  }
}

export type FindingDetail = OpenCodes<Schema['FindingDetail']>

function readFindingDetail(value: unknown): FindingDetail {
  const raw = readRecord(value)
  const report = readRecord(raw.report)
  const finding = readFinding(raw)
  return {
    ...finding,
    ...(raw.confirmation === undefined
      ? {}
      : { confirmation: readFindingConfirmation(raw.confirmation) }),
    ...(raw.area_id === undefined ? {} : { area_id: readString(raw.area_id) }),
    ...(raw.source_url === undefined
      ? {}
      : { source_url: readString(raw.source_url) }),
    evidence:
      finding.finding_kind === 'secret' ? {} : readStringMap(raw.evidence),
    report: {
      id: readString(report.id),
      producer: readString(report.producer),
      producer_version: readString(report.producer_version),
      ...(report.profile_id === undefined
        ? {}
        : { profile_id: readNullableString(report.profile_id) }),
      ...(report.mode === undefined ? {} : { mode: readString(report.mode) }),
      rules_version: readNullableString(report.rules_version),
      db_version: readNullableString(report.db_version),
      sha: readNullableString(report.sha),
      ...(report.pipeline_id === undefined
        ? {}
        : { pipeline_id: readString(report.pipeline_id) }),
      completeness: readString(report.completeness),
    },
    external_triage: readArray(raw.external_triage, (value) => {
      const triage = readRecord(value)
      return {
        authority: readString(triage.authority),
        state: readString(triage.state),
        source_url: readNullableString(triage.source_url),
      }
    }),
    exceptions: readArray(raw.exceptions, (value) => {
      const exception = readRecord(value)
      return {
        exception_id: readString(exception.exception_id),
        state: readString(exception.state),
        expires_at: readString(exception.expires_at),
      }
    }),
    actions: readArray(raw.actions, readString),
    redactions: readArray(raw.redactions, readString),
  }
}

function readComparedReport(value: unknown) {
  const raw = readRecord(value)
  return {
    sha: readString(raw.sha),
    report_id: readNullableString(raw.report_id),
  }
}

function readComparison(
  value: unknown,
): OpenCodes<Schema['TechnicalComparison']> {
  const raw = readRecord(value)
  return {
    comparable: readBoolean(raw.comparable),
    base: readComparedReport(raw.base),
    head: readComparedReport(raw.head),
    incomparable_reasons: readArray(raw.incomparable_reasons, readString),
    factors: readArray(raw.factors, (value) => {
      const factor = readRecord(value)
      return {
        factor: readString(factor.factor),
        new_count: readNullableNumber(factor.new_count),
        resolved_count: readNullableNumber(factor.resolved_count),
        finding_ids: readArray(factor.finding_ids, readString),
      }
    }),
    access_limited: readBoolean(raw.access_limited),
    access_notes: readAccessNotes(raw.access_notes),
  }
}

async function fetchFindings(
  api: ApiClient,
  params: FindingListParams,
  signal: AbortSignal,
) {
  return (
    await api.read('/findings', readFindingPage, { query: params, signal })
  ).data
}

export function listFindings(api: ApiClient, params: FindingListParams = {}) {
  return queryOptions({
    queryKey: ['findings', 'list', params],
    queryFn: ({ signal }) => fetchFindings(api, params, signal),
  })
}

export function findingPages(api: ApiClient, params: FindingListParams) {
  return infiniteQueryOptions({
    queryKey: ['findings', 'pages', params],
    initialPageParam: params.cursor ?? '',
    queryFn: ({ signal, pageParam }) =>
      fetchFindings(
        api,
        pageParam ? { ...params, cursor: pageParam } : params,
        signal,
      ),
    getNextPageParam: ({ next_cursor }, _pages, _param, pageParams) =>
      next_cursor && !pageParams.includes(next_cursor)
        ? next_cursor
        : undefined,
  })
}

export function readFindingById(
  api: ApiClient,
  findingId: string,
  signal: AbortSignal,
) {
  return api.read('/findings/{finding_id}', readFindingDetail, {
    pathParams: { finding_id: findingId },
    signal,
  })
}

export function getFinding(
  api: ApiClient,
  findingId: operations['getFinding']['parameters']['path']['finding_id'],
) {
  return queryOptions({
    queryKey: ['findings', 'detail', findingId],
    queryFn: async ({ signal }) =>
      (await readFindingById(api, findingId, signal)).data,
  })
}

function readFindingConfirmation(
  value: unknown,
): Schema['FindingConfirmation'] {
  const raw = readRecord(value)
  return {
    id: readString(raw.id),
    report_id: readString(raw.report_id),
    occurred_at: readString(raw.occurred_at),
  }
}

export function confirmFinding(
  api: ApiClient,
  findingId: string,
  reportId: string,
  idempotencyKey: string,
  signal: AbortSignal,
) {
  return api.confirmFinding(
    findingId,
    { report_id: reportId },
    idempotencyKey,
    (value) => {
      const confirmation = readFindingConfirmation(value)
      if (confirmation.report_id !== reportId) throw new InvalidResponse()
      return confirmation
    },
    signal,
  )
}

export function compareTechnicalResults(
  api: ApiClient,
  params: TechnicalComparisonParams,
) {
  return queryOptions({
    queryKey: ['findings', 'comparison', params],
    queryFn: async ({ signal }) =>
      (
        await api.read('/technical-comparisons', readComparison, {
          query: params,
          signal,
        })
      ).data,
  })
}
