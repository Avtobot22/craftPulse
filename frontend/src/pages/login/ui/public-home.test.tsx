import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { PublicHome } from './public-home'

it('separates organization creation, member entry and account recovery', () => {
  render(<PublicHome />)
  const hero = screen.getByRole('region', { name: /От задачи/ })
  expect(
    within(hero).getByRole('link', { name: 'Создать организацию' }),
  ).toHaveAttribute('href', '/register?create=1')
  expect(
    within(hero).getByRole('link', { name: 'Войти в организацию' }),
  ).toHaveAttribute('href', '/login?choose=1')
  expect(
    screen.queryByRole('button', { name: /Войти через GitHub/ }),
  ).not.toBeInTheDocument()
  fireEvent.click(screen.getByText('Как восстановить доступ?'))
  expect(
    screen.getByRole('link', { name: 'Восстановить пароль' }),
  ).toHaveAttribute('href', '/recover')
})
it('shows the CI metric from the public demo sample', () => {
  render(<PublicHome />)
  const sample = screen.getByRole('figure')
  expect(within(sample).getByText(/Демоданные/)).toBeVisible()
  expect(
    within(sample).getByRole('heading', {
      name: 'Проверки CI, успешные с первой попытки',
    }),
  ).toBeVisible()
  expect(within(sample).getByText(/8 из 14 проверок/)).toBeVisible()
})
