import { Link, useLocation } from 'react-router'
import { Button } from '@gravity-ui/uikit'
import { routePaths } from '@/shared/config'
import { Layers } from '@gravity-ui/icons'
import type { ReactNode } from 'react'
import { PageHeading } from '@/shared/ui'

export function OrganizationHeading({ footer }: { footer?: ReactNode }) {
  const state: unknown = useLocation().state
  const search =
    state &&
    typeof state === 'object' &&
    'structureSearch' in state &&
    typeof state.structureSearch === 'string'
      ? state.structureSearch
      : ''
  return (
    <PageHeading
      title="Структура рабочего пространства"
      icon={Layers}
      description="Настройка команд, проектов, сервисов, компонентов и связей между ними."
      actions={
        <Button
          component={Link}
          to={{ pathname: routePaths.workspaceStructure, search }}
          role="link"
          view="outlined"
        >
          К просмотру структуры
        </Button>
      }
      footer={footer}
    />
  )
}
