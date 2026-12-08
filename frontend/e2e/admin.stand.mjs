import { expect, test } from '@playwright/test'
import {
  adminScenario,
  adminSettings,
  adminSteps,
  operatorCommand,
} from './admin-environment.mjs'

const connectionName = 'Jira Cloud - приёмка администратора'
const syncBudget = 12 * 60_000

function detail(scope, label) {
  return scope
    .getByText(label, { selector: 'dt', exact: true })
    .locator('xpath=following-sibling::dd[1]')
}

function button(scope, name) {
  return scope.getByRole('button', { name, exact: true })
}

async function selectOption(page, scope, field, option) {
  await scope.getByRole('combobox', { name: field, exact: true }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

function article(page) {
  return page.getByRole('article', { name: 'Задачи', exact: true })
}

async function fillCredentials(page, run, token) {
  await page
    .getByLabel('Email служебной учётной записи Atlassian', { exact: true })
    .fill(run.email)
  await page
    .getByLabel('API token служебной учётной записи Atlassian', { exact: true })
    .fill(token)
}

function activatedDialog(page) {
  return page.getByRole('dialog', { name: 'Подтвердите подключение' })
}

async function activate(page) {
  await button(page, 'Подтвердить и начать сбор').click()
  await expect(
    activatedDialog(page).getByText('Область и период'),
  ).toBeVisible()
  await button(activatedDialog(page), 'Подтвердить').click()
  await expect(
    page.getByRole('heading', { name: 'Состояние сбора', level: 1 }),
  ).toBeVisible()
}

function watchCredentials(page, context, site, secrets) {
  const responses = new Set()
  let leaked = false
  let unread = false
  const matches = (value) =>
    secrets.some(
      (secret) =>
        value.includes(secret) ||
        value.includes(encodeURIComponent(secret)) ||
        value.includes(JSON.stringify(secret).slice(1, -1)),
    )
  page.on('response', (response) => {
    const url = new URL(response.url())
    if (url.origin !== site || !url.pathname.startsWith('/api/')) return
    const inspected = (async () => {
      if (
        matches(response.url()) ||
        matches(JSON.stringify(await response.allHeaders()))
      )
        leaked = true
      if (
        ![204, 205, 304].includes(response.status()) &&
        response.status() !== 301 &&
        response.status() !== 302 &&
        response.status() !== 303 &&
        response.status() !== 307 &&
        response.status() !== 308 &&
        response.request().method() !== 'HEAD' &&
        matches(await response.text())
      )
        leaked = true
    })().catch(() => {
      unread = true
    })
    responses.add(inspected)
    void inspected.then(() => responses.delete(inspected))
  })
  return async () => {
    await Promise.all(responses)
    const { markup, fields, session, cached } = await page.evaluate(
      async () => {
        const cached = []
        for (const name of await globalThis.caches.keys()) {
          const cache = await globalThis.caches.open(name)
          for (const key of await cache.keys()) {
            const response = await cache.match(key)
            cached.push(
              key.url,
              JSON.stringify([...response.headers]),
              await response.text(),
            )
          }
        }
        return {
          markup: globalThis.document.documentElement.outerHTML,
          fields: [
            ...globalThis.document.querySelectorAll('input,textarea'),
          ].map((field) => field.value),
          session: { ...sessionStorage },
          cached,
        }
      },
    )
    const storage = await context.storageState({ indexedDB: true })
    // Assert a boolean to keep secret values out of assertion output.
    expect(
      leaked ||
        matches(JSON.stringify({ markup, fields, session, cached, storage })) ||
        matches(page.url()),
      'Credentials remain private after saving',
    ).toBe(false)
    expect(unread, 'Browser API responses were inspected').toBe(false)
  }
}

async function expectSavedCredentials(page, checkCredentials) {
  const credentials = page.getByRole('group', {
    name: 'Учётные данные',
    exact: true,
  })
  const date = credentials
    .getByRole('status')
    .filter({ hasText: 'Учётные данные заданы.' })
    .locator('time')
  await expect(date).toHaveAttribute('datetime', /^\d{4}-\d{2}-\d{2}T/u)
  await expect(
    credentials.getByLabel('API token служебной учётной записи Atlassian'),
  ).toHaveCount(0)
  await expect(
    credentials.getByLabel('Email служебной учётной записи Atlassian'),
  ).toHaveCount(0)
  await checkCredentials()
}

async function readProbe(page, version) {
  const panel = page.getByRole('group', { name: 'Проверка подключения' })
  await panel
    .getByRole('button', {
      name: /проверить подключение|повторить проверку подключения/iu,
    })
    .click()
  await expect(
    panel.getByText('Проверка завершена', { exact: true }),
  ).toBeVisible({ timeout: 90_000 })
  await expect(detail(panel, 'Редакция')).toHaveText('cloud')
  const expectedVersion = new RegExp(
    `^REST v3 / ${RegExp.escape(version)}(?: \\([1-9]\\d*\\))?$`,
  )
  await expect(detail(panel, 'Версия источника')).toHaveText(expectedVersion)
  await panel.getByText('Проверенные возможности', { exact: true }).click()
  for (const label of [
    'Чтение истории статусов',
    'Чтение истории полей',
    'Чтение прав доступа',
  ]) {
    const capability = panel.getByRole('listitem').filter({ hasText: label })
    await expect(
      capability.getByText(/^(проверено|частично|недоступно)$/u),
    ).toBeVisible()
  }
  const write = panel
    .getByRole('listitem')
    .filter({ hasText: 'Создание задач в трекере' })
  await expect(write.getByText('недоступно', { exact: true })).toBeVisible()
  await expect(
    write.getByText('Нет разрешения на создание задач', { exact: true }),
  ).toBeVisible()
}

async function upload(page, run, payload, instance = run.imports.instance) {
  await page.goto('/settings/import')
  const form = page.getByRole('form', { name: 'Импорт' })
  await selectOption(page, form, 'Проект', run.import_project)
  await selectOption(page, form, 'Вид данных', 'Задачи')
  await form.getByLabel('Версия схемы', { exact: true }).fill('1')
  await selectOption(page, form, 'Провайдер источника', 'Универсальный импорт')
  await form
    .getByLabel('Ключ экземпляра источника', { exact: true })
    .fill(instance)
  await form.getByLabel('Файл', { exact: true }).setInputFiles({
    name: 'tasks.json',
    mimeType: 'application/json',
    buffer: payload,
  })
  await button(form, 'Передать файл').click()
  const dialog = page.getByRole('dialog', { name: 'Передать пакет?' })
  await button(dialog, 'Подтвердить отправку').click()
  await expect(
    page.getByRole('heading', { name: 'Квитанция приёма' }),
  ).toBeVisible()
  return new URL(page.url()).pathname
}

async function receipt(page, status, { accepted, rejected, conflicts = 0 }) {
  const main = page.getByRole('main')
  await expect(
    main
      .getByRole('status')
      .filter({ hasText: status })
      .getByText(status, { exact: true }),
  ).toBeVisible({ timeout: 90_000 })
  await expect(detail(main, 'Принято')).toHaveText(String(accepted))
  await expect(detail(main, 'Отклонено')).toHaveText(String(rejected))
  await expect(detail(main, 'Конфликтов')).toHaveText(String(conflicts))
}

function accountRow(page, account) {
  return page
    .getByRole('table', { name: 'Учётные записи', exact: true })
    .getByRole('row')
    .filter({ has: page.getByText(account.native_id, { exact: true }) })
    .filter({ has: page.getByText(account.instance_id, { exact: true }) })
}

async function confirmAccounts(page) {
  await button(page, 'Просмотреть выбранные').click()
  const dialog = page.getByRole('dialog', {
    name: 'Подтвердите решения по учётным записям',
  })
  await button(dialog, 'Подтвердить').click()
}

test('administrator demo workflow', async ({
  browser,
  browserName,
  request,
}, info) => {
  const settings = adminSettings()
  const run = adminScenario()
  await test.step(adminSteps.release, async () => {
    const response = await request.get('/version', { maxRedirects: 0 })
    expect(
      response.ok() && (await response.json()).commit_sha === settings.sha,
    ).toBe(true)
    expect(
      browser.version() === settings.versions[browserName],
      'Pinned browser version',
    ).toBe(true)
    await info.attach('verified-browser', {
      body: browser.version(),
      contentType: 'text/plain',
    })
  })
  await test.step(adminSteps.reset, async () => {
    operatorCommand(run.reset, [], 5 * 60_000, 'Dataset reset failed')
  })

  // Load the state only after reset, which can regenerate the admin session.
  const context = await browser.newContext({
    baseURL: settings.site,
    viewport: info.project.use.viewport,
    timezoneId: 'UTC',
    storageState: run.storageState,
  })
  context.setDefaultTimeout(15_000)
  context.setDefaultNavigationTimeout(20_000)
  try {
    const page = await context.newPage()
    const checkCredentials = watchCredentials(page, context, settings.site, [
      run.token,
      run.replacement,
    ])
    let originalReceipt
    let syncUrl
    await test.step(adminSteps.probe, async () => {
      await page.goto('/settings/connections/new')
      await page.getByRole('combobox', { name: 'Адаптер' }).click()
      await page
        .getByRole('option', { name: 'Jira Cloud', exact: true })
        .click()
      await page.getByLabel('Имя подключения').fill(connectionName)
      await page.getByLabel('Базовый адрес источника').fill(run.jiraUrl)
      for (const [index, project] of run.projects.entries()) {
        if (index) await button(page, 'Добавить область').click()
        const scope = page.getByRole('group', {
          name: 'Область ' + (index + 1),
          exact: true,
        })
        await scope
          .getByLabel('Идентификатор области в источнике')
          .fill(project)
        await scope
          .getByRole('checkbox', { name: 'Вся доступная история' })
          .uncheck()
        await scope
          .getByLabel('Начало истории (UTC)')
          .fill(run.source.backfill.from.slice(0, 19))
      }
      await fillCredentials(page, run, run.token)
      await button(page, 'Сохранить черновик').click()
      await expect(
        page.getByRole('heading', { name: 'Настройки подключения' }),
      ).toBeVisible()
      await expectSavedCredentials(page, checkCredentials)
      await readProbe(page, run.source.version)
    })
    await test.step(adminSteps.credentials, async () => {
      await expectSavedCredentials(page, checkCredentials)
    })

    await test.step(adminSteps.history, async () => {
      await activate(page)
      syncUrl = new URL(page.url()).pathname
      const tasks = article(page)
      await expect(detail(tasks, 'Фаза')).toHaveText(
        /^(Загрузка истории|Сбор изменений)$/u,
      )
      const main = page.getByRole('main')
      const outcome = detail(main, 'Исход')
      await expect(outcome).toHaveText(
        /^(Сверка завершена|Пробел в истории: сверка выявила расхождения)$/u,
        { timeout: syncBudget },
      )
      await expect(
        detail(main, 'Найдено в сверке (объектов загружено)'),
      ).toHaveText(String(run.observedCount), { timeout: syncBudget })
      await expect(
        detail(tasks, 'История известна с').locator('time'),
      ).toBeVisible()
      const complete = (await outcome.textContent()) === 'Сверка завершена'
      for (const label of [
        'Выборка подтверждена сверкой до',
        'Последний успешный сбор',
      ]) {
        const field = detail(tasks, label)
        if (complete) {
          await expect(field.locator('time')).toBeVisible()
        } else {
          // An incomplete first reconciliation has no successful checkpoint yet.
          await expect(field).toBeVisible()
        }
      }
      if (!complete) {
        await expect(detail(main, 'Изменённые объекты')).toHaveText(
          /^[1-9]\d*$/u,
        )
      }
      await info.attach('reconcile-outcome', {
        body: complete ? 'complete' : 'incomplete',
        contentType: 'text/plain',
      })
    })

    await test.step(adminSteps.import, async () => {
      originalReceipt = await upload(page, run, run.imports.original)
      await receipt(page, 'Принят', {
        accepted: run.imports.firstCount,
        rejected: 0,
      })
    })
    await test.step(adminSteps.correction, async () => {
      const key = run.imports.instance + '-admin-control'
      await upload(page, run, run.imports.invalid, key)
      await receipt(page, 'Принят частично', { accepted: 1, rejected: 1 })
      const records = page.getByRole('table', { name: 'Исходы записей' })
      await expect(
        records.getByRole('row').filter({ hasText: 'Принята' }),
      ).toHaveCount(1)
      const rejected = records
        .getByRole('row')
        .filter({ hasText: 'missing_source_id' })
      await expect(
        rejected.getByRole('cell', { name: 'Отклонена', exact: true }),
      ).toBeVisible()
      await upload(page, run, run.imports.corrected, key)
      await receipt(page, 'Принят', { accepted: 1, rejected: 0 })
    })
    await test.step(adminSteps.conflict, async () => {
      const conflict = await upload(
        page,
        run,
        run.imports.conflict,
        run.imports.instance + '-admin-control',
      )
      await receipt(page, 'Принят', { accepted: 0, rejected: 0, conflicts: 1 })
      await page.goto('/settings/ingest-conflicts')
      const row = page
        .getByRole('row')
        .filter({ has: page.locator(`a[href="${conflict}"]`) })
      await row.getByRole('button', { name: /^Решить конфликт /u }).click()
      await selectOption(
        page,
        row,
        'Решение конфликта',
        'Оставить принятую запись',
      )
      await button(row, 'Применить решение конфликта').click()
      await button(
        page.getByRole('dialog', { name: 'Подтверждение решения конфликта' }),
        'Подтвердить',
      ).click()
      await expect(row.getByText('Решён', { exact: true })).toBeVisible()
      await selectOption(page, page, 'Статус конфликта', 'Решённые')
      await expect(row.getByText('Решён', { exact: true })).toBeVisible()
    })
    await test.step(adminSteps.duplicate, async () => {
      await upload(page, run, run.imports.original)
      await receipt(page, 'Повтор доставки', { accepted: 0, rejected: 0 })
      const firstLink = page.getByRole('link', { name: 'Исходная квитанция' })
      await expect(firstLink).toHaveAttribute('href', originalReceipt)
      await firstLink.click()
      await receipt(page, 'Принят', {
        accepted: run.imports.firstCount,
        rejected: 0,
      })
    })

    await test.step(adminSteps.access, async () => {
      await page.goto(syncUrl)
      const tasks = article(page)
      const success = detail(tasks, 'Последний успешный сбор').locator('time')
      await expect(success).toBeVisible({ timeout: syncBudget })
      await expect(button(tasks, 'Продолжить сбор')).toBeEnabled()
      const lastSuccess = await success.getAttribute('datetime')
      try {
        operatorCommand(
          run.access,
          ['revoke'],
          60_000,
          'Could not revoke Jira test access',
        )
        await button(tasks, 'Продолжить сбор').click()
        await expect(detail(tasks, 'Ошибка')).toHaveText(
          /Источник отклонил учётные данные|Недостаточно прав для чтения/u,
          { timeout: 90_000 },
        )
        await expect(
          detail(tasks, 'Последний успешный сбор').locator('time'),
        ).toHaveAttribute('datetime', lastSuccess)
        await expect(button(tasks, 'Продолжить сбор')).toBeDisabled()
        await expect(
          page.getByText(/Для восстановления доступа замените учётные данные/u),
        ).toBeVisible()
        await page.goto('/settings/connections')
        const row = page.getByRole('row').filter({
          has: page.getByRole('link', { name: connectionName, exact: true }),
        })
        const taskStatus = row.locator('section').filter({
          has: page.getByRole('heading', { name: 'Задачи', exact: true }),
        })
        await expect(
          taskStatus.getByText(
            /Источник отклонил учётные данные|Недостаточно прав для чтения/u,
          ),
        ).toBeVisible()
        await expect(
          detail(taskStatus, 'Последний успешный сбор').locator('time'),
        ).toHaveAttribute('datetime', lastSuccess)
        await expect(
          row
            .getByText(
              /нужна замена учётных данных|Для восстановления доступа замените учётные данные/u,
            )
            .first(),
        ).toBeVisible()
      } finally {
        operatorCommand(
          run.access,
          ['restore'],
          60_000,
          'Could not restore Jira test access',
        )
      }
    })
    await test.step(adminSteps.restore, async () => {
      await page.goto(syncUrl)
      await page
        .getByRole('link', { name: 'Заменить учётные данные', exact: true })
        .first()
        .click()
      const credentials = page.getByRole('group', {
        name: 'Учётные данные',
        exact: true,
      })
      await button(credentials, 'Заменить учётные данные').click()
      await fillCredentials(page, run, run.replacement)
      await button(page, 'Сохранить черновик').click()
      await expectSavedCredentials(page, checkCredentials)
      await readProbe(page, run.source.version)
      await activate(page)
      await expect(
        detail(page.getByRole('main'), 'Статус подключения'),
      ).toHaveText('Активно')
      await checkCredentials()
    })

    await test.step(adminSteps.accounts, async () => {
      await page.goto('/settings/accounts?limit=100')
      const candidate = accountRow(page, run.accounts.candidate)
      const bot = accountRow(page, run.accounts.bot)
      const names = run.accounts.same_name
      const [first, second] = names.map((account) => accountRow(page, account))
      await expect(
        first
          .getByRole('rowheader')
          .getByText(names[0].display_name, { exact: true }),
      ).toBeVisible()
      await expect(
        second
          .getByRole('rowheader')
          .getByText(names[0].display_name, { exact: true }),
      ).toBeVisible()
      await candidate.getByRole('checkbox', { name: /совпал логин/u }).check()
      await expect(
        candidate.getByText('Не сопоставлена', { exact: true }),
      ).toBeVisible()
      await confirmAccounts(page)
      await expect(
        candidate.getByText('Подтверждено', { exact: true }),
      ).toBeVisible()
      await bot.getByRole('button', { name: /^Изменить привязку/u }).click()
      await button(bot, 'Пометить ботом').click()
      await confirmAccounts(page)
      await expect(bot.getByText('Подтверждено', { exact: true })).toBeVisible()
      await expect(bot.getByText('Бот', { exact: true })).toBeVisible()
      await page.reload()
      await expect(
        first.getByText('Не сопоставлена', { exact: true }),
      ).toBeVisible()
      await expect(
        second.getByText('Не сопоставлена', { exact: true }),
      ).toBeVisible()
    })
  } finally {
    await context.close()
  }
})
