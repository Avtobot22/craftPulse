import { createContext, useContext, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'

export const VisualMode = createContext(false)
export const useVisualMode = () => useContext(VisualMode)

// The trial is per tab, organization and account. Never change server preferences.
export function useVisualChoice(key: string, defaultActive: boolean) {
  const location = useLocation()
  const navigate = useNavigate()
  const [choice, choose] = useState(() => {
    try {
      const saved = sessionStorage.getItem(key)
      return saved === 'visual' ? true : saved === 'classic' ? false : null
    } catch {
      return null
    }
  })
  const override =
    location.hash === '#visual'
      ? true
      : location.hash === '#classic'
        ? false
        : null
  const active = override ?? choice ?? defaultActive
  if (override !== null && override !== choice) choose(override)
  useEffect(() => {
    try {
      if (choice !== null)
        sessionStorage.setItem(key, choice ? 'visual' : 'classic')
    } catch {
      /* State still works until the next reload. */
    }
  }, [choice, key])
  function toggle() {
    const state: unknown = location.state
    if (
      override !== null ||
      (!active &&
        location.pathname === '/' &&
        location.hash === '#project-brief')
    )
      void navigate(
        { ...location, hash: active ? '#classic' : '#visual' },
        { replace: true, state },
      )
    else choose(!active)
  }
  return { active, toggle }
}
