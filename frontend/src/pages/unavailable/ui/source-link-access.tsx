import { Alert, Flex, Text } from '@gravity-ui/uikit'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { ApiError, listSourceLinks } from '@/shared/api'
import type { ApiClient } from '@/shared/api'
import { routePaths } from '@/shared/config'
import { EmptyState } from '@/shared/ui'
import {
  readSourceLinkResult,
  rememberSourceLinkRetry,
  sourceLinkReturnPath,
  takeSourceLinkRetry,
} from '../model/source-link-return'
import { JenkinsAuthorizationForm } from './jenkins-authorization-form'

function tokenProviderLabel(provider: string) {
  if (provider === 'sonarqube') return 'SonarQube'
  if (provider === 'jenkins') return 'Jenkins'
  return 'источника'
}

function startErrorMessage(error: unknown, providerName?: string) {
  const status = error instanceof ApiError ? error.problem?.status : undefined
  if (status === 409) return 'Источник сейчас не принимает разрешения.'
  if (status === 404) return 'Подключение больше недоступно.'
  if (providerName && (status === 400 || status === 422))
    return `Проверьте имя пользователя и формат API-токена ${providerName}.`
  return providerName
    ? `Не удалось сохранить токен ${providerName}. Попробуйте ещё раз.`
    : 'Не удалось начать разрешение доступа. Попробуйте ещё раз.'
}

export function SourceLinkAccess({
  api,
  identity,
  deniedFrom,
  githubLink,
}: {
  api: ApiClient
  identity: string | undefined
  deniedFrom: unknown
  githubLink?: ReactNode
}) {
  const location = useLocation()
  const navigate = useNavigate()
  const result = readSourceLinkResult(location.search)
  const returnPath = sourceLinkReturnPath(location)
  const links = useQuery({
    queryKey: ['source-links', location.key, identity],
    queryFn: ({ signal }) => listSourceLinks(api, signal),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const offers =
    links.data?.filter(({ state, authorizationMethod }) =>
      authorizationMethod === 'github_identity'
        ? Boolean(githubLink)
        : (location.pathname === routePaths.sourceLinks &&
            state === 'linked') ||
          state === 'not_linked' ||
          state === 'expired' ||
          state === 'revoked' ||
          (authorizationMethod === 'personal_token' && state === 'linked'),
    ) ?? []
  const request = useRef<AbortController | null>(null)
  const [pending, setPending] = useState<string>()
  const [failure, setFailure] = useState<{ id: string; message: string }>()

  useEffect(() => () => request.current?.abort(), [])

  async function authorize(
    connectionId: string,
    credentials?: { login: string; token: string },
    providerName?: string,
  ) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setPending(connectionId)
    setFailure(undefined)
    let redirecting = false
    try {
      let authorizationUrl: string | undefined
      if (credentials) {
        await api.putJenkinsSourceLink(
          connectionId,
          credentials,
          controller.signal,
        )
      } else {
        const { data } = await api.startSourceLink(
          connectionId,
          returnPath,
          controller.signal,
        )
        authorizationUrl = data.authorization_url
      }
      if (controller.signal.aborted) return
      if (
        identity &&
        !result &&
        (location.pathname === routePaths.unavailable ||
          location.pathname === routePaths.sourceLinks) &&
        deniedFrom !== undefined
      ) {
        rememberSourceLinkRetry(identity, deniedFrom)
      }
      if (authorizationUrl) {
        window.location.replace(authorizationUrl)
        redirecting = true
      } else {
        const state: unknown = location.state
        const search = new URLSearchParams(location.search)
        search.set(
          'source_link_result',
          providerName === 'SonarQube'
            ? 'sonar_linked'
            : providerName === 'Jenkins'
              ? 'jenkins_linked'
              : 'linked',
        )
        void navigate(
          {
            pathname: location.pathname,
            search: search.toString(),
            hash: location.hash,
          },
          { replace: true, state },
        )
      }
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof ApiError && error.kind === 'auth-required') return
      setFailure({
        id: connectionId,
        message: startErrorMessage(error, providerName),
      })
    } finally {
      if (!controller.signal.aborted && !redirecting) {
        request.current = null
        setPending(undefined)
      }
    }
  }

  function retryTransition() {
    const usesStoredRetry =
      location.pathname === routePaths.unavailable ||
      location.pathname === routePaths.sourceLinks
    const path = usesStoredRetry
      ? identity && takeSourceLinkRetry(identity)
      : returnPath
    void navigate(path ?? routePaths.home, { replace: true })
  }

  if (!result && offers.length === 0) {
    if (location.pathname !== routePaths.sourceLinks) return null
    if (links.isError)
      return <Text role="alert">Не удалось загрузить подключения.</Text>
    return links.isPending ? (
      <Text role="status">Загружаем подключения.</Text>
    ) : (
      <EmptyState title="Нет источников, которым требуется личное разрешение." />
    )
  }

  return (
    <>
      {(result === 'linked' ||
        result === 'jenkins_linked' ||
        result === 'sonar_linked') && (
        <Alert
          theme="success"
          title={
            <span role="status">
              {result === 'jenkins_linked'
                ? 'Токен Jenkins сохранён.'
                : result === 'sonar_linked'
                  ? 'Токен SonarQube сохранён.'
                  : 'Доступ к источнику разрешён.'}
            </span>
          }
          actions={
            <Alert.Actions>
              <Alert.Action view="outlined" size="m" onClick={retryTransition}>
                Повторить переход
              </Alert.Action>
            </Alert.Actions>
          }
        />
      )}
      {result === 'link_failed' && (
        <Alert
          theme="warning"
          title={
            <span role="status">Не удалось разрешить доступ к источнику.</span>
          }
          actions={
            offers.length === 0 && !links.isPending ? (
              <Alert.Actions>
                <Alert.Action
                  view="outlined"
                  size="m"
                  loading={links.isFetching}
                  onClick={() => {
                    void links.refetch()
                  }}
                >
                  Проверить подключения
                </Alert.Action>
              </Alert.Actions>
            ) : undefined
          }
        />
      )}
      {offers.map(
        ({
          connection_id,
          display_name,
          provider,
          authorizationMethod,
          state,
        }) => (
          <section key={connection_id} aria-label={display_name}>
            {authorizationMethod === 'github_identity' ? (
              <Alert
                theme={state === 'linked' ? 'success' : 'info'}
                title="GitHub"
                message={
                  state === 'linked'
                    ? 'Профиль GitHub привязан. Доступ к MR и сборкам CI зависит от прав в репозитории.'
                    : githubLink
                }
              />
            ) : authorizationMethod === 'oauth' && state === 'linked' ? (
              <Alert
                theme="success"
                title={display_name}
                message="Доступ разрешён."
              />
            ) : authorizationMethod === 'unknown' ? (
              <Alert
                theme="info"
                title={display_name}
                message="Этот способ личного доступа не поддерживается текущей версией интерфейса."
              />
            ) : authorizationMethod === 'personal_token' ? (
              <Alert
                theme="info"
                title={display_name}
                message={
                  <JenkinsAuthorizationForm
                    key={location.key}
                    providerName={tokenProviderLabel(provider)}
                    linked={state === 'linked'}
                    pending={pending === connection_id}
                    disabled={pending !== undefined}
                    error={
                      failure?.id === connection_id
                        ? failure.message
                        : undefined
                    }
                    authorize={(credentials) => {
                      void authorize(
                        connection_id,
                        credentials,
                        tokenProviderLabel(provider),
                      )
                    }}
                  />
                }
              />
            ) : (
              <Alert
                theme="info"
                title={display_name}
                message={
                  <Flex direction="column" gap="spacing-2">
                    <Text>
                      {provider === 'jira_cloud'
                        ? 'Разрешите craftPulse проверять доступ к проектам и задачам от вашего имени.'
                        : provider === 'confluence_cloud' ||
                            provider === 'confluence_dc'
                          ? 'Разрешите craftPulse читать документы от вашего имени.'
                          : 'Разрешите craftPulse читать данные источника от вашего имени.'}
                    </Text>
                    {failure?.id === connection_id && (
                      <Text role="alert">{failure.message}</Text>
                    )}
                    {pending === connection_id && (
                      <Text role="status">
                        Подготавливаем переход к источнику.
                      </Text>
                    )}
                  </Flex>
                }
                actions={
                  <Alert.Actions>
                    <Alert.Action
                      view="outlined"
                      size="m"
                      loading={pending === connection_id}
                      disabled={pending !== undefined}
                      onClick={() => {
                        void authorize(connection_id)
                      }}
                    >
                      {result === 'link_failed'
                        ? 'Повторить разрешение'
                        : 'Разрешить доступ'}
                    </Alert.Action>
                  </Alert.Actions>
                }
              />
            )}
          </section>
        ),
      )}
    </>
  )
}
