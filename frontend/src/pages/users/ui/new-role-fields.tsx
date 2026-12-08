import { useQuery } from '@tanstack/react-query'
import type { ApiClient } from '@/shared/api'
import { SingleSelect, ErrorState } from '@/shared/ui'
import { roleAreas } from '../api/users-api'
import type { AreaField, RoleInput } from '../api/users-api'
import {
  areaKinds,
  areaLabels,
  isRole,
  roleLabels,
  roles,
} from '../model/roles'
import type { AreaKind } from '../model/roles'

export interface NewRole {
  role: keyof typeof roleLabels | ''
  area: AreaKind
  id: string
}
export const emptyRole: NewRole = { role: '', area: 'organization', id: '' }

export function newAssignment(value: NewRole): RoleInput | undefined {
  if (
    !value.role ||
    !areaKinds(value.role).includes(value.area) ||
    (value.area !== 'organization' && !value.id)
  )
    return undefined
  return {
    role: value.role,
    team_id: value.area === 'team_id' ? value.id : null,
    project_id: value.area === 'project_id' ? value.id : null,
    service_id: value.area === 'service_id' ? value.id : null,
  }
}

export function NewRoleFields({
  api,
  value,
  onChange,
}: {
  api: ApiClient
  value: NewRole
  onChange: (value: NewRole) => void
}) {
  const allowed = value.role ? areaKinds(value.role) : []
  return (
    <div className="cp-users__controls">
      <label>
        Роль
        <SingleSelect
          value={value.role}
          onValueChange={(value) => {
            if (!value) onChange(emptyRole)
            else if (isRole(value)) {
              onChange({
                role: value,
                area: areaKinds(value)[0] ?? 'organization',
                id: '',
              })
            }
          }}
          options={[
            { value: '', content: 'Выберите роль' },
            ...roles.map((role) => ({
              value: role,
              content: roleLabels[role],
            })),
          ]}
        />
      </label>
      <label>
        Область роли
        <SingleSelect
          value={value.area}
          disabled={allowed.length < 2}
          onValueChange={(selectedValue) => {
            const area = allowed.find((kind) => kind === selectedValue)
            if (area) onChange({ ...value, area, id: '' })
          }}
          options={(allowed.length ? allowed : (['organization'] as const)).map(
            (kind) => ({ value: kind, content: areaLabels[kind] }),
          )}
        />
      </label>
      {value.area !== 'organization' && (
        <AreaSelect
          api={api}
          field={value.area}
          id={value.id}
          onChange={(id) => {
            onChange({ ...value, id })
          }}
        />
      )}
    </div>
  )
}

function AreaSelect({
  api,
  field,
  id,
  onChange,
}: {
  api: ApiClient
  field: AreaField
  id: string
  onChange: (id: string) => void
}) {
  const query = useQuery(roleAreas(api, field))
  const options = Array.from(query.data?.values() ?? [])
  return (
    <>
      <label>
        {areaLabels[field]}
        <SingleSelect
          value={id}
          disabled={!query.isSuccess || !options.length}
          onValueChange={(value) => {
            if (!value || query.data?.has(value)) onChange(value)
          }}
          options={[
            {
              value: '',
              content: query.isPending
                ? 'Загрузка областей'
                : options.length
                  ? 'Выберите область роли'
                  : 'Нет доступных областей',
            },
            ...options.map(({ id, name }) => ({ value: id, content: name })),
          ]}
        />
      </label>
      {query.isError && (
        <ErrorState
          reason="Не удалось загрузить области"
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      )}
    </>
  )
}
