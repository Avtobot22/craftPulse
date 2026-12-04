import { queryOptions } from '@tanstack/react-query'
import type { ApiClient } from './client'
import type { operations } from './generated/schema'
import { readMetricValue, readNumber } from './read-fields'
import {
  readArray,
  readBoolean,
  readNullableString,
  readRecord,
  readString,
} from './response'

type Period = operations['getProjectProduction']['parameters']['query']

function readService(value: unknown) {
  const row = readRecord(value)
  return { id: readString(row.id), name: readString(row.name) }
}

function readObservation(value: unknown) {
  const row = readRecord(value)
  const deploy =
    row.deployment === undefined ? null : readRecord(row.deployment)
  const incident = row.incident === undefined ? null : readRecord(row.incident)
  const cause =
    incident?.confirmed_deployment === undefined
      ? null
      : readRecord(incident.confirmed_deployment)
  return {
    source: readString(row.source),
    externalId: readString(row.external_id),
    sourceURL: readString(row.source_url),
    at: readString(row.occurred_at),
    environment: readString(row.environment),
    deployment: deploy && {
      status: readString(deploy.status),
      digest: readNullableString(deploy.artifact_digest ?? null),
      sourceSHA: readNullableString(deploy.source_sha ?? null),
      checksURL: readNullableString(deploy.checks_evidence_url ?? null),
      changesComplete: readBoolean(deploy.changes_complete),
      changes: readArray(deploy.changes, (value) => {
        const change = readRecord(value)
        return {
          area: readString(change.area_id),
          sha: readString(change.sha),
          url: readNullableString(change.url ?? null),
        }
      }),
    },
    incident: incident && {
      title: readString(incident.title),
      signal: readString(incident.signal),
      recoveredAt: readNullableString(incident.recovered_at ?? null),
      confirmed: cause && {
        source: readString(cause.source),
        id: readString(cause.external_id),
      },
    },
  }
}

function readProjectProduction(value: unknown) {
  const row = readRecord(value)
  return {
    limited: readBoolean(row.access_limited),
    cohorts: readArray(row.cohorts, (value) => {
      const c = readRecord(value)
      return {
        service: readService(c.service),
        environment: readString(c.environment),
        metrics: readArray(c.metrics, (value) => {
          const metric = readRecord(value)
          return {
            id: readString(metric.metric_id),
            estimator: readString(metric.estimator),
            measure: readMetricValue(metric.measure),
          }
        }),
        releases: readArray(c.releases, readObservation),
      }
    }),
    incidents: readArray(row.incidents, (value) => {
      const i = readRecord(value)
      return {
        observation: readObservation(i.observation),
        services: readArray(i.services, readService),
        candidates: readArray(i.candidates, (value) => {
          const c = readRecord(value)
          return {
            observation: readObservation(c.observation),
            service: readService(c.service),
          }
        }),
        candidateCount: readNumber(i.candidate_count),
      }
    }),
  }
}

export type ProjectProductionReport = ReturnType<typeof readProjectProduction>

export function projectProduction(
  api: ApiClient,
  project: string,
  period: Period,
  visible: boolean,
) {
  return queryOptions({
    queryKey: ['ci', 'project-production', project, period],
    enabled: visible,
    queryFn: async ({ signal }) =>
      (
        await api.read(
          '/projects/{project_id}/production',
          readProjectProduction,
          {
            pathParams: { project_id: project },
            query: period,
            signal,
          },
        )
      ).data,
  })
}
