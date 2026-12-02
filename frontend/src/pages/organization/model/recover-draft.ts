import {
  compare,
  rebase,
  reconcileCreations,
  sections,
} from './structure-draft'
import type { Draft, Section } from './structure-draft'

const nullableString = (value: unknown) =>
  value === null || typeof value === 'string'

function validRows(section: Section, value: unknown) {
  return (
    Array.isArray(value) &&
    value.every((row: unknown) => {
      if (!row || typeof row !== 'object') return false
      const fields: Record<string, unknown> = { ...row }
      if (section === 'components')
        return (
          nullableString(fields.id) &&
          typeof fields.service_id === 'string' &&
          typeof fields.repository_area_id === 'string' &&
          typeof fields.path_prefix === 'string' &&
          (fields.origin === 'manifest' || fields.origin === 'manual') &&
          (fields.status === 'proposed' ||
            fields.status === 'confirmed' ||
            fields.status === 'rejected')
        )
      if (
        section === 'teams' ||
        section === 'projects' ||
        section === 'services'
      )
        return (
          nullableString(fields.id) &&
          typeof fields.name === 'string' &&
          (fields.status === 'active' || fields.status === 'archived')
        )
      const left = section === 'project_areas' ? 'project_id' : 'team_id'
      const right =
        section === 'team_projects'
          ? 'project_id'
          : section === 'team_members'
            ? 'person_id'
            : 'area_id'
      return (
        typeof fields[left] === 'string' &&
        typeof fields[right] === 'string' &&
        nullableString(fields.valid_from) &&
        nullableString(fields.valid_to)
      )
    })
  )
}

const keys = Object.keys(sections) as Section[]
function isDraft(input: unknown): input is Draft {
  return Boolean(
    input &&
    typeof input === 'object' &&
    keys.every((section) => validRows(section, Reflect.get(input, section))),
  )
}

export function rememberDraft(key: string, before: Draft, edited: Draft) {
  const changed = keys.filter(
    (section) =>
      JSON.stringify(before[section]) !== JSON.stringify(edited[section]),
  )
  const changedSections = (value: Draft) =>
    Object.fromEntries(
      keys.map((section) => [
        section,
        changed.includes(section) ? value[section] : [],
      ]),
    )
  try {
    sessionStorage.setItem(
      key,
      JSON.stringify({
        before: changedSections(before),
        edited: changedSections(edited),
      }),
    )
  } catch {
    // The browser may disable tab storage.
  }
}

export function restoreDraft(key: string, current: Draft) {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return
    const saved: unknown = JSON.parse(raw)
    if (
      !saved ||
      typeof saved !== 'object' ||
      !('before' in saved) ||
      !('edited' in saved) ||
      !isDraft(saved.before) ||
      !isDraft(saved.edited)
    )
      return
    const local = reconcileCreations(saved.before, saved.edited, current)
    try {
      const result = rebase(saved.before, local, current)
      return {
        draft: result.draft,
        message:
          'Восстановлен черновик структуры. Проверьте изменения перед сохранением.',
      }
    } catch {
      return {
        draft: current,
        message:
          'Пока вы входили, запись была удалена. Проверьте изменения из черновика.',
        conflicts: compare(saved.before, saved.edited, (id) => id),
      }
    }
  } catch {
    return
  }
}

export function forgetDraft(key: string) {
  try {
    sessionStorage.removeItem(key)
  } catch {
    /* Tab storage is unavailable. */
  }
}
