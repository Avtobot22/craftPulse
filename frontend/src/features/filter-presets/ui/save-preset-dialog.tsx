import { Button, TextInput } from '@gravity-ui/uikit'
import { useId } from 'react'
import { DialogFrame, FormField } from '@/shared/ui'

export function SavePresetDialog({
  error,
  onCancel,
  onSave,
}: {
  error: string | undefined
  onCancel: () => void
  onSave: (name: string) => void
}) {
  const formId = useId()
  return (
    <DialogFrame
      title="Сохранить набор фильтров"
      description="Набор запомнит применённые фильтры для этой области в текущем браузере."
      onCancel={onCancel}
      actions={
        <>
          <Button size="xl" onClick={onCancel}>
            Отмена
          </Button>
          <Button type="submit" form={formId} size="xl" view="normal">
            Сохранить набор
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault()
          const name = new FormData(event.currentTarget).get('name')
          if (typeof name === 'string') onSave(name)
        }}
      >
        <FormField label="Название набора" error={error}>
          {(id, errorId) => (
            <TextInput
              id={id}
              name="name"
              size="xl"
              aria-describedby={errorId}
              controlProps={{ required: true, maxLength: 100 }}
            />
          )}
        </FormField>
      </form>
    </DialogFrame>
  )
}
