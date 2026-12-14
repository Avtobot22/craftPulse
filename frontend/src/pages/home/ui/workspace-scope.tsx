import { ChevronRight, Layers } from '@gravity-ui/icons'
import { Button, Icon, Select } from '@gravity-ui/uikit'
import type { ReactNode } from 'react'
import { createPath, Link, useLocation } from 'react-router'
import type { To } from 'react-router'
import type { CurrentUser } from '@/shared/auth'
import { FormField } from '@/shared/ui'
import { teamParam } from '../model/scope'
import type { useScope } from '../model/use-scope'
import { WorkspacePanel } from './workspace-panel'

interface WorkspaceScopeProps {
  scope: ReturnType<typeof useScope>
  service: CurrentUser['areas']['services'][number] | undefined
  savedService?: string
  serviceChoices: CurrentUser['areas']['services']
  organization: string
  availableViews: { value: string; label: string }[]
  view: string | null
  onArea: (team: string, project?: string) => void
  onService: (service: string) => void
  onView: (view: string) => void
  error: ReactNode
}

function ScopeFields({
  scope,
  service,
  savedService,
  serviceChoices,
  availableViews,
  view,
  onArea,
  onService,
  onView,
  error,
}: Omit<WorkspaceScopeProps, 'organization'>) {
  const popupClassName = 'cp-select-popup cp-shell__scope-options'
  const selectedView =
    availableViews.find(({ value }) => value === view)?.value ?? ''

  return (
    <div className="cp-shell__controls" role="group" aria-label="Выбор области">
      {error}
      <FormField label="Команда">
        {(id) => (
          <Select
            id={id}
            width="max"
            popupClassName={popupClassName}
            value={[scope.team?.id ?? '']}
            title={scope.team?.name ?? ''}
            disabled={!scope.teams.isSuccess}
            options={[
              {
                value: '',
                content: scope.teams.isPending
                  ? 'Загрузка команд…'
                  : 'Выберите команду',
              },
              ...(scope.teamChoices ?? []).map(({ id: value, name }) => ({
                value,
                content: name,
                title: name,
              })),
            ]}
            onUpdate={([value = '']) => {
              onArea(value)
            }}
          />
        )}
      </FormField>
      <FormField label="Проект">
        {(id) => (
          <Select
            id={id}
            width="max"
            popupClassName={popupClassName}
            value={[scope.project?.id ?? '']}
            title={scope.project?.name ?? ''}
            disabled={!scope.projectChoices?.length}
            options={[
              {
                value: '',
                content:
                  scope.team && scope.projects.isPending
                    ? 'Загрузка проектов…'
                    : 'Выберите проект',
              },
              ...(scope.projectChoices ?? []).map(({ id: value, name }) => ({
                value,
                content: name,
                title: name,
              })),
            ]}
            onUpdate={([value = '']) => {
              onArea(scope.team?.id ?? '', value)
            }}
          />
        )}
      </FormField>
      {serviceChoices.length > 0 && (
        <FormField label="Сервис">
          {(id) => (
            <Select
              id={id}
              width="max"
              popupClassName={popupClassName}
              filterable
              hasClear
              placeholder="Выберите сервис"
              filterPlaceholder="Найти сервис"
              value={service ? [service.id] : []}
              title={service?.name ?? ''}
              options={serviceChoices.map(({ id: value, name }) => ({
                value,
                content: name,
                title: name,
              }))}
              onUpdate={([value = '']) => {
                onService(value)
              }}
            />
          )}
        </FormField>
      )}
      {savedService && (
        <p>
          Сервис «{savedService}» сохранён для обзора, находок и документации.
        </p>
      )}
      {availableViews.length > 0 && (
        <FormField label="Вид панели">
          {(id) => (
            <Select
              id={id}
              width="max"
              popupClassName={popupClassName}
              value={[selectedView]}
              disabled={Boolean(
                scope.remembered?.has(teamParam) && !scope.ready,
              )}
              options={[
                { value: '', content: 'По умолчанию' },
                ...availableViews.map(({ value, label }) => ({
                  value,
                  content: label,
                })),
              ]}
              onUpdate={([value = '']) => {
                onView(value)
              }}
            />
          )}
        </FormField>
      )}
    </div>
  )
}

export function WorkspaceScope({
  organization,
  error,
  open,
  onOpenChange,
  structure,
  ...props
}: WorkspaceScopeProps & {
  open: boolean
  structure: To | undefined
  onOpenChange: (open: boolean) => void
}) {
  const location = useLocation()
  const names = [
    props.scope.team?.name,
    props.scope.project?.name,
    props.service?.name,
  ].filter(Boolean)
  const summary = names.join(' / ') || organization
  const selected = names.at(-1) ?? organization

  return (
    <>
      <Button
        className="cp-shell__scope-toggle"
        view="flat"
        size="m"
        aria-haspopup="dialog"
        aria-label={'Область просмотра: ' + summary}
        title={summary}
        aria-expanded={open}
        onClick={() => {
          onOpenChange(true)
        }}
      >
        <Icon data={Layers} size={16} />
        <span className="cp-shell__scope-text">{selected}</span>
        <Icon data={ChevronRight} size={16} />
      </Button>
      <WorkspacePanel
        side="right"
        title="Выбор области"
        open={open}
        onClose={() => {
          onOpenChange(false)
        }}
      >
        <div className="cp-shell__scope-body">
          <p className="cp-shell__scope-summary">{summary}</p>
          <ScopeFields {...props} error={error} />
          {structure && (
            <Button
              className="cp-shell__structure-link"
              component={Link}
              role="link"
              to={structure}
              state={{
                fromInspection: true,
                inspectionFrom: createPath(location),
              }}
              onClick={() => {
                onOpenChange(false)
              }}
              view="outlined"
            >
              Открыть структуру
            </Button>
          )}
        </div>
      </WorkspacePanel>
    </>
  )
}
