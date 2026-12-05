import type { components, OpenCodes } from '@/shared/api'

type Connection = OpenCodes<components['schemas']['Connection']>
const day = 86_400_000

export function expiryWarning(expires: string | null | undefined, now: number) {
  if (!expires) return undefined
  const days = Math.ceil((Date.parse(expires) - now) / day)
  if (days <= 0) return 'Указанный срок ключа истёк'
  if (days <= 30) return `До указанного окончания доступа: ${String(days)} дн.`
  return undefined
}

export function affectedReports(
  connection: Connection,
  collected: readonly string[],
) {
  const kinds = new Set(collected)
  const scopes = new Set(connection.scopes.map((s) => s.kind))
  const reports = []
  if (kinds.has('tasks') || scopes.has('tracker_project'))
    reports.push('Поток задач и динамика эпиков')
  if (
    kinds.has('sprints') ||
    (scopes.has('tracker_project') &&
      connection.capabilities.some(
        (c) => c.capability === 'read_sprint_history' && c.state !== 'missing',
      ))
  )
    reports.push('Исходный план, изменения и результат спринта')
  if (kinds.has('merge_requests') || scopes.has('repository'))
    reports.push('Очередь ревью и время до первого ответа')
  if (kinds.has('ci') || scopes.has('ci_project'))
    reports.push('Время сборок, результаты проверок и повторные попытки')
  if (kinds.has('reports') || scopes.has('analysis_project'))
    reports.push('Качество кода и история отчётов анализаторов')
  if (kinds.has('documents') || scopes.has('wiki_space'))
    reports.push('Каталог и изменения документации')
  return reports
}
