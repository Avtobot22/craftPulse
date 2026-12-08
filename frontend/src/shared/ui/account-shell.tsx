import { Card, Flex, Text } from '@gravity-ui/uikit'
import type { ReactNode } from 'react'
import { Brand } from '@/shared/brand'
import './account.css'

export function AccountShell({
  title,
  icon,
  navigation,
  children,
}: {
  title: string
  icon?: ReactNode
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
          {icon && (
            <span className="cp-account__icon" aria-hidden="true">
              {icon}
            </span>
          )}
          <Text as="h1" variant="header-1">
            {title}
          </Text>
          {children}
        </Flex>
      </Card>
    </main>
  )
}
