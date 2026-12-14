import { useLocation } from 'react-router'
import { routePaths } from '@/shared/config'
import { Layers } from '@gravity-ui/icons'
import type { ComponentProps } from 'react'
import { PageHeading, SectionNavigation } from '@/shared/ui'

export function OrganizationHeading({
  items = [],
}: Pick<ComponentProps<typeof SectionNavigation>, 'items'>) {
  const state: unknown = useLocation().state
  const search =
    state &&
    typeof state === 'object' &&
    'structureSearch' in state &&
    typeof state.structureSearch === 'string'
      ? state.structureSearch
      : undefined
  return (
    <PageHeading
      title="Структура рабочего пространства"
      icon={Layers}
      description="Настройка команд, проектов, сервисов, компонентов и связей между ними."
      footer={
        <SectionNavigation
          label="Разделы структуры"
          back={
            search !== undefined
              ? { pathname: routePaths.workspaceStructure, search }
              : true
          }
          items={items}
        />
      }
    />
  )
}
