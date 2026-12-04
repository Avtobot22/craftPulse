import { queryOptions } from '@tanstack/react-query'
import type { ApiClient } from './client'
import type { components, operations } from './generated/schema'
import { readArray, readRecord, readString, readBoolean } from './response'
import { readNumber } from './read-fields'

type Query = operations['getTestHistory']['parameters']['query']
type History = components['schemas']['TestHistory']
function sample(value: unknown) {
  const row = readRecord(value)
  return {
    run: readString(row.run),
    at: readString(row.at),
    covered: readNumber(row.covered),
    total: readNumber(row.total),
  }
}
function readHistory(value: unknown): History {
  const row = readRecord(value)
  return {
    mapped_cases: readNumber(row.mapped_cases),
    case_profiles: readArray(row.case_profiles, (v) => {
      const r = readRecord(v)
      return {
        case_id: readString(r.case_id),
        name: readString(r.name),
        repository: readString(r.repository),
        config: readString(r.config),
        jobs: readArray(r.jobs, readString),
        latest_run: readString(r.latest_run),
        executions: readNumber(r.executions),
        failures: readNumber(r.failures),
        runs: readNumber(r.runs),
        timed: readNumber(r.timed),
        ...(r.p50_ms == null ? {} : { p50_ms: readNumber(r.p50_ms) }),
        ...(r.p95_ms == null ? {} : { p95_ms: readNumber(r.p95_ms) }),
        ...(r.max_ms == null ? {} : { max_ms: readNumber(r.max_ms) }),
      }
    }),
    attention: readArray(row.attention, (v) => {
      const r = readRecord(v)
      return {
        case_id: readString(r.case_id),
        name: readString(r.name),
        repository: readString(r.repository),
        failed_runs: readNumber(r.failed_runs),
        last_failure: readString(r.last_failure),
        failed_at: readString(r.failed_at),
        ...(r.mixed_failure == null
          ? {}
          : { mixed_failure: readString(r.mixed_failure) }),
        ...(r.mixed_pass == null
          ? {}
          : { mixed_pass: readString(r.mixed_pass) }),
      }
    }),
    months: readArray(row.months, (m) => {
      const v = readRecord(m)
      return {
        month: readString(v.month),
        runs: readNumber(v.runs),
        seen: readNumber(v.seen),
        added: readNumber(v.added),
      }
    }),
    junit_runs: readNumber(row.junit_runs),
    cases_seen: readNumber(row.cases_seen),
    new_cases: readNumber(row.new_cases),
    failing_cases: readNumber(row.failing_cases),
    access_limited: readBoolean(row.access_limited),
    coverage: readArray(row.coverage, (value) => {
      const c = readRecord(value)
      return {
        repository: readString(c.repository),
        path: readString(c.path),
        producer: readString(c.producer),
        ref: readString(c.ref),
        current: sample(c.current),
        ...(c.previous == null ? {} : { previous: sample(c.previous) }),
      }
    }),
  }
}
export function testHistory(api: ApiClient, query: Query) {
  return queryOptions({
    queryKey: ['ci', 'test-history', query],
    queryFn: async ({ signal }) =>
      (await api.read('/test-history', readHistory, { query, signal })).data,
  })
}
