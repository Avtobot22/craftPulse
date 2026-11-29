import { expect, test } from '@playwright/test'
import {
  adminScenario,
  adminSettings,
  operatorCommand,
} from './admin-environment.mjs'
import { steps } from './ev11-admin-steps.mjs'
import {
  activate,
  checkDialog,
  choose,
  noPageOverflow,
  tabTo,
} from './keyboard.mjs'

const connectionName = 'Jira Cloud - EV-11'
const settings = adminSettings()
const h1 = (page, title) =>
  page.getByRole('heading', { level: 1, name: title, exact: true })
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const link = (scope, name) => scope.getByRole('link', { name, exact: true })
const select = (scope, name) =>
  scope.getByRole('combobox', { name, exact: true })
const field = (scope, name) => scope.getByLabel(name, { exact: true })

async function enter(page, control, value) {
  await tabTo(page, control)
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText(value)
}

async function openSection(page, title) {
  const navigation = page.getByRole('navigation', {
    name: 'Основная навигация',
  })
  await activate(page, link(navigation, title))
  await expect(h1(page, title)).toBeFocused()
  await noPageOverflow(page)
}

async function inspectDialog(
  page,
  opener,
  title,
  { safe = false, cancel = 'Отмена', confirm = 'Подтвердить' } = {},
) {
  const dialog = page.getByRole('dialog', { name: title, exact: true })
  const back = button(dialog, cancel)
  const next = button(dialog, confirm)
  await activate(page, opener)
  await checkDialog(
    page,
    dialog,
    opener,
    back,
    next,
    safe ? back : dialog.getByRole('heading', { name: title, exact: true }),
  )
  return next
}

async function confirmDialog(page, opener, title, options) {
  const next = await inspectDialog(page, opener, title, options)
  await page.keyboard.press('Enter')
  await activate(page, next, 'Space')
}

async function checkSummary(
  page,
  submit,
  title,
  label,
  control,
  error = label,
) {
  await activate(page, submit)
  const summary = page.getByRole('alert').filter({ hasText: title })
  await expect(summary).toBeFocused()
  await noPageOverflow(page)
  await activate(page, summary.getByRole('link', { name: label }))
  await expect(control).toBeFocused()
  await expect(control).toHaveAttribute('aria-invalid', 'true')
  await expect(control).toHaveAccessibleDescription(error)
}

async function paginate(page, label, heading) {
  const nav = page.getByRole('navigation', { name: label, exact: true })
  await expect(button(nav, 'Следующая страница')).toBeEnabled()
  await activate(page, button(nav, 'Следующая страница'), 'Space')
  await expect(heading).toBeFocused()
  await expect(nav.getByRole('status')).toContainText('Страница 2')
  await activate(page, button(nav, 'Предыдущая страница'))
  await expect(heading).toBeFocused()
  await expect(nav.getByRole('status')).toContainText('Страница 1')
}

async function chooseJira(page, adapter) {
  await activate(page, adapter)
  const option = page.getByRole('option', { name: 'Jira Cloud', exact: true })
  await expect(option).toBeVisible()
  const id = await option.getAttribute('id')
  expect(id).toBeTruthy()
  const count = await page.getByRole('listbox').getByRole('option').count()
  await page.keyboard.press('Home')
  for (let index = 0; index < count; index++) {
    if ((await adapter.getAttribute('aria-activedescendant')) === id) break
    await page.keyboard.press('ArrowDown')
  }
  await expect(adapter).toHaveAttribute('aria-activedescendant', id)
  await page.keyboard.press('Enter')
  await expect(adapter).toContainText('Jira Cloud')
  await expect(adapter).toBeFocused()
}

async function connections(page, run) {
  const list = h1(page, 'Подключения')
  await test.step(steps.list, async () => {
    await page.goto('/settings/connections')
    const status = select(page, 'Статус подключения')
    await choose(page, status, 'draft')
    await expect(page).toHaveURL(/[?&]status=draft/u)
    await expect(status).toBeFocused()
    await choose(page, status, '')
    await paginate(page, 'Страницы подключений', list)
    const table = page.getByRole('table', { name: 'Подключения', exact: true })
    await activate(
      page,
      table.getByRole('link', { name: run.keyboard.connection, exact: true }),
    )
    await expect(
      page.getByRole('heading', {
        level: 2,
        name: run.keyboard.connection,
        exact: true,
      }),
    ).toBeVisible()
    await expect(h1(page, 'Состояние сбора')).toBeFocused()
    await activate(page, link(page.getByRole('main'), 'Подключения'))
    await expect(list).toBeFocused()
    await noPageOverflow(page)
    await activate(page, button(page, 'Добавить подключение'))
    await expect(h1(page, 'Новое подключение')).toBeFocused()
  })

  await test.step(steps.editor, async () => {
    const adapter = select(page, 'Адаптер')
    const address = field(page, 'Базовый адрес источника')
    const name = field(page, 'Имя подключения')
    const save = button(page, 'Сохранить черновик')
    await checkSummary(
      page,
      save,
      'Не удалось сохранить подключение',
      /Укажите адрес HTTPS/u,
      address,
    )
    await tabTo(page, name, 'Shift+Tab')
    await chooseJira(page, adapter)
    await page.keyboard.press('Tab')
    await expect(link(page, 'Универсальный импорт')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(name).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(address).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(name).toBeFocused()
    await enter(page, name, connectionName)
    await inspectDialog(
      page,
      button(page, 'Отмена'),
      'Изменения не сохранены',
      {
        safe: true,
        cancel: 'Продолжить редактирование',
        confirm: 'Отбросить изменения',
      },
    )
    await expect(name).toHaveValue(connectionName)
    await enter(page, address, run.jiraUrl)
    await enter(page, field(page, 'Email Atlassian'), run.email)
    await enter(page, field(page, 'API token Atlassian'), run.token)
    const add = button(page, 'Добавить область')
    await activate(page, add, 'Space')
    await expect(
      select(
        page.getByRole('group', { name: 'Область 2', exact: true }),
        'Вид области',
      ),
    ).toBeFocused()
    await activate(page, button(page, 'Удалить область 2'), 'Space')
    await expect(add).toBeFocused()
    for (const [index, project] of run.projects.entries()) {
      if (index) await activate(page, add, 'Space')
      const scope = page.getByRole('group', {
        name: 'Область ' + (index + 1),
        exact: true,
      })
      await enter(
        page,
        field(scope, 'Идентификатор области в источнике'),
        project,
      )
      const date = field(scope, 'Начало истории (UTC)')
      const all = scope.getByRole('checkbox', { name: 'Вся доступная история' })
      await activate(page, all, 'Space')
      await page.keyboard.press('Shift+Tab')
      await expect(date).toBeFocused()
      // Browser-owned segmented date editor is exercised manually. Seed the
      // dataset's exact UTC value only after checking keyboard reachability.
      await date.fill(run.source.backfill.from.slice(0, 19))
    }
    await noPageOverflow(page)
    await activate(page, save)
    await expect(h1(page, 'Настройки подключения')).toBeFocused()
  })

  await test.step(steps.activation, async () => {
    const panel = page.getByRole('group', { name: 'Проверка подключения' })
    await activate(page, button(panel, 'Проверить подключение'), 'Space')
    await expect(
      panel.getByRole('group', { name: 'Ход и результат проверки' }),
    ).toBeFocused()
    await expect(
      panel.getByRole('status').filter({ hasText: 'Проверка завершена' }),
    ).toBeVisible({ timeout: 90_000 })
    await noPageOverflow(page)
    await confirmDialog(
      page,
      button(panel, 'Подтвердить и начать сбор'),
      'Подтвердите подключение',
      { safe: true },
    )
    await expect(h1(page, 'Состояние сбора')).toBeFocused()
    await expect(
      page.getByRole('status').filter({
        hasText: 'Подключение подтверждено.',
      }),
    ).toBeVisible()
    await noPageOverflow(page)
  })

  await test.step(steps.sync, async () => {
    const tasks = page.getByRole('article', { name: 'Задачи', exact: true })
    const read = (label) =>
      tasks
        .getByText(label, { selector: 'dt', exact: true })
        .locator('xpath=following-sibling::dd[1]')
    const resume = button(tasks, 'Продолжить сбор')
    const reconcile = button(tasks, 'Сверить с источником')
    const initialOutcome = page
      .getByText('Исход', { selector: 'dt', exact: true })
      .locator('xpath=following-sibling::dd[1]')
    await expect(initialOutcome).toHaveText(
      /^(Сверка завершена|Пробел в истории: сверка выявила расхождения)$/u,
      { timeout: 12 * 60_000 },
    )
    for (const action of [reconcile, resume]) {
      await expect(action).toBeEnabled({ timeout: 12 * 60_000 })
      // Observe the next actual request, even if a previous attempt has the same outcome.
      await tabTo(page, action)
      const [written] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.request().method() === 'POST' &&
            /\/sync-runs$/u.test(new URL(response.url()).pathname),
        ),
        page.keyboard.press('Space'),
      ])
      const notice = page.getByRole('status').filter({
        hasText: /Запрашиваем запуск|Попытка|Запрошенная попытка/u,
      })
      await expect(notice).toBeFocused()
      expect(written.ok()).toBe(true)
      await expect(action).toBeEnabled({ timeout: 12 * 60_000 })
      await expect(notice).toHaveText('Запрошенная попытка завершилась')
    }
    await confirmDialog(
      page,
      button(page, 'Остановить загрузку'),
      'Подтверждение остановки загрузки',
      { safe: true },
    )
    await expect(button(page, 'Возобновить сбор')).toBeFocused()
    await expect(
      page.getByRole('status').filter({ hasText: 'Загрузка остановлена.' }),
    ).toBeVisible()
    await noPageOverflow(page)
    await confirmDialog(
      page,
      button(page, 'Возобновить сбор'),
      'Подтверждение возобновления сбора',
    )
    await expect(button(page, 'Остановить загрузку')).toBeFocused()

    const success = read('Последний успешный сбор').locator('time')
    await expect(success).toBeVisible({ timeout: 12 * 60_000 })
    const lastSuccess = await success.getAttribute('datetime')
    try {
      operatorCommand(
        run.access,
        ['revoke'],
        60_000,
        'Could not revoke Jira test access',
      )
      await expect(resume).toBeEnabled()
      await activate(page, resume)
      await expect(read('Ошибка')).toContainText(
        /Источник отклонил учётные данные|Недостаточно прав для чтения/u,
        { timeout: 90_000 },
      )
      await expect(success).toHaveAttribute('datetime', lastSuccess)
      await noPageOverflow(page)
      await activate(
        page,
        link(page.getByRole('main'), 'Заменить учётные данные').first(),
      )
      await expect(h1(page, 'Настройки подключения')).toBeFocused()
      await activate(page, button(page, 'Заменить учётные данные'))
      await expect(field(page, 'Email Atlassian')).toBeFocused()
      await noPageOverflow(page)
    } finally {
      operatorCommand(
        run.access,
        ['restore'],
        60_000,
        'Could not restore Jira test access',
      )
    }
  })
}

async function prepareImport(page, run, key, payload, version = '1') {
  const form = page.getByRole('form', { name: 'Импорт', exact: true })
  const project = select(form, 'Проект')
  const value = await project
    .getByRole('option', { name: run.import_project, exact: true })
    .getAttribute('value')
  await choose(page, project, value)
  const schema = select(form, 'Вид данных')
  await page.keyboard.press('Tab')
  await expect(schema).toBeFocused()
  await choose(page, schema, 'tasks')
  await enter(page, field(form, 'Версия схемы'), version)
  await choose(page, select(form, 'Провайдер источника'), 'universal')
  await enter(page, field(form, 'Ключ экземпляра источника'), key)
  const file = field(form, 'Файл')
  await tabTo(page, file)
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.keyboard.press('Enter'),
  ])
  // Playwright supplies the fixture to the browser-owned picker.
  await chooser.setFiles({
    name: 'tasks.json',
    mimeType: 'application/json',
    buffer: payload,
  })
  await expect(file).toBeFocused()
  return form
}

async function sendImport(page, form, status) {
  await confirmDialog(page, button(form, 'Передать файл'), 'Передать пакет?', {
    cancel: 'Вернуться к форме',
    confirm: 'Подтвердить отправку',
  })
  await expect(h1(page, 'Квитанция приёма')).toBeFocused()
  await expect(
    page.getByRole('status').getByText(status, { exact: true }),
  ).toBeVisible({ timeout: 90_000 })
  await noPageOverflow(page)
}

async function receipts(page, run) {
  const key = run.imports.instance + '-ev11-control'
  await test.step(steps.import, async () => {
    await openSection(page, 'Импорт')
    const form = page.getByRole('form', { name: 'Импорт', exact: true })
    await checkSummary(
      page,
      button(form, 'Передать файл'),
      'Не удалось передать файл',
      /^Файл ·/u,
      field(form, 'Файл'),
      /Выберите файл$/u,
    )
    await prepareImport(page, run, run.imports.instance, run.imports.original)

    const snapshot = form.getByRole('checkbox', {
      name: /^Файл содержит только текущее состояние/u,
    })
    await activate(page, snapshot, 'Space')
    await expect(snapshot).toBeChecked()
    await inspectDialog(
      page,
      button(form, 'Отмена'),
      'Изменения не сохранены',
      {
        safe: true,
        cancel: 'Продолжить редактирование',
        confirm: 'Отбросить изменения',
      },
    )
    await expect(snapshot).toBeChecked()
    await noPageOverflow(page)
    await sendImport(page, form, 'Принят')
  })

  await test.step(steps.receipts, async () => {
    const records = page.getByRole('heading', {
      name: 'Записи пакета',
      exact: true,
    })
    await paginate(page, 'Страницы записей', records)
    await openSection(page, 'Импорт')
    const form = await prepareImport(page, run, key, run.imports.invalid)
    await sendImport(page, form, 'Принят частично')
    const outcome = select(page, 'Исход записи')
    await choose(page, outcome, 'rejected')
    await expect(outcome).toBeFocused()
    const table = page.getByRole('table', { name: 'Исходы записей' })
    await expect(
      table.getByRole('cell', { name: 'Отклонена', exact: true }),
    ).toBeVisible()
    await noPageOverflow(page)
    await activate(page, link(page, 'Исправить и повторить'))
    await expect(h1(page, 'Импорт')).toBeFocused()
    const correction = await prepareImport(
      page,
      run,
      key,
      run.imports.corrected,
    )
    await sendImport(page, correction, 'Принят')

    await openSection(page, 'Импорт')
    const unsupported = await prepareImport(
      page,
      run,
      key,
      run.imports.corrected,
      '9',
    )
    await sendImport(page, unsupported, 'Отклонён')

    await openSection(page, 'Журнал приёма')
    const channel = select(page, 'Канал')
    const status = select(page, 'Статус пакета')
    await choose(page, channel, 'import')
    await page.keyboard.press('Tab')
    await expect(status).toBeFocused()
    await choose(page, status, 'partial')
    await expect(
      page
        .getByRole('table', { name: 'Пакеты в журнале приёма' })
        .getByText('Принят частично', { exact: true })
        .first(),
    ).toBeVisible()

    const connection = select(page, 'Подключение')
    const project = select(page, 'Проект')
    await page.keyboard.press('Tab')
    await expect(connection).toBeFocused()
    const connectionId = await connection
      .getByRole('option', { name: run.keyboard.connection, exact: true })
      .getAttribute('value')
    await choose(page, connection, connectionId)
    await expect(page).toHaveURL(/[?&]connection_id=/u)
    await choose(page, connection, '')
    await page.keyboard.press('Tab')
    await expect(project).toBeFocused()
    const projectId = await project
      .getByRole('option', { name: run.import_project, exact: true })
      .getAttribute('value')
    await choose(page, project, projectId)
    await expect(page).toHaveURL(/[?&]project_id=/u)
    await noPageOverflow(page)
  })

  await test.step(steps.conflict, async () => {
    await openSection(page, 'Импорт')
    const form = await prepareImport(page, run, key, run.imports.conflict)
    await sendImport(page, form, 'Принят')
    const receiptPath = new URL(page.url()).pathname
    await activate(page, link(page, 'Конфликты приёма организации'))
    await expect(h1(page, 'Конфликты приёма')).toBeFocused()
    const row = page
      .getByRole('row')
      .filter({ has: page.locator(`a[href="${receiptPath}"]`) })
    await activate(page, button(row, /^Решить конфликт /u))
    const decision = select(row, 'Решение конфликта')
    await expect(decision).toBeFocused()
    await choose(page, decision, 'kept_existing')
    await confirmDialog(
      page,
      button(row, 'Применить решение конфликта'),
      'Подтверждение решения конфликта',
    )
    await expect(row.getByRole('status')).toBeFocused()
    await expect(row.getByText('Решён', { exact: true })).toBeVisible()
    await choose(page, select(page, 'Статус конфликта'), 'resolved')
    await expect(row.getByText('Решён', { exact: true })).toBeVisible()
    await noPageOverflow(page)
  })
}

function accountRow(page, account) {
  return page
    .getByRole('table', { name: 'Учётные записи', exact: true })
    .getByRole('row')
    .filter({ has: page.getByText(account.native_id, { exact: true }) })
    .filter({ has: page.getByText(account.instance_id, { exact: true }) })
}

async function accounts(page, run) {
  await test.step(steps.accounts, async () => {
    await openSection(page, 'Учётные записи')
    const pagination = page.getByRole('navigation', {
      name: 'Страницы учётных записей',
    })
    await tabTo(page, select(pagination, 'Строк на странице'))
    await page.keyboard.press('End')
    await expect(page).toHaveURL(/[?&]limit=100/u)
    await expect(h1(page, 'Учётные записи')).toBeFocused()
    await noPageOverflow(page)
    const assignment = select(page, 'Статус привязки')
    const instance = select(page, 'Экземпляр источника')
    const candidate = accountRow(page, run.accounts.candidate)
    const bot = accountRow(page, run.accounts.bot)
    const manual = accountRow(page, run.accounts.same_name[0])
    await choose(page, assignment, 'unassigned')
    await page.keyboard.press('Tab')
    await expect(instance).toBeFocused()
    await choose(page, instance, run.accounts.candidate.instance_id)
    const mark = candidate.getByRole('checkbox', { name: /совпал логин/u })
    await activate(page, mark, 'Space')
    await expect(mark).toBeChecked()
    await choose(page, instance, '')

    await activate(page, button(manual, /^Изменить привязку:/u))
    const search = manual.getByRole('searchbox', { name: 'Поиск человека' })
    await page.keyboard.press('Tab')
    await expect(search).toBeFocused()
    await enter(page, search, run.keyboard.person)
    const person = select(manual, 'Человек')
    const value = await person
      .getByRole('option', { name: run.keyboard.person, exact: true })
      .getAttribute('value')
    await choose(page, person, value)
    await activate(page, button(manual, 'Выбрать человека'), 'Space')
    await activate(page, button(bot, /^Изменить привязку:/u))
    await activate(page, button(bot, 'Пометить ботом'), 'Space')
    await expect(
      page.getByRole('status').filter({ hasText: 'Выбрано решений: 3' }),
    ).toBeVisible()

    await confirmDialog(
      page,
      button(page, 'Просмотреть выбранные'),
      'Подтвердите решения по учётным записям',
    )
    const results = page.getByRole('region', {
      name: 'Результат подтверждения',
    })
    await expect(results.getByRole('heading')).toBeFocused()
    const outcomes = results.getByRole('listitem')
    await expect(outcomes).toHaveCount(3)
    await expect(outcomes).toHaveText([
      /Сохранено/u,
      /Сохранено/u,
      /Сохранено/u,
    ])
    await noPageOverflow(page)
    await choose(page, assignment, '')
    await expect(bot.getByText('Бот', { exact: true })).toBeVisible()
  })
}

test('Клавиатурный путь администратора по набору показа', async ({
  browser,
  browserName,
  request,
}, info) => {
  const run = adminScenario()
  async function verifyRelease() {
    const response = await request.get('/version', { maxRedirects: 0 })
    expect(
      response.ok() && (await response.json()).commit_sha === settings.sha,
    ).toBe(true)
  }
  await test.step(steps.release, async () => {
    await verifyRelease()
    expect(browser.version()).toBe(settings.versions[browserName])
    await info.attach('verified-browser', {
      body: browser.version(),
      contentType: 'text/plain',
    })
    operatorCommand(run.reset, [], 5 * 60_000, 'Dataset reset failed')
    if (!run.keyboard?.connection || !run.keyboard?.person)
      throw new Error(
        'Set keyboard.connection and keyboard.person in ADMIN_E2E_SCENARIO',
      )
  })
  const context = await browser.newContext({
    baseURL: settings.site,
    viewport: info.project.use.viewport,
    deviceScaleFactor: 1,
    timezoneId: 'UTC',
    storageState: run.storageState,
  })
  context.setDefaultTimeout(15_000)
  context.setDefaultNavigationTimeout(20_000)
  try {
    const page = await context.newPage()
    expect(page.viewportSize()).toEqual(info.project.use.viewport)
    expect(await page.evaluate(() => globalThis.devicePixelRatio)).toBe(1)
    await connections(page, run)
    await receipts(page, run)
    await accounts(page, run)
    await test.step(steps.disconnect, async () => {
      await openSection(page, 'Подключения')
      const table = page.getByRole('table', {
        name: 'Подключения',
        exact: true,
      })
      await activate(page, link(table, connectionName))
      await expect(
        page.getByRole('heading', {
          level: 2,
          name: connectionName,
          exact: true,
        }),
      ).toBeVisible()
      await expect(h1(page, 'Состояние сбора')).toBeFocused()
      await noPageOverflow(page)
      await confirmDialog(
        page,
        button(page, 'Отключить источник'),
        'Подтверждение отключения источника',
        { safe: true },
      )
      await expect(h1(page, 'Подключения')).toBeFocused()
      await expect(
        page.getByRole('status').filter({
          hasText: 'Источник отключён.',
        }),
      ).toBeVisible()
      await noPageOverflow(page)
    })
    await verifyRelease()
  } finally {
    await context.close()
  }
})
