import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { createMemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { afterEach, expect, it, vi } from 'vitest'
import { deferred } from '../../../test/deferred'
import { currentUser, jsonResponse } from '../../../test/fixtures'
import { AppProviders } from '../initialization/app-providers'
import { createAppRuntime } from '../initialization/runtime'
import { createAppRoutes } from './routes'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  vi.unstubAllGlobals()
  sessionStorage.clear()
})
type Handler = (
  path: string,
  method: string,
  body: unknown,
) => Response | Promise<Response>
function setup(
  path: string,
  handle: Handler,
  options: { email: boolean; github: boolean; local_registration?: boolean } = {
    email: true,
    github: true,
  },
) {
  const requests: { path: string; method: string; body: unknown }[] = []
  const fetcher = vi.fn<typeof fetch>((input, init) => {
    const raw =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    const path = new URL(raw, 'https://craftpulse.test').pathname
    const method = init?.method ?? 'GET'
    const body: unknown =
      typeof init?.body === 'string' ? JSON.parse(init.body) : null
    requests.push({ path, method, body })
    if (path === '/api/v1/session/account/options')
      return Promise.resolve(jsonResponse(options))
    if (path === '/api/v1/me') return Promise.resolve(jsonResponse(currentUser))
    return Promise.resolve(
      handle(path.replace('/api/v1/session/', ''), method, body),
    )
  })
  vi.stubGlobal('fetch', fetcher)
  const runtime = createAppRuntime(fetcher)
  const router = createMemoryRouter(createAppRoutes(runtime), {
    initialEntries: [path],
  })
  const view = render(
    <AppProviders runtime={runtime}>
      <RouterProvider router={router} />
    </AppProviders>,
  )
  cleanups.push(() => {
    view.unmount()
    router.dispose()
    runtime.session.dispose()
    runtime.queryClient.clear()
  })
  return { requests, router }
}
const ok = () => new Response(null, { status: 204 })
const failure = (status: number) => new Response(null, { status })
const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { exact: true }), {
    target: { value },
  })
const click = (text: string) =>
  fireEvent.click(screen.getByRole('button', { name: text }))

it('принимает email и пароль без slug и показывает полученные членства только после входа', async () => {
  const { requests } = setup('/login', (path) => {
    if (path === 'email/login') return ok()
    if (path === 'account/organizations')
      return jsonResponse({
        email_verified: true,
        organizations: [
          { slug: 'lab', name: 'Лаборатория' },
          { slug: 'design', name: 'Дизайн' },
        ],
      })
    return failure(404)
  })
  expect(
    screen.queryByRole('button', { name: 'Войти через GitHub' }),
  ).not.toBeInTheDocument()
  await screen.findByLabelText('Электронная почта')
  expect(screen.queryByText('Лаборатория')).not.toBeInTheDocument()
  fill('Электронная почта', 'user@example.org')
  fill('Пароль', 'existing-password')
  click('Войти по email')
  await screen.findByRole('button', { name: /Лаборатория/ })
  expect(screen.getByRole('button', { name: /Дизайн/ })).toBeVisible()
  expect(requests.find((r) => r.path.endsWith('/email/login'))?.body).toEqual({
    email: 'user@example.org',
    password: 'existing-password',
  })
  expect(requests.some((r) => r.path.endsWith('/account/select'))).toBe(false)
})

it('блокирует повторную отправку входа, пока запрос не завершён', async () => {
  const response = deferred<Response>()
  const { requests } = setup('/login', (path) =>
    path === 'email/login' ? response.promise : failure(404),
  )
  const submit = screen.getByRole('button', { name: 'Войти по email' })
  const form = submit.closest('form')
  if (!form) throw new Error('Expected an email login form')

  fill('Электронная почта', 'user@example.org')
  fill('Пароль', 'existing-password')
  act(() => {
    fireEvent.submit(form)
    fireEvent.submit(form)
  })

  expect(
    requests.filter(({ path }) => path.endsWith('/email/login')),
  ).toHaveLength(1)
  expect(submit).toBeDisabled()
  expect(screen.getByText('Отправляем запрос…')).toHaveAttribute(
    'aria-live',
    'polite',
  )
  response.resolve(failure(401))
  await screen.findByRole('alert')
  expect(submit).toBeEnabled()
})

it('по повторной отправке использует новый challenge, проверяет код и только затем предлагает создать организацию', async () => {
  let issued = 0
  const { requests } = setup('/register', (path) => {
    if (path === 'email/code')
      return jsonResponse({ challenge: 'challenge-' + String(++issued) }, 202)
    if (path === 'email/verify') return ok()
    if (path === 'account/organizations')
      return jsonResponse({ email_verified: true, organizations: [] })
    return failure(404)
  })
  await screen.findByLabelText('Электронная почта')
  expect(screen.queryByLabelText('Пароль для входа')).not.toBeInTheDocument()
  fill('Электронная почта', 'new@example.org')
  click('Получить код на почту')
  await screen.findByLabelText('Код из письма')
  click('Отправить код ещё раз')
  await screen.findByText(/Новый код запрошен/)
  fill('Код из письма', '12345678')
  fill('Пароль для входа', 'new-account-pass')
  click('Подтвердить почту')
  fireEvent.click(
    await screen.findByRole('button', { name: 'Создать организацию' }),
  )
  await screen.findByLabelText('Название организации')
  expect(
    requests.filter((r) => r.path.endsWith('/email/code')).map((r) => r.body),
  ).toEqual(Array(2).fill({ email: 'new@example.org', purpose: 'register' }))
  expect(requests.find((r) => r.path.endsWith('/email/verify'))?.body).toEqual({
    challenge: 'challenge-2',
    code: '12345678',
    password: 'new-account-pass',
  })
  expect(
    requests.some(
      (r) => r.path.endsWith('/account/organizations') && r.method === 'POST',
    ),
  ).toBe(false)
})

it('сохраняет приглашение до входа, скрывает токен из адреса и не принимает его автоматически', async () => {
  let authorized = false
  const { requests, router } = setup(
    '/join?org=demo&user=colleague#token=fixture-invite',
    (path) => {
      if (path === 'account/organizations')
        return authorized
          ? jsonResponse({ email_verified: true, organizations: [] })
          : failure(401)
      if (path === 'email/login') {
        authorized = true
        return ok()
      }
      if (path === 'account/enrollments') return failure(409)
      return failure(404)
    },
  )
  fireEvent.click(
    await screen.findByRole('button', { name: 'Продолжить с учётной записью' }),
  )
  await screen.findByRole('heading', { name: 'Вход по приглашению' })
  expect(router.state.location.hash).toBe('')
  click('Войти')
  await screen.findByLabelText('Электронная почта')
  fill('Электронная почта', 'member@example.org')
  fill('Пароль', 'existing-password')
  click('Войти по email')
  await screen.findByLabelText('Ваше имя')
  expect(requests.some((r) => r.path.endsWith('/account/enrollments'))).toBe(
    false,
  )
  fill('Ваше имя', 'Коллега')
  click('Принять приглашение')
  await screen.findByRole('alert')
  expect(
    requests.find((r) => r.path.endsWith('/account/enrollments'))?.body,
  ).toEqual({
    slug: 'demo',
    username: 'colleague',
    token: 'fixture-invite',
    display_name: 'Коллега',
  })
})

it('позволяет войти для принятия приглашения даже при недоступной отправке почты', async () => {
  setup('/join?org=demo&user=colleague#token=fixture', () => failure(401), {
    email: false,
    github: false,
  })
  fireEvent.click(
    await screen.findByRole('button', { name: 'Продолжить с учётной записью' }),
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Войти' }))
  expect(await screen.findByLabelText('Электронная почта')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Войти через GitHub' }),
  ).not.toBeInTheDocument()
})

it('позволяет действующему участнику подтвердить адрес для текущей учетной записи', async () => {
  const { requests } = setup('/account/security', (path) => {
    if (path === 'email/code')
      return jsonResponse({ challenge: 'link-request' }, 202)
    if (path === 'email/verify') return ok()
    if (path === 'methods/' + currentUser.organization.slug)
      return jsonResponse({ local: true, github: false, sso_host: '' })
    return failure(404)
  })
  await screen.findByLabelText('Электронная почта')
  fill('Электронная почта', 'old@example.org')
  click('Получить код на почту')
  await screen.findByLabelText('Код из письма')
  expect(screen.getByText(/введите действующий пароль/)).toBeVisible()
  fill('Код из письма', '23456789')
  fill('Пароль для входа', 'linked-password')
  click('Подключить вход по почте')
  await waitFor(() => {
    expect(
      within(screen.getByRole('status')).getByText(/Почта подтверждена/),
    ).toBeVisible()
  })
  expect(requests.find((r) => r.path.endsWith('/email/code'))?.body).toEqual({
    email: 'old@example.org',
    purpose: 'link',
  })
  expect(requests.some((r) => r.path.endsWith('/account/organizations'))).toBe(
    false,
  )
})

it('при недоступной отправке кодов не предлагает создание организации по паролю или GitHub', async () => {
  const { requests } = setup('/register?create=1', () => failure(404), {
    email: false,
    github: true,
  })
  expect(
    await screen.findByText(/Регистрация временно недоступна/),
  ).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Войти через GitHub' }),
  ).not.toBeInTheDocument()
  expect(
    screen.queryByLabelText('Название организации'),
  ).not.toBeInTheDocument()
  expect(requests.some((r) => r.method === 'POST')).toBe(false)
})

it('участнику без подтверждённой почты предлагает открыть организацию и привязать адрес', async () => {
  setup('/account/choose', () =>
    jsonResponse({
      email_verified: false,
      organizations: [{ slug: 'lab', name: 'Лаборатория' }],
    }),
  )
  expect(
    await screen.findByRole('button', { name: /Лаборатория/ }),
  ).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Создать организацию' }),
  ).not.toBeInTheDocument()
  expect(screen.getByText(/добавьте почту/)).toBeVisible()
})

it('показывает ошибку непривязанного GitHub на странице нужной организации', async () => {
  setup('/login/design?github_error=unlinked', (path) =>
    path === 'methods/design'
      ? jsonResponse({ local: true, github: true, sso_host: '' })
      : failure(404),
  )
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Этот профиль GitHub ещё не привязан',
  )
  expect(
    await screen.findByRole('button', { name: 'Войти через GitHub' }),
  ).toBeVisible()
  expect(
    screen.queryByRole('link', { name: 'Создать организацию' }),
  ).not.toBeInTheDocument()
})

it.each([
  [false, '', false],
  [true, '', false],
  [false, 'gitlab.example', true],
  [true, 'gitlab.example', true],
])(
  'выводит доступные источники на странице организации github=%s sso=%s',
  async (github, host, gitlab) => {
    setup('/o/design', (path) =>
      path === 'methods/design'
        ? jsonResponse({ local: true, github, sso_host: host })
        : failure(404),
    )
    expect(await screen.findByLabelText('Электронная почта')).toBeVisible()
    fireEvent.click(screen.getByText('Войти с логином организации'))
    expect(screen.getByLabelText('Логин')).toBeVisible()
    expect(
      Boolean(screen.queryByRole('button', { name: 'Войти через GitHub' })),
    ).toBe(github)
    expect(
      Boolean(screen.queryByRole('button', { name: 'Войти через GitLab' })),
    ).toBe(gitlab)
  },
)

it('восстанавливает пароль через код и запрашивает организации только после подтверждения', async () => {
  let accepted = false
  const { requests } = setup('/recover', (path) => {
    if (path === 'email/code')
      return jsonResponse({ challenge: 'recovery' }, 202)
    if (path === 'email/verify') return accepted ? ok() : failure(401)
    if (path === 'account/organizations')
      return jsonResponse({ email_verified: true, organizations: [] })
    return failure(404)
  })
  await screen.findByLabelText('Электронная почта')
  fill('Электронная почта', 'verified@example.org')
  click('Получить код на почту')
  await screen.findByLabelText('Код из письма')
  fill('Код из письма', '12345678')
  fill('Новый пароль', 'new-password-for-reset')
  click('Сохранить новый пароль')
  expect(await screen.findByRole('alert')).toHaveTextContent('Проверьте код')
  expect(requests.some((r) => r.path.endsWith('/account/organizations'))).toBe(
    false,
  )
  accepted = true
  click('Сохранить новый пароль')
  expect(
    await screen.findByRole('button', { name: 'Создать организацию' }),
  ).toBeVisible()
  expect(requests.find((r) => r.path.endsWith('/email/code'))?.body).toEqual({
    email: 'verified@example.org',
    purpose: 'reset',
  })
})

it('остаётся на экране восстановления до получения и сохранения нового резервного кода', async () => {
  const response = deferred<Response>()
  const { router } = setup('/recover?method=code', (path) =>
    path === 'recovery' ? response.promise : failure(404),
  )

  await screen.findByLabelText('Одноразовый резервный код')
  fill('Адрес организации', 'design')
  fill('Логин', 'demo-user')
  fill('Одноразовый резервный код', 'a'.repeat(43))
  fill('Новый пароль', 'new-password-for-reset')
  click('Сменить пароль')

  fireEvent.click(screen.getByRole('link', { name: 'Назад' }))
  expect(router.state.location.search).toBe('?method=code')
  expect(screen.getByLabelText('Одноразовый резервный код')).toBeVisible()

  const code = 'b'.repeat(43)
  response.resolve(jsonResponse({ recovery_code: code }))
  await screen.findByRole('heading', { name: 'Пароль изменён' })
  const continueButton = screen.getByRole('button', {
    name: 'Перейти ко входу',
  })
  expect(continueButton).toBeDisabled()
  fireEvent.click(screen.getByRole('link', { name: 'На главную' }))
  expect(router.state.location.pathname).toBe('/recover')
  expect(screen.getByText(/Сначала сохраните резервный код/)).toBeVisible()

  click('Показать код')
  expect(screen.getByLabelText('Резервный код', { exact: true })).toHaveValue(
    code,
  )

  const confirmation = screen.getByRole('checkbox', {
    name: 'Я сохранил резервный код',
  })
  fireEvent.click(confirmation)
  expect(router.state.location.pathname).toBe('/recover')
  expect(continueButton).toBeEnabled()
  fireEvent.click(continueButton)
  await waitFor(() => {
    expect(router.state.location.pathname).toBe('/o/design')
  })
})

it('объясняет требование подтверждённой почты участнику после возврата GitHub', async () => {
  setup('/account/security?github_error=unlinked', () =>
    jsonResponse({ local: true, github: false, sso_host: '' }),
  )
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Сначала подтвердите почту этой учётной записи',
  )
})

it('передаёт slug при входе по почте и объясняет как получить приглашение при отсутствии членства', async () => {
  const { requests, router } = setup('/o/design', (path) =>
    path === 'methods/design'
      ? jsonResponse({ local: false, github: false, sso_host: '' })
      : failure(403),
  )
  await screen.findByLabelText('Электронная почта')
  fill('Электронная почта', 'member@example.org')
  fill('Пароль учётной записи по email', 'existing-password')
  click('Войти по email')
  expect(await screen.findByRole('alert')).toHaveTextContent(/приглашения/)
  expect(router.state.location.pathname).toBe('/o/design')
  expect(requests.find((r) => r.path.endsWith('/email/login'))?.body).toEqual({
    email: 'member@example.org',
    password: 'existing-password',
    slug: 'design',
  })
  expect(
    requests.some(
      (r) =>
        r.path.includes('/account/organizations') ||
        r.path.includes('/account/select'),
    ),
  ).toBe(false)
})

it('сохраняет намерение создать организацию, когда её создатель уже имеет аккаунт', async () => {
  const { requests } = setup('/register?create=1', (path) => {
    if (path === 'email/login') return ok()
    if (path === 'account/organizations')
      return jsonResponse({ email_verified: true, organizations: [] })
    return failure(404)
  })
  fireEvent.click(
    await screen.findByRole('link', { name: 'Войти и продолжить' }),
  )
  fill('Электронная почта', 'owner@example.org')
  fill('Пароль', 'existing-password')
  click('Войти по email')
  expect(await screen.findByLabelText('Название организации')).toBeVisible()
  expect(requests.some((r) => r.path.endsWith('/email/code'))).toBe(false)
})

it.each([false, true])(
  'предлагает привязку GitHub только по подключению текущей организации: %s',
  async (github) => {
    const { requests } = setup(
      '/account/security',
      (path) =>
        path === 'methods/' + currentUser.organization.slug
          ? jsonResponse({ local: true, github, sso_host: '' })
          : failure(404),
      { email: true, github: !github },
    )
    await waitFor(() => {
      expect(
        requests.some((r) =>
          r.path.endsWith('/methods/' + currentUser.organization.slug),
        ),
      ).toBe(true)
    })
    if (github) {
      fireEvent.click(
        await screen.findByRole('button', { name: 'Привязать GitHub' }),
      )
      expect(await screen.findByRole('alert')).toBeVisible()
      expect(
        requests.find((r) => r.path.endsWith('/github/start'))?.body,
      ).toEqual({ intent: 'link' })
    } else
      expect(
        screen.queryByRole('button', { name: 'Привязать GitHub' }),
      ).not.toBeInTheDocument()
  },
)

it('передаёт конкретную организацию при старте GitHub', async () => {
  const { requests } = setup('/o/design', (path) =>
    path === 'methods/design'
      ? jsonResponse({ local: false, github: true, sso_host: '' })
      : failure(503),
  )
  fireEvent.click(
    await screen.findByRole('button', { name: 'Войти через GitHub' }),
  )
  await screen.findByRole('alert')
  expect(requests.find((r) => r.path.endsWith('/github/start'))?.body).toEqual({
    intent: 'login',
    slug: 'design',
  })
})

it('создаёт организацию без письма и сохраняет отключённый блок подтверждения', async () => {
  const { requests } = setup(
    '/register?create=1',
    (path) =>
      path === 'organizations'
        ? jsonResponse({ recovery_code: 'test-recovery-code' })
        : failure(404),
    { email: true, github: false, local_registration: true },
  )
  expect(
    await screen.findByRole('group', {
      name: 'Подтверждение почты · временно выключено',
    }),
  ).toBeDisabled()
  expect(
    screen.getByRole('button', { name: 'Получить код на почту' }),
  ).toBeDisabled()
  fill('Адрес организации', 'example')
  fill('Название организации', 'Example')
  fill('Логин', 'owner')
  fill('Ваше имя', 'Owner')
  fill('Пароль', 'example password')
  click('Создать организацию')
  await screen.findByLabelText('Резервный код')
  expect(requests.some((r) => r.path.endsWith('/email/code'))).toBe(false)
})
