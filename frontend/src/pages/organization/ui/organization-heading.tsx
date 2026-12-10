import { Layers } from '@gravity-ui/icons'
import type { ReactNode } from 'react'
import { PageHeading } from '@/shared/ui'

export function OrganizationHeading({ footer }: { footer?: ReactNode }) {
  return (
    <PageHeading
      title="Структура организации"
      icon={Layers}
      description="Команды, проекты и сервисы организации и связи между ними."
      footer={footer}
    />
  )
}
