import { Clock } from '@gravity-ui/icons'
import { Button } from '@gravity-ui/uikit'
import { Navigate, useSearchParams } from 'react-router'
import { createLoginPageUrl, safeReturnTo } from '@/shared/auth'
import type { SessionController } from '@/shared/auth'
import { routePaths } from '@/shared/config'
import { AccountShell } from '@/shared/ui'

export function SessionExpiredPage({
  session,
}: {
  session: SessionController
}) {
  const [params] = useSearchParams()
  if (params.get('return_to') === '/') {
    return <Navigate to={routePaths.about} replace />
  }
  const organization = session.getLoginOrganization()
  const returnTo = safeReturnTo(params.get('return_to'))
  const login = createLoginPageUrl(organization, returnTo)
  const recovery = new URLSearchParams({ return_to: returnTo })
  if (organization) recovery.set('organization', organization)
  return (
    <AccountShell
      title="Сессия завершилась"
      icon={Clock}
      description={
        <span role="alert">После входа вы вернётесь на прежнюю страницу.</span>
      }
    >
      <Button href={login} view="normal" size="xl" width="max">
        Войти снова
      </Button>
      <div className="cp-account__return-links">
        <a href={routePaths.about}>О craftPulse</a>
        <a href={'/recover?' + recovery.toString()}>Забыли пароль?</a>
      </div>
      <details className="cp-account__draft-note">
        <summary>Что с незавершённой формой?</summary>
        <p>
          Форма не отправится автоматически. После входа заполните секретные
          поля заново и повторно выберите файл, если добавляли его.
        </p>
      </details>
    </AccountShell>
  )
}
