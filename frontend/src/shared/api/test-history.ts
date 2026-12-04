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
