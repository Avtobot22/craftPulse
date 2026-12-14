import { Button } from '@gravity-ui/uikit'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { To } from 'react-router'
import { InspectionBack, InspectionLink } from './inspection-link'
import './section-navigation.css'

type SectionNavigationItem = {
  id: string
  label: string
  current?: boolean
} & (
  { to: To; state?: unknown; inspection?: boolean } | { onSelect: () => void }
)

export function SectionNavigation({
  label,
  back,
  items,
  children,
}: {
  label: string
  back?: boolean | To
  items?: readonly SectionNavigationItem[]
  children?: ReactNode
}) {
  return (
    <nav className="cp-section-navigation" aria-label={label}>
      {back && (
        <InspectionBack
          outlined
          {...(back === true ? {} : { fallbackTo: back })}
        />
      )}
      {children}
      {items?.map((item) => {
        const props = {
          'aria-current': item.current ? 'page' : undefined,
          size: 'm',
          view: 'outlined',
          selected: Boolean(item.current),
          children: item.label,
        } as const

        if ('onSelect' in item) {
          return (
            <Button
              key={item.id}
              {...props}
              type="button"
              onClick={item.onSelect}
            />
          )
        }
        return item.inspection ? (
          <Button
            key={item.id}
            {...props}
            component={InspectionLink}
            id={item.id}
            to={item.to}
            role="link"
          />
        ) : (
          <Button
            key={item.id}
            {...props}
            component={Link}
            to={item.to}
            state={item.state}
            role="link"
          />
        )
      })}
    </nav>
  )
}
