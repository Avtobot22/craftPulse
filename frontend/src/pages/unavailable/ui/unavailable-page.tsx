import { ShieldCheck } from '@gravity-ui/icons'
import { Button, Flex } from '@gravity-ui/uikit'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, type ReactNode } from 'react'
import { useLocation, useNavigate, useOutletContext } from 'react-router'
import type { To } from 'react-router'
import type { ApiClient } from '@/shared/api'
import type { CurrentUser } from '@/shared/auth'
import { SourceLinkAccess } from './source-link-access'
import { routePaths } from '@/shared/config'
import { PageHeading } from '@/shared/ui'

interface UnavailableReturn {
  to: To
  focusId?: string
  viaHistory?: boolean
}

export function UnavailablePage({
  api,
  currentUser,
  correlationId,
  forbidden,
  githubLink,
}: {
  api: ApiClient
  currentUser?: CurrentUser
  correlationId?: string | undefined
  forbidden?: boolean
  githubLink?: ReactNode
}) {
  const location = useLocation()
  const navigate = useNavigate()
  const state: unknown = location.state
  const navigation = state && typeof state === 'object' ? state : {}
  const context = useOutletContext<{
    user?: CurrentUser['user']
    organization?: CurrentUser['organization']
    unavailableReturn?: UnavailableReturn
  } | null>()
  const queries = useQueryClient()

  useEffect(() => {
    // Retire detached detail queries and lists that could contain the denied object.
    queries.removeQueries({
      type: 'inactive',
      predicate: ({ queryKey }) => queryKey[0] !== 'session',
    })
  }, [location.key, queries])

  const code =
    correlationId ??
    ('correlationId' in navigation &&
    typeof navigation.correlationId === 'string' &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(
      navigation.correlationId,
    )
      ? navigation.correlationId
      : undefined)
  const denied =
    forbidden ?? ('forbidden' in navigation && navigation.forbidden === true)
  const areaReason = 'areaReason' in navigation ? navigation.areaReason : null
  const reason =
    areaReason === 'service-unavailable'
      ? 'Выбранный сервис недоступен. Выберите другой сервис в области просмотра.'
      : areaReason === 'project-team'
        ? 'Выбранный проект недоступен в этой команде. Выберите другую область.'
        : denied
          ? 'Это действие недоступно вашей роли.'
          : 'Не удалось открыть объект или область.'
  const sourceLinks = location.pathname === routePaths.sourceLinks
  const back = context?.unavailableReturn
  const user = currentUser ?? context
  const identity =
    user?.organization && user.user
      ? `${user.organization.id}.${user.user.id}`
      : undefined
  return (
    <Flex direction="column" gap="spacing-4">
      <PageHeading
        title={
          sourceLinks ? 'Доступ к источникам' : 'Объект или область недоступны'
        }
        icon={ShieldCheck}
        description={
          sourceLinks ? (
            'Связь учётной записи CraftPulse с подключёнными источниками.'
          ) : (
            <span role="alert" aria-label="Ошибка">
              {reason}
              {code && (
                <>
                  <br />
                  <span className="cp-technical-value__text">
                    Код диагностики (correlation_id): {code}
                  </span>
                </>
              )}
            </span>
          )
        }
        actions={
          !sourceLinks && (
            <Button
              view="normal"
              size="xl"
              onClick={() => {
                if (back?.viaHistory) {
                  void navigate(-1)
                  return
                }
                void navigate(back?.to ?? routePaths.home, {
                  replace: true,
                  state: back?.focusId
                    ? { taskReturnFocus: back.focusId }
                    : undefined,
                })
              }}
            >
              {back ? 'К списку' : 'К обзору'}
            </Button>
          )
        }
      />
      <SourceLinkAccess
        key={location.key}
        api={api}
        identity={identity}
        githubLink={githubLink}
        deniedFrom={
          'deniedFrom' in navigation ? navigation.deniedFrom : undefined
        }
      />
    </Flex>
  )
}
