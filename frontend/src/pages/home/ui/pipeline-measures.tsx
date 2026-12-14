import { FactList, FactBar, EmptyState } from '@/shared/ui'
import type { components, OpenCodes } from '@/shared/api'

type Pipeline = OpenCodes<components['schemas']['Pipeline']>
const testLabels = {
  passed: 'Тестов прошло',
  failed: 'Упало',
  error: 'С ошибкой',
  skipped: 'Пропущено',
} as const
const coverageLabels = {
  line: 'Строк покрыто',
  branch: 'Ветвей покрыто',
} as const

export function PipelineMeasures({ pipeline }: { pipeline: Pipeline }) {
  const tests = (
    Object.keys(testLabels) as (keyof typeof testLabels)[]
  ).flatMap((outcome) => {
    const n = pipeline.tests[outcome]
    return n === null ||
      (n === 0 && (outcome === 'error' || outcome === 'skipped'))
      ? []
      : [{ label: testLabels[outcome], value: String(n), fraction: undefined }]
  })
  const coverage = (
    Object.keys(coverageLabels) as (keyof typeof coverageLabels)[]
  ).flatMap((kind) => {
    const measure = pipeline.coverage?.[kind]
    if (measure?.numerator == null || measure.denominator == null) return []
    return [
      {
        label: coverageLabels[kind],
        fraction:
          measure.state === 'ASSESSED' && measure.denominator > 0
            ? measure.numerator / measure.denominator
            : undefined,
        value: String(measure.numerator) + ' / ' + String(measure.denominator),
      },
    ]
  })
  const values = [...tests, ...coverage]
  return (
    <>
      {values.length > 0 && (
        <FactList classicClassName="cp-ops__facts">
          {values.map(({ label, value, fraction }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                {value}
                <FactBar value={fraction} label={label} />
              </dd>
            </div>
          ))}
        </FactList>
      )}
      {tests.length === 0 && (
        <EmptyState title="В этом запуске нет доступного результата тестов JUnit." />
      )}
    </>
  )
}
