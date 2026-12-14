import { Pencil } from '@gravity-ui/icons'
import { Button, Icon } from '@gravity-ui/uikit'
import { Link, useLocation } from 'react-router'
import { routePaths } from '@/shared/config'

type Props =
  | {
      section: 'teams' | 'projects' | 'services' | 'components'
      id: string
      name: string
    }
  | { section?: undefined }

export function StructureEditLink(props: Props) {
  const { search } = useLocation()
  const record = props.section
    ? new URLSearchParams({
        tab: props.section === 'components' ? 'services' : props.section,
        section: props.section,
        record: props.id,
      }).toString()
    : ''
  const label = props.section ? 'Изменить ' + props.name : 'Настроить'
  return (
    <Button
      component={Link}
      role="link"
      to={{ pathname: routePaths.organization, search: record }}
      state={{ structureSearch: search }}
      size="m"
      view={props.section ? 'flat-secondary' : 'outlined'}
      aria-label={label}
      title={props.section ? label : undefined}
    >
      {props.section ? <Icon data={Pencil} size={16} /> : label}
    </Button>
  )
}
