import type { ReactNode } from 'react'
import { Link } from '@gravity-ui/uikit'
import { activitySourceUrl } from '../lib/source-name'

export function SourceLink({
  url,
  sourceName,
  children,
}: {
  url: string | null
  sourceName?: string | undefined
  children?: ReactNode
}) {
  const parsed = activitySourceUrl(url)
  if (!parsed) return children ?? null

  return (
    <Link href={parsed.href}>
      {children ?? `Открыть в ${sourceName ?? parsed.hostname}`}
    </Link>
  )
}
