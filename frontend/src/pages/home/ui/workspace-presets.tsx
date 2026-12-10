import { Plus, Sliders } from '@gravity-ui/icons'
import {
  Button,
  Dialog,
  Icon,
  Select,
  Text,
  TextInput,
} from '@gravity-ui/uikit'
import { useId, useState } from 'react'
import { overviewRoleIds, overviewRoles } from '../model/workspace-sections'
import type { SectionId } from '../model/workspace-sections'
import type {
  CustomPreset,
  WorkspacePresetId,
} from '../model/workspace-preferences'
import { WorkspaceSectionChoices } from './workspace-section-choices'

const presetLabels = {
  overview: {
    picker: 'Пресет обзора',
    original: 'Исходный обзор',
    editor: 'Свой пресет обзора',
    sections: 'Разделы обзора',
  },
  menu: {
    picker: 'Пресет меню',
    original: 'Все разделы',
    editor: 'Свой пресет меню',
    sections: 'Разделы меню',
  },
}

export function WorkspacePresetPicker({
  kind,
  descriptionId,
  preset,
  available,
  sections,
  custom,
  onSelect,
  onSave,
}: {
  kind: keyof typeof presetLabels
  descriptionId?: string
  preset: WorkspacePresetId
  available: SectionId[]
  sections: SectionId[]
  custom: CustomPreset | null
  onSelect: (preset: WorkspacePresetId) => boolean
  onSave: (preset: CustomPreset) => boolean
}) {
  const errorId = useId()
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [selectionFailed, setSelectionFailed] = useState(false)
  const description = [descriptionId, selectionFailed ? errorId : undefined]
    .filter(Boolean)
    .join(' ')
  const labels = presetLabels[kind]
  const isMenu = kind === 'menu'
  const options = [
    { value: 'original', content: labels.original },
    ...overviewRoleIds
      .filter(
        (id) =>
          (isMenu && id === preset) ||
          overviewRoles[id].sections.some((section) =>
            available.includes(section),
          ),
      )
      .map((value) => ({ value, content: overviewRoles[value].title })),
    ...(custom &&
    (isMenu || custom.sections.some((section) => available.includes(section)))
      ? [{ value: 'custom' as const, content: custom.name }]
      : []),
  ] satisfies { value: WorkspacePresetId; content: string }[]
  return (
    <div className="cp-workspace-preset">
      <Select<unknown, WorkspacePresetId>
        aria-label={labels.picker}
        {...(description ? { 'aria-describedby': description } : {})}
        size="xl"
        width={isMenu ? 'max' : 'auto'}
        options={options}
        value={[preset]}
        title={options.find(({ value }) => value === preset)?.content ?? ''}
        open={open}
        onOpenChange={setOpen}
        onUpdate={([value]) => {
          if (value) setSelectionFailed(!onSelect(value))
        }}
        renderPopup={({ renderList }) => (
          <>
            {renderList()}
            <div className="cp-workspace-preset__action">
              <Button
                type="button"
                view="flat"
                size="xl"
                width="max"
                aria-haspopup="dialog"
                onClick={() => {
                  setOpen(false)
                  setEditing(true)
                }}
              >
                <Icon data={custom ? Sliders : Plus} size={16} />
                {custom ? 'Изменить свой пресет' : 'Создать свой пресет'}
              </Button>
            </div>
          </>
        )}
      />
      {selectionFailed && (
        <Text
          as="p"
          className="cp-workspace-preset__error"
          color="danger"
          id={errorId}
          role="alert"
        >
          Не удалось сохранить пресет на этом устройстве. Попробуйте ещё раз.
        </Text>
      )}
      {editing && (
        <PresetEditor
          kind={kind}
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
  kind,
  initial,
  available,
  onClose,
  onSave,
}: {
  kind: keyof typeof presetLabels
  initial: CustomPreset
  available: SectionId[]
  onClose: () => void
  onSave: (preset: CustomPreset) => boolean
}) {
  const labels = presetLabels[kind]
  const titleId = useId()
  const nameId = useId()
  const [name, setName] = useState(initial.name)
  const [selected, setSelected] = useState(initial.sections)
  const [saveFailed, setSaveFailed] = useState(false)
  const valid =
    name.trim().length > 0 &&
    (kind === 'menu' || selected.some((section) => available.includes(section)))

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
      <Dialog.Header caption={labels.editor} id={titleId} />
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
              {labels.sections}
            </Text>
            <WorkspaceSectionChoices
              label={labels.sections}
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
          <Button type="submit" view="normal" disabled={!valid}>
            Сохранить пресет
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
