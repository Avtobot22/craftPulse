import { PageHeading } from '@/shared/ui'
import { Pulse } from '@gravity-ui/icons'
import { Flex } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import { useOutletContext } from 'react-router'
import { ApiError } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import {
  EmptyState,
  ErrorState,
  LoadingState,
  UnavailableRedirect,
} from '@/shared/ui'
import { getLatestInstallationProtocol } from '../api/installation-protocol'
import { ProtocolDetails } from './protocol-details'

export function InstallationPage({ api }: { api: ApiClient }) {
  const { organization } = useOutletContext<CurrentUser>()
  const query = useQuery(getLatestInstallationProtocol(api, organization.id))
  const error = query.error instanceof ApiError ? query.error : null
  if (error?.kind === 'forbidden') return <UnavailableRedirect error={error} />

  return (
    <Flex as="section" direction="column" gap="spacing-4">
      <PageHeading
        title="Диагностика установки"
        icon={Pulse}
        description="Состояние компонентов установки и доступность подключённых служб."
      />
      {query.isPending ? (
        <LoadingState />
      ) : error?.kind === 'not-found' ? (
        <EmptyState
          reason="history"
          title="Проверка установки ещё не запускалась"
          description="Запустите проверку вне сайта по инструкции установки."
        />
      ) : query.isError ? (
        <ErrorState
          reason="Не удалось загрузить протокол установки"
          {...(error?.problem
            ? { correlationId: error.problem.correlation_id }
            : {})}
          retrying={query.isFetching}
          onRetry={() => {
            void query.refetch()
          }}
        />
      ) : (
        <ProtocolDetails protocol={query.data} />
      )}
    </Flex>
  )
}
