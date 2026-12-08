import { House } from '@gravity-ui/icons'
import { Breadcrumbs, BreadcrumbsItem, Icon } from '@gravity-ui/uikit'
import type { BreadcrumbsItemProps } from '@gravity-ui/uikit'
import { Link, useHref, useLinkClickHandler, useNavigate } from 'react-router'
import type { To } from 'react-router'
import { routePaths } from '@/shared/config'
import type { WorkspaceCrumb } from '../model/workspace-trail'

type ItemProps = BreadcrumbsItemProps & {
  to?: To
  state?: unknown
  viaHistory?: boolean | undefined
}

function ParentCrumb({
  to,
  state,
  viaHistory,
  ...props
}: ItemProps & { to: To }) {
  const href = useHref(to)
  const onClick = useLinkClickHandler(to, { state })
  const navigate = useNavigate()
  return (
    <BreadcrumbsItem
      {...props}
      href={href}
      onClick={(event) => {
        if (
          viaHistory &&
          !event.defaultPrevented &&
          event.button === 0 &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey
        ) {
          event.preventDefault()
          void navigate(-1)
        } else onClick(event)
      }}
    />
  )
}

function Crumb({ to, children, viaHistory, ...props }: ItemProps) {
  return to ? (
    <ParentCrumb {...props} to={to} viaHistory={viaHistory}>
      {children}
    </ParentCrumb>
  ) : (
    <span aria-current="page" title={props.title}>
      {children}
    </span>
  )
}

export function WorkspaceBreadcrumbs({ trail }: { trail: WorkspaceCrumb[] }) {
  const first = trail[0]
  const home = first?.path === routePaths.home ? first.to : undefined

  return (
    <nav aria-label="Хлебные крошки" className="cp-shell__crumbs">
      {home && (
        <>
          <Link
            className="cp-shell__crumb-home"
            to={home}
            aria-label="К обзору"
            title="Обзор"
          >
            <Icon data={House} size={16} />
          </Link>
          <span className="cp-shell__crumb-divider" aria-hidden="true" />
        </>
      )}
      <div className="cp-shell__crumb-trail">
        <Breadcrumbs itemComponent={Crumb} separator="/">
          {(home ? trail.slice(1) : trail).map(
            ({ path, label, to, state, viaHistory }) => (
              <Crumb
                key={path}
                {...(to ? { to, state, viaHistory } : {})}
                title={label}
              >
                {label}
              </Crumb>
            ),
          )}
        </Breadcrumbs>
      </div>
    </nav>
  )
}
