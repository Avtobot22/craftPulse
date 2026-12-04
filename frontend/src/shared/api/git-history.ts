import type { components } from './generated/schema'
import { readNullableNumber, readNumber } from './read-fields'
import { readArray, readBoolean, readRecord, readString } from './response'

export function readGitHistory(
  value: unknown,
): components['schemas']['ComponentGitHistory'] {
  const r = readRecord(value)
  return {
    language: readString(r.language),
    sha: readString(r.sha),
    end: readNumber(r.end),
    partial: readBoolean(r.partial),
    ...(r.reason === undefined ? {} : { reason: readString(r.reason) }),
    ...(r.commit_url === undefined
      ? {}
      : { commit_url: readString(r.commit_url) }),
    rows: readArray(r.rows, (value) => {
      const row = readRecord(value)
      return {
        id: readString(row.id),
        measure: readString(row.measure),
        days: readNumber(row.days),
        samples: readNumber(row.samples),
        missing: readNumber(row.missing),
        value: readNullableNumber(row.value),
        evidence: readArray(row.evidence, (value) => {
          const e = readRecord(value)
          return {
            path: readString(e.path),
            ...(e.other_path === undefined
              ? {}
              : { other_path: readString(e.other_path) }),
            ...(e.sha === undefined ? {} : { sha: readString(e.sha) }),
            ...(e.related_sha === undefined
              ? {}
              : { related_sha: readString(e.related_sha) }),
            ...(e.detail === undefined ? {} : { detail: readString(e.detail) }),
            ...(e.value === undefined ? {} : { value: readNumber(e.value) }),
          }
        }),
      }
    }),
    reverts: readArray(r.reverts, (value) => {
      const v = readRecord(value)
      return {
        sha: readString(v.sha),
        original: readString(v.original),
        path: readString(v.path),
        ...(v.fix === undefined ? {} : { fix: readString(v.fix) }),
      }
    }),
  }
}
