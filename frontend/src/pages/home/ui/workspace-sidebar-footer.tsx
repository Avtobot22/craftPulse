import { Gear, Person } from '@gravity-ui/icons'
import { Avatar, Button, Icon, Popup, Text, User } from '@gravity-ui/uikit'
import { useRef, useState } from 'react'
import { Link } from 'react-router'
import { WorkspaceAppearance } from './workspace-appearance'

export function WorkspaceSidebarFooter({
  organization,
  name,
  logout,
  signOut,
  onNavigate,
}: {
  organization: string
  name: string
  logout: 'idle' | 'pending' | 'failed'
  signOut: () => void
  onNavigate?: () => void
}) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const settings = useRef<HTMLButtonElement>(null)
  const [account, setAccount] = useState<HTMLButtonElement | null>(null)

  return (
    <div className="cp-sidebar__footer">
      <button
        ref={settings}
        type="button"
        className="cp-sidebar__item"
        title="Настройки"
        aria-label="Настройки"
        aria-haspopup="dialog"
        aria-expanded={settingsOpen}
        onClick={() => {
          setSettingsOpen(true)
        }}
      >
        <span className="cp-sidebar__icon">
          <Icon data={Gear} size={18} />
        </span>
        <span className="cp-sidebar__label">Настройки</span>
      </button>
      <button
        ref={setAccount}
        type="button"
        className="cp-sidebar__item"
        title={name}
        aria-label="Аккаунт"
        aria-haspopup="dialog"
        aria-expanded={accountOpen}
        onClick={() => {
          setAccountOpen(!accountOpen)
        }}
      >
        <span className="cp-sidebar__icon" aria-hidden="true">
          <Avatar size="xs" text={name} />
        </span>
        <span className="cp-sidebar__label">{name}</span>
      </button>
      <WorkspaceAppearance
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        opener={settings}
        {...(onNavigate ? { onNavigate } : {})}
      />
      <Popup
        anchorElement={account}
        placement={onNavigate ? 'top-start' : 'right-end'}
        modal
        disableTransition
        floatingClassName="cp-workspace-chrome cp-sidebar__account"
        floatingRef={(dialog) => {
          // UIKit puts the dialog role on the positioning element.
          dialog?.setAttribute('aria-label', 'Аккаунт')
        }}
        open={accountOpen}
        onOpenChange={setAccountOpen}
      >
        <div
          className="cp-sidebar__account-content"
          role="group"
          aria-label="Профиль"
        >
          <User
            avatar={{ icon: Person }}
            name={name}
            description={organization}
          />
          <Link to="/account/security" onClick={onNavigate}>
            Способы входа
          </Link>
          <Button
            size="m"
            view="action"
            loading={logout === 'pending'}
            onClick={signOut}
          >
            Выход
          </Button>
          {logout === 'failed' && (
            <Text variant="caption-2" color="danger" role="alert">
              Не удалось завершить выход. Повторите попытку.
            </Text>
          )}
        </div>
      </Popup>
    </div>
  )
}
