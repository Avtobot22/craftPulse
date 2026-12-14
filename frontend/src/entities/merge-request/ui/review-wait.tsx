import { Text } from '@gravity-ui/uikit'
import type { ReviewWait } from '@/shared/api'
import { contractLabel, contractLabels } from '@/shared/config'
import './review-wait.css'

const week = 7 * 86400

export function reviewDuration(seconds: number, precision = 4) {
  const values = [
    [Math.floor(seconds / 86400), 'д'],
    [Math.floor((seconds % 86400) / 3600), 'ч'],
    [Math.floor((seconds % 3600) / 60), 'мин'],
    [Math.floor(seconds % 60), 'с'],
  ] as const
  return (
    values
      .filter(([value]) => value > 0)
      .map(([value, unit]) => String(value) + ' ' + unit)
      .slice(0, precision)
      .join(' ') || '0 с'
  )
}

function duration(seconds: number): string {
  if (seconds > 0 && seconds < 3600) return '< 1 ч'
  const hours = Math.floor(seconds / 3600)
  const days = Math.floor(hours / 24)
  return days > 0
    ? `${String(days)} д ${String(hours % 24)} ч`
    : `${String(hours)} ч`
}

export function ReviewWaitDetails({
  wait,
  showKind = true,
  showBar = false,
}: {
  wait: ReviewWait
  showKind?: boolean
  showBar?: boolean
}) {
  if (!wait) return <Text>Данные об ожидании ревью недоступны</Text>
  return (
    <Text as="div">
      {showKind && (
        <>
          {contractLabel(contractLabels.reviewWait, wait.kind)}
          {', '}
        </>
      )}
      {wait.wait_seconds >= 0
        ? showBar
          ? reviewDuration(wait.wait_seconds)
          : duration(wait.wait_seconds)
        : 'Длительность неизвестна'}
      {wait.fallback_open && ' (от открытия)'}
      {showBar && wait.wait_seconds >= 0 && (
        <meter
          className="cp-review-wait"
          min={0}
          max={week}
          value={Math.min(wait.wait_seconds, week)}
          aria-label="Ожидание по шкале от 0 до 7 дней"
        />
      )}
    </Text>
  )
}
