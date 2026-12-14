import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { VisualMode } from '../lib/visual-mode'
import { FactBar, FactList, FactTable } from './snapshot-facts'

it('сохраняет старый список без графики и показывает настоящее нулевое значение в новом', () => {
  const view = (visual: boolean) => (
    <VisualMode value={visual}>
      <FactList classicClassName="old">
        <div>
          <dt>Пропущено</dt>
          <dd>
            0<FactBar value={0} maximum={15} label="0 из 15" />
          </dd>
        </div>
      </FactList>
    </VisualMode>
  )
  const { rerender } = render(view(false))
  expect(screen.getByText('Пропущено').closest('dl')).toHaveClass('old')
  expect(screen.queryByRole('img')).toBeNull()
  rerender(view(true))
  expect(screen.getByRole('img').firstElementChild).toHaveStyle({ width: '0%' })
})

it('не рисует недостоверное отношение и отдельно отмечает превышение порога', () => {
  render(
    <VisualMode value={true}>
      <FactBar value={null} label="Нет значения" />
      <FactBar value={1} maximum={undefined} label="Нет знаменателя" />
      <FactBar value={0} maximum={0} label="Нет выборки" />
      <FactBar value={1.5} label="Невозможная доля" />
      <FactBar
        value={20}
        maximum={10}
        kind="threshold"
        label="Порог превышен"
      />
    </VisualMode>,
  )
  const bar = screen.getByRole('img')
  expect(bar).toHaveAttribute('data-exceeds', 'true')
  expect(bar.lastElementChild).toHaveStyle({ left: '50%' })
})

it('показывает подписи столбцов, ноль и явно помечает пустые ячейки', () => {
  render(
    <FactTable
      label="Сопоставление"
      dimension="Язык"
      columns={['Строк', 'Функций']}
      rows={[{ key: 'go', label: 'Go', cells: [0] }]}
    />,
  )
  expect(screen.getByRole('rowheader')).toHaveTextContent('Go')
  expect(screen.getByText('0')).toBeVisible()
  expect(screen.getByText('Нет данных').closest('td')).toHaveAttribute(
    'data-label',
    'Функций',
  )
})
