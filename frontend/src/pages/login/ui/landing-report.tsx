import { ChartColumn } from '@gravity-ui/icons'
import { Icon } from '@gravity-ui/uikit'

// I02, ноябрь 2026, gitlab-1: demo-dataset/expected-activity-ci.json.
const successful = 8
const total = 14
const percent = new Intl.NumberFormat('ru-RU', {
  style: 'percent',
  maximumFractionDigits: 1,
}).format(successful / total)

export function LandingReport() {
  return (
    <figure className="cp-landing__card cp-landing__report">
      <figcaption className="cp-landing__report-caption">
        <Icon data={ChartColumn} size={24} aria-hidden="true" />
        <span>Демоданные · GitLab CI · ноябрь 2026</span>
      </figcaption>
      <h2>Проверки CI, успешные с первой попытки</h2>
      <strong>{percent}</strong>
      <meter min={0} max={total} value={successful} aria-hidden="true" />
      <p>
        {successful} из {total} проверок с известным исходом первой попытки
      </p>
    </figure>
  )
}
