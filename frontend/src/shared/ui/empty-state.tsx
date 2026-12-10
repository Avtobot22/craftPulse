import {
  CircleMinus,
  FileMagnifier,
  FolderOpen,
  Layers,
  PlugConnection,
} from '@gravity-ui/icons'
import { Button, Icon, Text } from '@gravity-ui/uikit'
import type { ComponentProps, ReactNode } from 'react'
import { Link } from 'react-router'
import type { To } from 'react-router'
import './empty-state.css'

const emptyReasons = {
  empty: { title: 'Нет данных', icon: FolderOpen },
  filters: { title: 'Нет объектов по фильтрам', icon: FileMagnifier },
  source: { title: 'Источник не настроен', icon: PlugConnection },
  history: { title: 'История ещё не получена', icon: FolderOpen },
  inapplicable: { title: 'Результат неприменим', icon: CircleMinus },
  selection: { title: 'Выберите рабочую область', icon: Layers },
} as const

export interface EmptyStateProps {
  reason?: keyof typeof emptyReasons
  title?: string
  align?: 'left' | 'center'
  titleAs?: 'h1' | 'h2' | 'span'
  icon?: ComponentProps<typeof Icon>['data']
  description?: ReactNode
  action?: { label: string } & ({ onClick: () => void } | { to: To })
}

export function EmptyState({
  reason = 'empty',
  title,
  titleAs = 'span',
  icon,
  description,
  action,
}: EmptyStateProps) {
  const defaults = emptyReasons[reason]
  const heading = title ?? defaults.title
  return (
    <section className="cp-empty-state" role="status" aria-label={heading}>
      <span className="cp-empty-state__icon" aria-hidden="true">
        <Icon data={icon ?? defaults.icon} size={24} />
      </span>
      <div className="cp-empty-state__copy">
        <Text
          as={titleAs}
          variant="subheader-2"
          className="cp-empty-state__title"
        >
          {heading}
        </Text>
        {description && <Text color="secondary">{description}</Text>}
      </div>
      {action &&
        ('to' in action ? (
          <Button component={Link} to={action.to} role="link" view="outlined">
            {action.label}
          </Button>
        ) : (
          <Button view="outlined" onClick={action.onClick}>
            {action.label}
          </Button>
        ))}
    </section>
  )
}
