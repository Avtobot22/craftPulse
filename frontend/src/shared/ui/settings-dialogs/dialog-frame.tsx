import { PortalProvider } from '@gravity-ui/uikit'
import { useId, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import './settings-dialogs.css'

interface DialogFrameProps {
  title: string
  description: string
  children?: ReactNode
  actions: ReactNode
  wide?: boolean
  onCancel: () => void
}

export function DialogFrame({
  title,
  description,
  children,
  actions,
  wide = false,
  onCancel,
}: DialogFrameProps) {
  const id = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    dialog.showModal()
    return () => {
      dialog.close()
    }
  }, [])

  return (
    <dialog
      ref={dialogRef}
      className={
        wide
          ? 'cp-settings-dialog cp-settings-dialog_wide'
          : 'cp-settings-dialog'
      }
      aria-labelledby={id + '-title'}
      aria-describedby={id + '-description'}
      onKeyDownCapture={(event) => {
        // Let the active popup handle Escape before the browser closes the dialog.
        if (
          event.key === 'Escape' &&
          event.currentTarget.querySelector(
            '[aria-haspopup][aria-expanded="true"], [role="tooltip"]',
          )
        )
          event.preventDefault()
      }}
      onCancel={(event) => {
        event.preventDefault()
        onCancel()
      }}
    >
      <h2 id={id + '-title'}>{title}</h2>
      <p id={id + '-description'}>{description}</p>
      <PortalProvider container={dialogRef}>
        {children}
        <footer className="cp-settings-dialog__actions">{actions}</footer>
      </PortalProvider>
    </dialog>
  )
}
