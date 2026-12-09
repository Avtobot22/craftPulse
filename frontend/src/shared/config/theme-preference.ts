import { useSyncExternalStore } from 'react'

export const themeNames = {
  system: 'Как в системе',
  light: 'Светлая',
  dark: 'Тёмная',
  'light-hc': 'Светлая контрастная',
  'dark-hc': 'Тёмная контрастная',
}

export type ThemePreference = keyof typeof themeNames

export function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === 'string' && Object.hasOwn(themeNames, value)
}

const key = 'craftpulse.theme'
let temporary: string | undefined

function currentTheme() {
  let stored = temporary
  try {
    stored ??= localStorage.getItem(key) ?? undefined
  } catch {
    // The preference still works for the duration of a private session.
  }
  return isThemePreference(stored) ? stored : 'system'
}

function subscribe(update: () => void) {
  window.addEventListener('storage', update)
  window.addEventListener(key, update)
  return () => {
    window.removeEventListener('storage', update)
    window.removeEventListener(key, update)
  }
}

export function useThemePreference() {
  return useSyncExternalStore(subscribe, currentTheme)
}

export function selectTheme(value: string) {
  if (!isThemePreference(value)) return
  try {
    localStorage.setItem(key, value)
    temporary = undefined
  } catch {
    temporary = value
  }
  window.dispatchEvent(new Event(key))
}
