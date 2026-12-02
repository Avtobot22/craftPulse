import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { noReports, v28 } from '../../../../test/pipeline-fixtures'
import { PipelineMeasures } from './pipeline-measures'

it('показывает измеренное покрытие строк и ветвей при отсутствии JUnit', () => {
  render(<PipelineMeasures pipeline={{ ...v28, tests: noReports.tests }} />)
  expect(
    screen.getByText('Строк покрыто').nextElementSibling,
  ).toHaveTextContent('2 / 4')
  expect(
    screen.getByText('Ветвей покрыто').nextElementSibling,
  ).toHaveTextContent('1 / 4')
  expect(
    screen.getByText(/нет доступного результата тестов JUnit/u),
  ).toBeVisible()
  expect(screen.queryByText('Тестов прошло')).toBeNull()
})
