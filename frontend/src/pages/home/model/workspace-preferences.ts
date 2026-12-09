import { useEffect, useRef, useState } from 'react'
import { isThemePreference } from '@/shared/config'
import type { ThemePreference } from '@/shared/config'
import { isDisplayTimeZone } from '@/shared/lib/date-time'
import { isOverviewRole, isSection } from './workspace-sections'
import type { OverviewRole, SectionId } from './workspace-sections'

export type OverviewPresetId = 'original' | 'custom' | OverviewRole

export interface CustomPreset {
  name: string
  sections: SectionId[]
}

export interface WorkspacePreferences {
  version: 1
  onboardingDone: boolean
  role: OverviewRole | 'neutral'
  theme: ThemePreference
  timeZone: string
  hiddenSections: SectionId[]
  preset: OverviewPresetId
  customPreset: CustomPreset | null
}

const defaults: WorkspacePreferences = {
  version: 1,
  onboardingDone: false,
  role: 'neutral',
  theme: 'system',
  timeZone: 'source',
  hiddenSections: [],
  preset: 'original',
  customPreset: null,
}

function readSections(value: unknown): SectionId[] {
  return Array.isArray(value) ? [...new Set(value.filter(isSection))] : []
}

function readCustomPreset(value: unknown): CustomPreset | null {
  if (
    !value ||
    typeof value !== 'object' ||
    !('name' in value) ||
    typeof value.name !== 'string' ||
    !('sections' in value)
  )
    return null

  const name = value.name.trim()
  const sections = readSections(value.sections)
  return name && sections.length ? { name, sections } : null
}

function loadPreferences(key: string): WorkspacePreferences | undefined {
  let stored: string | null
  try {
    stored = localStorage.getItem(key)
  } catch {
    return undefined
  }

  try {
    const raw: unknown = JSON.parse(stored ?? 'null')
    if (
      !raw ||
      typeof raw !== 'object' ||
      !('version' in raw) ||
      raw.version !== 1
    )
      return defaults

    const customPreset =
      'customPreset' in raw ? readCustomPreset(raw.customPreset) : null
    const preset = 'preset' in raw ? raw.preset : null
    return {
      version: 1,
      onboardingDone: 'onboardingDone' in raw && raw.onboardingDone === true,
      role: 'role' in raw && isOverviewRole(raw.role) ? raw.role : 'neutral',
      theme:
        'theme' in raw && isThemePreference(raw.theme)
          ? raw.theme
          : defaults.theme,
      timeZone:
        'timeZone' in raw && isDisplayTimeZone(raw.timeZone)
          ? raw.timeZone
          : defaults.timeZone,
      hiddenSections:
        'hiddenSections' in raw ? readSections(raw.hiddenSections) : [],
      preset:
        isOverviewRole(preset) || (preset === 'custom' && customPreset)
          ? preset
          : 'original',
      customPreset,
    }
  } catch {
    return defaults
  }
}

type PreferenceChanges = Partial<Omit<WorkspacePreferences, 'version'>>

export function useWorkspacePreferences(key: string) {
  const [preferences, setPreferences] = useState(
    () => loadPreferences(key) ?? defaults,
  )
  const unsaved = useRef<PreferenceChanges>({})

  useEffect(() => {
    function refresh(event: StorageEvent) {
      if (event.key !== key && event.key !== null) return

      const stored = loadPreferences(key)
      if (stored) setPreferences({ ...stored, ...unsaved.current })
    }

    window.addEventListener('storage', refresh)
    return () => {
      window.removeEventListener('storage', refresh)
    }
  }, [key])

  function updatePreferences(
    changes: PreferenceChanges,
    { requirePersistence = false } = {},
  ) {
    // Read again before writing: another tab's storage event may still be queued.
    const pending = { ...unsaved.current, ...changes }
    const next = { ...(loadPreferences(key) ?? preferences), ...pending }
    try {
      localStorage.setItem(key, JSON.stringify(next))
      unsaved.current = {}
    } catch {
      if (requirePersistence) return false

      unsaved.current = pending
    }
    setPreferences(next)
    return true
  }

  return { preferences, updatePreferences }
}
