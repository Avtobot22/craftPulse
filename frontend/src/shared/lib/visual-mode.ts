import { createContext, useContext, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'

export const VisualMode = createContext(false)
export const useVisualMode = () => useContext(VisualMode)

// The trial is per tab, organization and account. Never change server preferences.
export function useVisualChoice(key: string) {
  const location = useLocation()
  const navigate = useNavigate()
  const [choice, choose] = useState(() => {
    try {
      return sessionStorage.getItem(key) === 'visual'
    } catch {
      return false
    }
  })
  const override =
    location.hash === '#visual'
      ? true
      : location.hash === '#classic'
        ? false
        : null
  const active = override ?? choice
  if (override !== null && override !== choice) choose(override)
  useEffect(() => {
    try {
      if (active) sessionStorage.setItem(key, 'visual')
      else sessionStorage.removeItem(key)
    } catch {
      /* State still works until the next reload. */
    }
  }, [active, key])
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
