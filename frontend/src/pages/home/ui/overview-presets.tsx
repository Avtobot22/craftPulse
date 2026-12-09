import { Sliders } from '@gravity-ui/icons'
import { Button, Dialog, Icon, Text, TextInput } from '@gravity-ui/uikit'
import { useId, useState } from 'react'
import { SingleSelect } from '@/shared/ui'
import { overviewRoleIds, overviewRoles } from '../model/workspace-sections'
import type { SectionId } from '../model/workspace-sections'
import type {
  CustomPreset,
  OverviewPresetId,
} from '../model/workspace-preferences'
import { WorkspaceSectionChoices } from './workspace-section-choices'

export function OverviewPresetPicker({
  preset,
  available,
  sections,
  custom,
  onSelect,
  onSave,
}: {
  preset: OverviewPresetId
  available: SectionId[]
  sections: SectionId[]
  custom: CustomPreset | null
  onSelect: (preset: OverviewPresetId) => boolean
  onSave: (preset: CustomPreset) => boolean
}) {
  const errorId = useId()
  const [editing, setEditing] = useState(false)
  const [selectionFailed, setSelectionFailed] = useState(false)
  const options = [
    { value: 'original', content: 'Исходный обзор' },
    ...overviewRoleIds
      .filter((id) =>
        overviewRoles[id].sections.some((section) =>
          available.includes(section),
        ),
      )
      .map((value) => ({ value, content: overviewRoles[value].title })),
    ...(custom?.sections.some((section) => available.includes(section))
      ? [{ value: 'custom' as const, content: custom.name }]
      : []),
  ] satisfies { value: OverviewPresetId; content: string }[]

  return (
    <div className="cp-overview__personalization">
      <SingleSelect
        aria-label="Пресет обзора"
        aria-describedby={selectionFailed ? errorId : undefined}
        size="m"
        width="auto"
        options={options}
        value={preset}
        onValueChange={(value) => {
          const option = options.find((item) => item.value === value)
          if (option) setSelectionFailed(!onSelect(option.value))
        }}
      />
      <Button
        size="m"
        aria-haspopup="dialog"
        onClick={() => {
          setEditing(true)
        }}
      >
        <Icon data={Sliders} size={16} />
        {custom ? 'Изменить свой пресет' : 'Создать свой пресет'}
      </Button>
      {selectionFailed && (
        <Text
          as="p"
          className="cp-overview__preset-error"
          color="danger"
          id={errorId}
          role="alert"
        >
          Не удалось сохранить пресет на этом устройстве. Попробуйте ещё раз.
        </Text>
      )}
      {editing && (
        <PresetEditor
          initial={custom ?? { name: '', sections }}
          available={available}
          onClose={() => {
            setEditing(false)
          }}
          onSave={(value) => {
            const saved = onSave(value)
            if (saved) setSelectionFailed(false)
            return saved
          }}
        />
      )}
    </div>
  )
}

function PresetEditor({
  initial,
  available,
  onClose,
  onSave,
}: {
  initial: CustomPreset
  available: SectionId[]
  onClose: () => void
  onSave: (preset: CustomPreset) => boolean
}) {
  const titleId = useId()
  const nameId = useId()
  const [name, setName] = useState(initial.name)
  const [selected, setSelected] = useState(initial.sections)
  const [saveFailed, setSaveFailed] = useState(false)
  const valid =
    name.trim().length > 0 &&
    selected.some((section) => available.includes(section))

  return (
    <Dialog
      open
      onOpenChange={onClose}
      aria-labelledby={titleId}
      maxWidth="m"
      fullWidth
      hasCloseButton
      disableTransition
      modalClassName="cp-workspace-chrome"
    >
      <Dialog.Header caption="Свой пресет обзора" id={titleId} />
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (!valid) return

          if (onSave({ name: name.trim(), sections: selected })) {
            onClose()
          } else {
            setSaveFailed(true)
          }
        }}
      >
        <Dialog.Body>
          <div className="cp-preferences__stack">
            <label htmlFor={nameId}>Название</label>
            <TextInput id={nameId} value={name} onUpdate={setName} />
            <Text as="h2" variant="subheader-2">
              Разделы обзора
            </Text>
            <WorkspaceSectionChoices
              label="Разделы обзора"
              available={available}
              selected={selected}
              onChange={setSelected}
            />
            {saveFailed && (
              <Text as="p" color="danger" role="alert">
                Не удалось сохранить пресет на этом устройстве. Попробуйте ещё
                раз.
              </Text>
            )}
          </div>
        </Dialog.Body>
        <div className="cp-preferences__footer">
          <Button type="button" onClick={onClose}>
            Отмена
          </Button>
          <Button type="submit" view="action" disabled={!valid}>
            Сохранить пресет
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
