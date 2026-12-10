import { AccountShell } from '@/shared/ui'
import { routePaths } from '@/shared/config'

export function RouteError() {
  return (
    <AccountShell
      title="Не удалось открыть страницу"
      description="Попробуйте загрузить страницу ещё раз."
    >
      <a href="">Обновить страницу</a>
      <a href={routePaths.about}>О craftPulse</a>
    </AccountShell>
  )
}
