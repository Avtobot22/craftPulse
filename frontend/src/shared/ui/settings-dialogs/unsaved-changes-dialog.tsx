import { Button } from '@gravity-ui/uikit'
import { useEffect, useRef } from 'react'
import { useBlocker } from 'react-router'
import { routePaths } from '@/shared/config'
import { DialogFrame } from './dialog-frame'

export interface UnsavedChangesDialogProps {
  formName: string
  dirty: boolean
  /** Defer the navigation prompt until the confirmation dialog has closed. */
  confirmationOpen?: boolean
  hasSensitiveInput?: boolean
  /** Clear the local draft before allowing navigation. */
  onDiscard: () => void
  allowSearchChanges?: boolean
  discardRequested?: boolean
  onKeepEditing?: () => void
}

export function UnsavedChangesDialog({
  formName,
  dirty,
  confirmationOpen = false,
  hasSensitiveInput = false,
  onDiscard,
  allowSearchChanges = false,
  discardRequested = false,
  onKeepEditing,
}: UnsavedChangesDialogProps) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    const path = nextLocation.pathname
    // The session and access guards are allowed to remove protected content.
    return (
      dirty &&
      !(allowSearchChanges && currentLocation.pathname === path) &&
      path !== routePaths.sessionExpired &&
      path !== routePaths.unavailable
    )
  })

  useEffect(() => {
    if (!dirty) return
    function warnBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', warnBeforeUnload)
    return () => {
      window.removeEventListener('beforeunload', warnBeforeUnload)
    }
  }, [dirty])

  useEffect(() => {
    if (!dirty && blocker.state === 'blocked') blocker.reset()
  }, [dirty, blocker])

  if (
    !dirty ||
    confirmationOpen ||
    (!discardRequested && blocker.state !== 'blocked')
  )
    return null

  return (
    <UnsavedPrompt
      onKeepEditing={
        blocker.state === 'blocked' ? blocker.reset : onKeepEditing
      }
      onDiscard={() => {
        onDiscard()
        if (blocker.state === 'blocked') blocker.proceed()
      }}
      formName={formName}
      hasSensitiveInput={hasSensitiveInput}
    />
  )
}

function UnsavedPrompt({
  onKeepEditing,
  formName,
  hasSensitiveInput,
  onDiscard,
}: {
  onKeepEditing: (() => void) | undefined
  formName: string
  hasSensitiveInput: boolean
  onDiscard: () => void
}) {
  const discarding = useRef(false)

  function discard() {
    if (discarding.current) return
    discarding.current = true
    onDiscard()
  }

  return (
    <DialogFrame
      title="Изменения не сохранены"
      description={`В форме «${formName}» есть несохранённые изменения.`}
      onCancel={() => onKeepEditing?.()}
      actions={
        <>
          <Button view="normal" size="xl" onClick={onKeepEditing}>
            Продолжить редактирование
          </Button>
          <Button view="outlined" size="xl" onClick={discard}>
            Отбросить изменения
          </Button>
        </>
      }
    >
      {hasSensitiveInput && (
        <p>После ухода секретные значения нельзя будет восстановить.</p>
      )}
    </DialogFrame>
  )
}
