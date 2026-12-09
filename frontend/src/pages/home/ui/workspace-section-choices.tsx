import { Checkbox, Icon, Text } from '@gravity-ui/uikit'
import { workspaceSections } from '../model/workspace-sections'
import type { SectionId } from '../model/workspace-sections'

export function WorkspaceSectionChoices({
  label,
  available,
  selected,
  onChange,
}: {
  label: string
  available: SectionId[]
  selected: SectionId[]
  onChange: (sections: SectionId[]) => void
}) {
  return (
    <div className="cp-preferences__choices" role="group" aria-label={label}>
      {available.map((id) => {
        const { title, description, icon } = workspaceSections[id]
        return (
          <Checkbox
            className="cp-preferences__choice"
            key={id}
            size="l"
            checked={selected.includes(id)}
            onUpdate={(checked) => {
              onChange(
                checked
                  ? [...selected, id]
                  : selected.filter((item) => item !== id),
              )
            }}
          >
            <span className="cp-preferences__choice-body">
              <Icon data={icon} size={19} />
              <Text variant="subheader-1">{title}</Text>
              <Text
                className="cp-preferences__description"
                color="secondary"
                variant="body-1"
              >
                {description}
              </Text>
            </span>
          </Checkbox>
        )
      })}
    </div>
  )
}
