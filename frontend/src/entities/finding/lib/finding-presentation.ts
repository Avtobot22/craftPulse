import type { components, OpenCodes } from '@/shared/api'
import { contractLabel, technicalLabels } from '@/shared/config'

type Severity = OpenCodes<components['schemas']['Severity']>

const ruleTitles: Record<string, string> = {
  'code:unused': 'Неиспользуемое объявление',
  'code:no-unused-vars': 'Неиспользуемое объявление или импорт',
  'code:@typescript-eslint/no-unused-vars':
    'Неиспользуемое объявление или импорт',
  'code:F401': 'Неиспользуемый импорт Python',
  'docs:missing-file': 'Ссылка на отсутствующий файл',
  'docs:missing-anchor': 'Ссылка на отсутствующий якорь',
  'openapi:oas3-schema': 'Нарушение схемы OpenAPI',
}

const nativeLevelLabels: Record<string, string> = {
  error: 'Ошибка',
  warning: 'Предупреждение',
  note: 'Замечание',
  info: 'Информация',
  critical: 'Критический',
  high: 'Высокий',
  medium: 'Средний',
  low: 'Низкий',
}

const producerNames: Record<string, string> = {
  ruff: 'Ruff',
  eslint: 'ESLint',
  'craftpulse-docs': 'Проверка ссылок CraftPulse',
  spectral: 'Spectral',
  semgrep: 'Semgrep',
  opengrep: 'Opengrep',
  sonar: 'SonarQube',
  sonarqube: 'SonarQube',
  trivy: 'Trivy',
}

export function findingProducerTitle(producer: string): string {
  return (
    (Object.hasOwn(producerNames, producer)
      ? producerNames[producer]
      : undefined) ?? producer
  )
}

export function findingRuleTitle(kind: string, ruleId: string): string {
  const key = `${kind}:${ruleId}`
  return (
    (Object.hasOwn(ruleTitles, key) ? ruleTitles[key] : undefined) ?? ruleId
  )
}

export function findingSeverity(severity: Severity) {
  const nativeCode = severity.native?.trim()
  const nativeKey = nativeCode?.toLowerCase()
  const native =
    nativeKey && Object.hasOwn(nativeLevelLabels, nativeKey)
      ? nativeLevelLabels[nativeKey]
      : nativeKey === 'unknown' || nativeKey === ''
        ? undefined
        : nativeCode
  const mapped =
    severity.mapped && severity.mapped !== 'unknown'
      ? contractLabel(technicalLabels.severity, severity.mapped)
      : undefined
  return { mapped, native }
}
