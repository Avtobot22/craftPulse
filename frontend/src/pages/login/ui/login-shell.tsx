import { ArrowLeft } from '@gravity-ui/icons'
import { Icon } from '@gravity-ui/uikit'
import type { ComponentProps } from 'react'
import { Link } from 'react-router'
import { AccountShell } from '@/shared/ui'
import './account-entry-layout.css'

export function LoginShell({
  backTo,
  ...props
}: Omit<ComponentProps<typeof AccountShell>, 'navigation'> & {
  backTo?: string
}) {
  return (
    <AccountShell
      {...props}
      navigation={
        <nav className="cp-login-nav" aria-label="Навигация по входу">
          {backTo && (
            <Link to={backTo}>
              <Icon data={ArrowLeft} size={16} aria-hidden="true" />
              Назад
            </Link>
          )}
          <Link to="/about">На главную</Link>
        </nav>
      }
    />
  )
}
