import { useEffect, useRef, useState } from 'react'

// Bind value/onUpdate to the input and use only search in the query key.
export function useFilterSearch(delay = 300) {
  const [value, setValue] = useState('')
  const [search, setSearch] = useState('')
  const timer = useRef<number | undefined>(undefined)

  useEffect(
    () => () => {
      window.clearTimeout(timer.current)
    },
    [],
  )

  function onUpdate(next: string) {
    setValue(next)
    window.clearTimeout(timer.current)
    const term = next.trim()
    if (!term) {
      setSearch('')
      return
    }
    timer.current = window.setTimeout(() => {
      setSearch(term)
    }, delay)
  }

  return {
    value,
    onUpdate,
    search,
    reset: () => {
      onUpdate('')
    },
  }
}
