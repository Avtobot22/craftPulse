import { useId, useState } from 'react'
import { ChartLine, CodePullRequest, Terminal } from '@gravity-ui/icons'

const reports = [
  {
    label: 'Ревью кода',
    icon: CodePullRequest,
    title: 'Время до первого ревью',
    unit: 'ч',
    series: [8.6, 8.3, 9.2, 7.4, 8.1, 7.8, 6.4],
    max: 12,
    levels: ['12 ч', '8 ч', '4 ч', '0'],
    context: 'Медиана по запросам на слияние',
  },
  {
    label: 'Сборки CI',
    icon: Terminal,
    title: 'Доля успешных сборок',
    unit: '%',
    series: [72, 81, 77, 88, 85, 91, 94],
    max: 100,
    levels: ['100%', '67%', '33%', '0'],
    context: 'Успешные запуски среди завершённых',
  },
] as const
const dates = ['10', '11', '12', '13', '14', '15', '16']

export function LandingReport() {
  const [selected, setSelected] = useState(0)
  const report = reports[selected] ?? reports[0]
  const fillId = useId()
  const points = report.series.map((value, i) => [
    8 + (i * 484) / (report.series.length - 1),
    124 - (value / report.max) * 114,
  ])
  const line = points.map((point) => point.join(',')).join(' ')
  const value = report.series.at(-1)?.toLocaleString('ru-RU')
  return (
    <div className="cp-landing__report-frame">
      <div className="cp-landing__report">
        <div className="cp-landing__report-top">
          <span>
            <ChartLine width={17} height={17} /> Аналитика проекта
          </span>
          <span className="cp-landing__demo">Демоданные</span>
        </div>
        <div
          className="cp-landing__report-tabs"
          role="group"
          aria-label="Выбрать пример отчёта"
        >
          {reports.map(({ label, icon: Icon }, i) => (
            <button
              type="button"
              aria-pressed={i === selected}
              key={label}
              onClick={() => {
                setSelected(i)
              }}
            >
              <Icon width={15} height={15} />
              {label}
            </button>
          ))}
        </div>
        <div aria-live="polite" className="cp-landing__stat">
          <span>{report.title}</span>
          <strong>
            {value}
            <small>{report.unit}</small>
          </strong>
        </div>
        <div
          className="cp-landing__plot"
          role="img"
          aria-label={
            report.title +
            ' с 10 по 16 ноября: ' +
            report.series
              .map((n) => n.toLocaleString('ru-RU') + ' ' + report.unit)
              .join(', ')
          }
        >
          <div className="cp-landing__axis" aria-hidden="true">
            {report.levels.map((level) => (
              <span key={level}>{level}</span>
            ))}
          </div>
          <svg
            aria-hidden="true"
            viewBox="0 0 500 132"
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="#fa9e95" stopOpacity=".4" />
                <stop offset="100%" stopColor="#fa8d85" stopOpacity=".015" />
              </linearGradient>
            </defs>
            {[10, 48, 86, 124].map((y) => (
              <line
                key={y}
                x1="0"
                x2="500"
                y1={y}
                y2={y}
                stroke="#75616a"
                strokeDasharray="3 5"
                strokeWidth=".8"
              />
            ))}
            <polygon
              points={'8,124 ' + line + ' 492,124'}
              fill={'url(#' + fillId + ')'}
            />
            <polyline
              fill="none"
              stroke="#ff9b94"
              strokeWidth="3"
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
              points={line}
            />
            {points.map(([x, y], i) => (
              <circle
                key={x}
                cx={x}
                cy={y}
                r={i === points.length - 1 ? 4.5 : 2.8}
                fill="#ffe2d9"
                stroke="#493137"
                strokeWidth="1.5"
              />
            ))}
          </svg>
          <div className="cp-landing__dates" aria-hidden="true">
            {dates.map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
        </div>
        <div className="cp-landing__report-foot">
          <span>{report.context}</span>
          <span>10–16 ноя</span>
        </div>
      </div>
    </div>
  )
}
