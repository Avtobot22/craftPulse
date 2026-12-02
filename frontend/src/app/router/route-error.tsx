import { AccountShell } from '@/shared/ui'
import { routePaths } from '@/shared/config'

export function RouteError() {
  return (
    <AccountShell title="Не удалось открыть страницу">
      <p>Попробуйте загрузить страницу ещё раз.</p>
      <a href="">Обновить страницу</a>
      <a href={routePaths.about}>О craftPulse</a>
    </AccountShell>
  )
}
