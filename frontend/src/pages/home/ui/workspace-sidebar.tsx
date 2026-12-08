import { useEffect, useId, useRef } from 'react'
import { Link } from 'react-router'
import type { To } from 'react-router'
import { routePaths } from '@/shared/config'
import type { NavigationGroup } from '../model/workspace-trail'
import { NavigationIcon } from './navigation-icon'
import brandIcon from './workspace-brand.svg'
import { WorkspaceSidebarFooter } from './workspace-sidebar-footer'

export function WorkspaceSidebar({
  groups,
  active,
  isPage,
  goTo,
  organization,
  name,
  logout,
  signOut,
  onNavigate,
  onToggleCompact,
  compact = false,
}: {
  groups: NavigationGroup[]
  active: string | undefined
  isPage: boolean
  goTo: (path: string) => To
  organization: string
  name: string
  logout: 'idle' | 'pending' | 'failed'
  signOut: () => void
  onNavigate?: () => void
  onToggleCompact?: () => void
  compact?: boolean
}) {
  const groupId = useId()
  const navigation = useRef<HTMLElement>(null)

  useEffect(() => {
    const list = navigation.current
    const link = list?.querySelector('[aria-current]')
    if (!list || !link) return
    const revealCurrentLink = () => {
      if (!list.clientHeight) return
      const bounds = list.getBoundingClientRect()
      const item = link.getBoundingClientRect()
      if (item.bottom > bounds.bottom)
        list.scrollTop += item.bottom - bounds.bottom + 8
      else if (item.top < bounds.top)
        list.scrollTop -= bounds.top - item.top + 8
    }

    revealCurrentLink()
    if (typeof ResizeObserver === 'undefined') return
    const resize = new ResizeObserver(revealCurrentLink)
    resize.observe(list)
    for (const group of list.children) resize.observe(group)
    return () => {
      resize.disconnect()
    }
  }, [active])
  const toggleLabel = compact ? 'Развернуть навигацию' : 'Свернуть навигацию'
  return (
    <div className={compact ? 'cp-sidebar cp-sidebar--compact' : 'cp-sidebar'}>
      <div className="cp-sidebar__identity">
        <Link
          to={goTo(routePaths.home)}
          aria-label="craftPulse, рабочее пространство"
          title={compact ? 'CraftPulse' : undefined}
          onClick={onNavigate}
        >
          <span className="cp-sidebar__brand-icon">
            <img src={brandIcon} alt="" width="26" height="26" />
          </span>
          <span className="cp-sidebar__brand-name">CraftPulse</span>
        </Link>
      </div>
      <nav
        ref={navigation}
        className="cp-sidebar__links"
        aria-label="Основная навигация"
      >
        {groups.map(
          ({ label, pages }, index) =>
            pages.length > 0 && (
              <div
                key={label}
                role="group"
                aria-labelledby={groupId + String(index)}
              >
                <h2
                  className="cp-sidebar__group-title"
                  id={groupId + String(index)}
                >
                  {label}
                </h2>
                {pages.map(({ path, pattern, label }) => (
                  <Link
                    key={path}
                    className="cp-sidebar__item"
                    aria-label={label}
                    title={label}
                    aria-current={
                      active === path
                        ? isPage
                          ? 'page'
                          : 'location'
                        : undefined
                    }
                    to={goTo(path)}
                    onClick={onNavigate}
                  >
                    <span className="cp-sidebar__icon">
                      <NavigationIcon path={pattern ?? path} />
                    </span>
                    <span className="cp-sidebar__label">{label}</span>
                  </Link>
                ))}
              </div>
            ),
        )}
      </nav>
      <WorkspaceSidebarFooter
        organization={organization}
        name={name}
        logout={logout}
        signOut={signOut}
        {...(onNavigate ? { onNavigate } : {})}
      />
      {onToggleCompact && (
        <button
          type="button"
          className="cp-sidebar__collapse"
          aria-label={toggleLabel}
          title={toggleLabel}
          aria-expanded={!compact}
          onClick={onToggleCompact}
        >
          <span aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
