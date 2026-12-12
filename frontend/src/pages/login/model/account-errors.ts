import { AccountRequestError } from '../api/account'

export function accountError(error: unknown, detail: string) {
  if (error instanceof AccountRequestError) {
    if (error.status === 429) return 'Слишком много попыток. Попробуйте позже.'
    if (error.status === 503)
      return 'Сервис временно недоступен. Попробуйте ещё раз позже.'
    if (error.status === 403)
      return 'Доступ закрыт. Обратитесь к администратору организации.'
    if (error.status >= 400 && error.status < 500) return detail
  }
  return 'Не удалось связаться с craftPulse. Проверьте соединение и повторите.'
}

export function githubError(code: string | null) {
  if (!code) return null
  if (code === 'unlinked')
    return 'Этот профиль GitHub ещё не привязан к участнику организации. Войдите с логином организации или по почте и откройте «Способы входа». Если вы ещё не участник, попросите приглашение у администратора.'
  if (code === 'cancelled')
    return 'Вход через GitHub отменён. Вы можете повторить попытку.'
  if (code === 'expired')
    return 'Время входа через GitHub истекло. Начните заново.'
  if (code === 'conflict')
    return 'Этот профиль GitHub уже связан с другой учётной записью.'
  return 'Не удалось завершить вход через GitHub. Попробуйте ещё раз.'
}
