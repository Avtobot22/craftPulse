import { infiniteQueryOptions } from '@tanstack/react-query'
import type { ApiClient } from './client'
import type { components } from './generated/schema'
import { readNumber } from './read-fields'
import { readArray, readBoolean, readRecord, readString } from './response'

export type RetroExperimentInput = components['schemas']['RetroExperimentInput']
export type RetroPeriodInput = components['schemas']['RetroPeriodInput']
export type RetroDecisionInput = components['schemas']['RetroDecisionInput']

const optionalNumber = (value: unknown) =>
  value === undefined ? undefined : readNumber(value)
const optionalText = (value: unknown) =>
  value === undefined ? undefined : readString(value)

function period(value: unknown) {
  const row = readRecord(value)
  return {
    from: readString(row.from),
    to: readString(row.to),
    sprintId: optionalText(row.sprint_id),
    sprint: optionalText(row.sprint_name),
  }
}

function reviewSample(value: unknown) {
  const row = readRecord(value)
  return {
    coverage: readString(row.coverage),
    eligible: readNumber(row.eligible),
    measured: readNumber(row.measured),
    responded: readNumber(row.responded),
    missing: readNumber(row.missing),
    pending: readNumber(row.pending),
    response: optionalNumber(row.response_rate),
    medianSeconds: optionalNumber(row.median_seconds),
    incomplete: readBoolean(row.history_incomplete ?? false),
  }
}

function comparison(value: unknown) {
  const row = readRecord(value)
  return {
    method: readString(row.method),
    responseKind: readString(row.response_kind),
    observationSeconds: readNumber(row.observation_seconds),
    knowledgeSequence: readNumber(row.knowledge_sequence),
    measuredAt: readString(row.measured_at),
    observationEndsAt: readString(row.observation_ends_at),
    baseline: reviewSample(row.baseline),
    followUp: reviewSample(row.follow_up),
    responseDelta: optionalNumber(row.response_rate_delta),
    medianDelta: optionalNumber(row.median_seconds_delta),
    lowSample: readBoolean(row.low_sample),
  }
}

function decision(value: unknown) {
  const row = readRecord(value)
  return {
    outcome: readString(row.outcome),
    reason: readString(row.reason),
    at: readString(row.decided_at),
  }
}

export function readRetroExperiment(value: unknown) {
  const row = readRecord(value)
  const evidence = readRecord(row.evidence)
  return {
    id: readString(row.id),
    change: readString(row.change),
    hypothesis: readString(row.hypothesis),
    baseline: period(row.baseline),
    followUp: period(row.follow_up),
    evidence: {
      id: readString(evidence.mr_id),
      title: readString(evidence.title),
      sha: readString(evidence.head_sha),
      kind: readString(evidence.wait_kind),
      since: readString(evidence.since),
      observedAt: readString(evidence.observed_at),
      wait: readNumber(evidence.wait_seconds),
      fallback: readBoolean(evidence.fallback_open),
    },
    comparison: row.comparison ? comparison(row.comparison) : undefined,
    decision: row.decision ? decision(row.decision) : undefined,
  }
}

export type RetroExperiment = ReturnType<typeof readRetroExperiment>

function readRetroPage(value: unknown) {
  const row = readRecord(value)
  return {
    canManage: readBoolean(row.can_manage),
    limited: readBoolean(row.access_limited),
    data: readArray(row.data, readRetroExperiment),
    next: optionalText(row.next_cursor),
  }
}

export function retroExperiments(
  api: ApiClient,
  project: string,
  enabled: boolean,
) {
  return infiniteQueryOptions({
    queryKey: ['retro-experiments', project],
    enabled,
    gcTime: 0,
    refetchOnMount: 'always',
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: ReturnType<typeof readRetroPage>) => last.next,
    queryFn: async ({ pageParam, signal }) =>
      (
        await api.read(
          '/projects/{project_id}/retro-experiments',
          readRetroPage,
          {
            pathParams: { project_id: project },
            query: { cursor: pageParam, limit: 20 },
            signal,
          },
        )
      ).data,
  })
}
