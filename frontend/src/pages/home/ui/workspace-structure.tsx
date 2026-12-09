import { ArrowRight, Layers } from '@gravity-ui/icons'
import { Button, Icon, Text, TextInput } from '@gravity-ui/uikit'
import { useState } from 'react'
import { Link, useOutletContext } from 'react-router'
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
import './workspace-structure.css'

export function WorkspaceStructure({ api }: { api: ApiClient }) {
  const current = useOutletContext<
    CurrentUser & { workspaceStructure: WorkspaceStructureContext }
  >()
  const { scope, service, serviceChoices, storageKey, overview } =
    current.workspaceStructure
  const [search, setSearch] = useState('')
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

  const names = [scope.team?.name, scope.project?.name, service?.name].filter(
    Boolean,
  )
  const hasChoices =
    teams.length > 0 ||
    scope.accessibleProjects.length > 0 ||
    serviceChoices.length > 0
  const failed = scope.teams.isError || scope.directoryProjects.isError
  return (
    <section className="cp-structure">
      <Text as="h1" variant="header-1">
        Структура рабочего пространства
      </Text>
      <div className="cp-structure__selection">
        <span className="cp-structure__selection-icon">
          <Icon data={Layers} size={22} />
        </span>
        <div className="cp-structure__selection-copy">
          <Text as="p" variant="caption-2" color="secondary">
            Текущая область
          </Text>
          <Text as="p" variant="subheader-2">
            {names.join(' / ') || 'Область не выбрана'}
          </Text>
        </div>
        {names.length > 0 && scope.ready && (
          <Button component={Link} role="link" to={overview} view="action">
            Перейти к обзору
            <Icon data={ArrowRight} size={16} />
          </Button>
        )}
      </div>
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
          canReadCatalog={canReadCatalog}
          canOpenComponents={current.actions.includes('findings.read')}
        />
      ) : (
        !failed &&
        !loading && (
          <EmptyState
            reason="inapplicable"
            align="center"
            title="Нет доступной рабочей области"
            description="Попросите администратора предоставить доступ к команде, проекту или сервису."
          />
        )
      )}
    </section>
  )
}
