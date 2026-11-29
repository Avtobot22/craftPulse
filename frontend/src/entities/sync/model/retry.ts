import type { components, OpenCodes } from '@/shared/api'

type SyncStatus = OpenCodes<components['schemas']['SyncDataKindStatus']>

export const replaceSyncCredentials =
  'Сбор недоступен. Для восстановления доступа замените учётные данные.'

export function requiresSyncCredentials(
  data: SyncStatus,
  credentialsSetAt: string | null,
) {
  return (
    data.phase === 'stopped' &&
    (data.last_error_code === 'unauthorized' ||
      data.last_error_code === 'forbidden') &&
    (!credentialsSetAt ||
      !data.last_attempt_at ||
      Date.parse(credentialsSetAt) <= Date.parse(data.last_attempt_at))
  )
}
