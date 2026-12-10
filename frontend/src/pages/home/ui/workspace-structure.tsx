import { PageHeading } from '@/shared/ui'
import { Layers } from '@gravity-ui/icons'
import { TextInput } from '@gravity-ui/uikit'
import { useState } from 'react'
import { useOutletContext } from 'react-router'
import type { ApiClient } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import {
  EmptyState,
  ErrorState,
  FormField,
  LoadingState,
  useInspectionReturn,
} from '@/shared/ui'
import { useStructureLinks } from '../model/workspace-structure'
import type { WorkspaceStructureContext } from '../model/workspace-structure'
import { WorkspaceStructureTables } from './workspace-structure-tables'
import { StructureEditLink } from './structure-edit-link'
import './workspace-structure.css'

export function WorkspaceStructure({ api }: { api: ApiClient }) {
  const current = useOutletContext<
    CurrentUser & { workspaceStructure: WorkspaceStructureContext }
  >()
  const { scope, serviceChoices, storageKey } = current.workspaceStructure
  const [search, setSearch] = useState('')
  const canManage = current.actions.includes('org.manage')
  const canReadCatalog = current.actions.includes('ci.read')
  const teams = scope.teams.isSuccess ? (scope.teamChoices ?? []) : []
  const links = useStructureLinks(
    api,
    storageKey,
    teams,
    scope.accessibleProjects,
    serviceChoices,
    canReadCatalog,
  )
  const loading =
    (current.areas.teams.length > 0 && scope.teams.isPending) ||
    (current.areas.projects.length > 0 && scope.directoryProjects.isPending)
  useInspectionReturn(!loading && !links.pending, 'workspace-component-')

  const hasChoices =
    teams.length > 0 ||
    scope.accessibleProjects.length > 0 ||
    serviceChoices.length > 0
  const failed = scope.teams.isError || scope.directoryProjects.isError
  return (
    <section className="cp-structure">
      <PageHeading
        title="Структура рабочего пространства"
        icon={Layers}
        actions={canManage && <StructureEditLink />}
        description="Команды, проекты, сервисы и компоненты, доступные в рабочем пространстве."
      />
      {(hasChoices || loading) && (
        <div className="cp-structure__search">
          <FormField label="Поиск по структуре">
            {(id) => (
              <TextInput
                id={id}
                value={search}
                onUpdate={setSearch}
                placeholder="Команда, проект, сервис или компонент"
                hasClear
              />
            )}
          </FormField>
        </div>
      )}
      {scope.directoryProjects.isError && (
        <ErrorState
          reason="Не удалось загрузить список проектов"
          retrying={scope.directoryProjects.isFetching}
          onRetry={() => void scope.directoryProjects.refetch()}
        />
      )}
      {links.failed && (
        <ErrorState
          reason="Часть связей не загрузилась"
          onRetry={links.retry}
        />
      )}
      {loading && <LoadingState />}
      {hasChoices ? (
        <WorkspaceStructureTables
          links={links}
          search={search}
          selection={current.workspaceStructure}
          canManage={canManage}
          canReadCatalog={canReadCatalog}
          canOpenComponents={current.actions.includes('findings.read')}
        />
      ) : (
        !failed &&
        !loading && (
          <EmptyState
            reason="inapplicable"
            title="Нет доступной рабочей области"
            description="Попросите администратора предоставить доступ к команде, проекту или сервису."
          />
        )
      )}
    </section>
  )
}
