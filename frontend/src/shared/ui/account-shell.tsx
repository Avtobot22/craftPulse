import { Person } from '@gravity-ui/icons'
import { Card, Flex } from '@gravity-ui/uikit'
import type { ComponentProps, ReactNode } from 'react'
import { Brand } from '@/shared/brand'
import { PageHeading } from './page-heading'
import './account.css'

export function AccountShell({
  title,
  icon = Person,
  description,
  navigation,
  children,
}: {
  title: string
  icon?: ComponentProps<typeof PageHeading>['icon']
  description: ReactNode
  navigation?: ReactNode
  children: ReactNode
}) {
  return (
    <main
      className={navigation ? 'cp-account cp-account--entry' : 'cp-account'}
    >
      <a
        className="cp-account__brand"
        href="/about"
        aria-label="craftPulse, о продукте"
      >
        <Brand />
      </a>
      <Card view="outlined" className="cp-account__card">
        <Flex direction="column" gap="spacing-4" className="cp-account__body">
          {navigation}
          <PageHeading title={title} icon={icon} description={description} />
          {children}
        </Flex>
      </Card>
    </main>
  )
}
