import type { components, OpenCodes } from '@/shared/api'

export type Attempt = OpenCodes<components['schemas']['Attempt']>

export interface Job {
  key: string
  pipelineId: string
  attempts: [Attempt, ...Attempt[]]
}

export function groupJobs(
  attempts: readonly Attempt[],
  rootPipelineId: string,
) {
  const jobs = new Map<string, Job>()
  const byId = new Map(attempts.map((attempt) => [attempt.id, attempt]))
  for (const attempt of byId.values()) {
    const pipelineId = attempt.pipeline_id ?? rootPipelineId
    const key = JSON.stringify([
      pipelineId,
      attempt.job_key,
      attempt.config_fingerprint,
    ])
    const job = jobs.get(key)
    if (job) job.attempts.push(attempt)
    else jobs.set(key, { key, pipelineId, attempts: [attempt] })
  }
  for (const job of jobs.values()) {
    job.attempts.sort((a, b) => a.attempt_no - b.attempt_no)
  }
  return [...jobs.values()]
}
