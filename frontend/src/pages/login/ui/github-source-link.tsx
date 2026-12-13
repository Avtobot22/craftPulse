import { Button, Flex, Text } from '@gravity-ui/uikit'
import { useOutletContext, useSearchParams } from 'react-router'
import type { CurrentUser } from '@/shared/auth'
import { routePaths } from '@/shared/config'
import { useOrganizationMethods } from '../api/account'
import { githubError } from '../model/account-errors'
import { GitHubButton } from './github-button'

export function GitHubSourceLink() {
  const { organization } = useOutletContext<CurrentUser>()
  const methods = useOrganizationMethods(organization.slug)
  const [params] = useSearchParams()
  const reason = params.get('github_error')
  if (methods.isPending)
    return <Text role="status">Проверяем доступность GitHub…</Text>
  if (methods.isError)
    return (
      <Flex direction="column" gap="spacing-2">
        <Text role="alert">Не удалось проверить доступность GitHub.</Text>
        <Button onClick={() => void methods.refetch()}>Повторить</Button>
      </Flex>
    )
  if (!methods.data?.github)
    return <Text>Вход через GitHub в этой организации не настроен.</Text>
  return (
    <Flex direction="column" gap="spacing-2">
      <Text>
        Привяжите профиль для входа в CraftPulse и просмотра MR, сборок CI и
        находок в доступных вам репозиториях.
      </Text>
      {reason && (
        <Text role="alert">
          {reason === 'unlinked'
            ? 'Войдите с логином организации или подтвердите почту и повторите привязку.'
            : githubError(reason)}
        </Text>
      )}
      <GitHubButton returnTo={routePaths.sourceLinks} />
    </Flex>
  )
}
