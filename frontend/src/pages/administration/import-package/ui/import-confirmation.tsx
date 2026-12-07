import { Button, Spin } from '@gravity-ui/uikit'
import { DialogFrame } from '@/shared/ui'

export function ImportConfirmation({
  project,
  schema,
  file,
  snapshot,
  sending,
  onConfirm,
  onClose,
}: {
  project: string
  schema: string
  file: File
  snapshot: boolean
  sending: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  return (
    <DialogFrame
      title="Передать пакет?"
      description="Проверьте параметры и файл перед отправкой."
      onCancel={() => {
        if (!sending) onClose()
      }}
      actions={
        <>
          <Button
            size="xl"
            view="outlined"
            onClick={onClose}
            disabled={sending}
          >
            Вернуться к форме
          </Button>
          <Button
            size="xl"
            view="action"
            onClick={() => {
              onConfirm()
            }}
            disabled={sending}
          >
            Подтвердить отправку
          </Button>
        </>
      }
    >
      <dl className="cp-settings-dialog__details">
        <dt>Проект</dt>
        <dd>{project}</dd>
        <dt>Схема</dt>
        <dd>{schema}</dd>
        <dt>Файл</dt>
        <dd className="cp-import__filename">{file.name}</dd>
        <dt>Охват</dt>
        <dd>
          {snapshot ? 'Только текущее состояние' : 'По содержимому файла'}
        </dd>
      </dl>
      <div className="cp-import__progress" role="status">
        {sending && (
          <>
            <Spin size="s" aria-hidden="true" />
            Передаём файл. Ожидаем квитанцию.
          </>
        )}
      </div>
    </DialogFrame>
  )
}
