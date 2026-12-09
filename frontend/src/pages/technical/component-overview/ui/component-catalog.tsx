import { generatePath } from 'react-router'
import type { components } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { routePaths } from '@/shared/config'
import { DataTable, InspectionLink } from '@/shared/ui'

type CatalogComponent = Pick<
  components['schemas']['ProjectComponent'],
  'id' | 'path_prefix'
> & {
  service_id?: string
}

export function ComponentCatalog({
  components,
  services,
  context,
}: {
  components: readonly CatalogComponent[]
  services: CurrentUser['areas']['services']
  context: URLSearchParams
}) {
  const groups = new Map<string | undefined, CatalogComponent[]>()
  for (const component of components) {
    const group = groups.get(component.service_id) ?? []
    group.push(component)
    groups.set(component.service_id, group)
  }

  return (
    <DataTable label="Компоненты проекта">
      <thead>
        <tr>
          <th scope="col">Компонент</th>
        </tr>
      </thead>
      {Array.from(groups, ([serviceId, group]) => {
        const name = services.find(({ id }) => id === serviceId)?.name
        return (
          <tbody key={serviceId ?? ''}>
            {name && (
              <tr>
                <th scope="rowgroup">{name}</th>
              </tr>
            )}
            {group.map(({ id, path_prefix }) => (
              <tr key={id}>
                <td
                  className={name ? 'cp-component-overview__child' : undefined}
                >
                  <InspectionLink
                    id={`component-catalog-${id}`}
                    to={{
                      pathname: generatePath(routePaths.componentOverview, {
                        componentId: id,
                      }),
                      search: context.toString(),
                    }}
                  >
                    {path_prefix || 'Весь репозиторий'}
                  </InspectionLink>
                </td>
              </tr>
            ))}
          </tbody>
        )
      })}
    </DataTable>
  )
}
