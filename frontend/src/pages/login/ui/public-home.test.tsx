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
it('switches between clearly identified examples without reading a tenant', () => {
  render(<PublicHome />)
  expect(screen.getByText('Демоданные')).toBeVisible()
  expect(
    screen.getByRole('img', { name: /Время до первого ревью/ }),
  ).toBeVisible()
  const ci = screen.getByRole('button', { name: 'Сборки CI' })
  fireEvent.click(ci)
  expect(ci).toHaveAttribute('aria-pressed', 'true')
  expect(
    screen.getByRole('img', { name: /Доля успешных сборок/ }),
  ).toBeVisible()
})
