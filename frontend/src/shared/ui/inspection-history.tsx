import { createContext, useContext, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { useLocation } from 'react-router'

interface InspectionPosition {
  id: string
  top: number
  pageCount: number
  tableTop: number
  tableLeft: number
}

interface Entry {
  position?: InspectionPosition
  disclosures: Map<string, boolean>
}

const InspectionHistory = createContext<Map<string, Entry> | null>(null)

export function InspectionHistoryProvider({
  children,
}: {
  children: ReactNode
}) {
  const [entries] = useState(() => new Map<string, Entry>())
  return (
    <InspectionHistory.Provider value={entries}>
      {children}
    </InspectionHistory.Provider>
  )
}

export function useInspectionEntry() {
  const entries = useContext(InspectionHistory)
  const { key } = useLocation()
  return {
    entry: entries?.get(key),
    save: (update: (entry: Entry) => void) => {
      if (!entries) return
      const entry = entries.get(key) ?? {
        disclosures: new Map<string, boolean>(),
      }
      entries.delete(key)
      entries.set(key, entry)
      if (entries.size > 20) {
        const oldest = entries.keys().next().value
        if (oldest !== undefined) entries.delete(oldest)
      }
      update(entry)
    },
  }
}

type DisclosureProps = Omit<ComponentProps<'details'>, 'onToggle' | 'open'> & {
  disclosureId: string
  initiallyOpen?: boolean
}

export function HistoryDisclosure(props: DisclosureProps) {
  const { key } = useLocation()
  return <EntryDisclosure key={key} {...props} />
}

function EntryDisclosure({
  disclosureId,
  initiallyOpen = false,
  ...props
}: DisclosureProps) {
  const { entry, save } = useInspectionEntry()
  const [open, setOpen] = useState(
    () => entry?.disclosures.get(disclosureId) ?? initiallyOpen,
  )
  return (
    <details
      {...props}
      open={open}
      onToggle={(event) => {
        const next = event.currentTarget.open
        setOpen(next)
        save((entry) => {
          entry.disclosures.set(disclosureId, next)
        })
      }}
    />
  )
}
