import { Xmark } from '@gravity-ui/icons'
import { Button, Icon, Modal, PortalProvider, Text } from '@gravity-ui/uikit'
import { useId, useRef } from 'react'
import type { ReactNode } from 'react'

export function WorkspacePanel({
  side,
  title,
  open,
  onClose,
  children,
}: {
  side: 'left' | 'right'
  title: string
  open: boolean
  onClose: () => void
  children: ReactNode
}) {
  const titleId = useId()
  const panel = useRef<HTMLDivElement>(null)
  return (
    <Modal
      className={'cp-workspace-chrome cp-shell-panel cp-shell-panel--' + side}
      contentClassName="cp-shell-panel__body"
      aria-labelledby={titleId}
      open={open}
      onOpenChange={onClose}
      floatingRef={panel}
      disableTransition
      disableVisuallyHiddenDismiss
    >
      <div className="cp-shell-panel__header">
        <Text id={titleId} as="h2" variant="subheader-2">
          {title}
        </Text>
        <Button view="flat" size="xl" aria-label="Закрыть" onClick={onClose}>
          <Icon data={Xmark} size={18} />
        </Button>
      </div>
      <PortalProvider container={panel}>{children}</PortalProvider>
    </Modal>
  )
}
