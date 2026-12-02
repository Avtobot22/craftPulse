import { Card, Flex, Text } from '@gravity-ui/uikit'
import { useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import './account.css'

export function AccountShell({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [title])
  return (
    <main className="cp-account">
      <Card view="outlined" className="cp-account__card">
        <Flex direction="column" gap="spacing-4" padding="spacing-6">
          <Text as="span" variant="subheader-2" color="secondary">
            craftPulse
          </Text>
          <Text ref={heading} as="h1" tabIndex={-1} variant="header-2">
            {title}
          </Text>
          {children}
        </Flex>
      </Card>
    </main>
  )
}
