import { Button } from '@gravity-ui/uikit'
import { useNavigate } from 'react-router'
import { createLoginPageUrl } from '@/shared/auth'

export function LoginModes({
  mode,
  returnTo,
}: {
  mode: 'account' | 'address'
  returnTo: string
}) {
  const navigate = useNavigate()
  const personal =
    returnTo === '/' ? '/login' : createLoginPageUrl(null, returnTo)
  const address = createLoginPageUrl(null, returnTo) + '&choose=1'
  return (
    <div className="cp-login-modes" role="group" aria-label="Режим входа">
      <Button
        type="button"
        size="xl"
        view="flat"
        selected={mode === 'account'}
        onClick={() => {
          if (mode !== 'account') void navigate(personal)
        }}
      >
        Личный аккаунт
      </Button>
      <Button
        type="button"
        size="xl"
        view="flat"
        selected={mode === 'address'}
        onClick={() => {
          if (mode !== 'address') void navigate(address)
        }}
      >
        По адресу организации
      </Button>
    </div>
  )
}
