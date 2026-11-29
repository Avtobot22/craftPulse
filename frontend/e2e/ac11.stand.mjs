import { expect, test } from '@playwright/test'
import {
  ac11Settings,
  readJournal,
  setScenario,
  verifyImages,
} from './ac11-environment.mjs'
import { cases, recoveryConfig, sequence } from './ac11.scenarios.mjs'
import { api } from './stand.mjs'

const run = ac11Settings()
const list = '/settings/connections'
const resume = (target) =>
  target.getByRole('button', { name: 'Продолжить сбор' })
const activate = (page) =>
  page.getByRole('button', { name: 'Подтвердить и начать сбор' })
const tasks = (page) => page.getByRole('article', { name: 'Задачи' })
const retryTime = (target) =>
  target
    .getByText(/Лимит источника, следующий запрос не раньше/)
    .locator('time')
const authRequired = /замените учётные данные|нужна замена учётных данных/
const autoRetry = 'Сбор повторится автоматически с сохранённой точки'

function field(target, label) {
  return target
    .getByText(label, { exact: true })
    .locator('xpath=following-sibling::dd[1]')
}

function lastSuccess(target) {
  return field(target, 'Последний успешный сбор').locator('time')
}

async function monochrome(page) {
  await page.locator('html').evaluate((html) => {
    html.style.filter = 'grayscale(1)'
  })
}

async function screenshot(page, info, screen) {
  const file = info.outputPath(screen + '.png')
  await page.screenshot({ path: file, fullPage: true, animations: 'disabled' })
  await info.attach(screen, { path: file, contentType: 'image/png' })
}

async function visitMonochrome(page, path) {
  await page.goto(path)
  await monochrome(page)
}

function fixtureRow(page, name) {
  return page
    .getByRole('row')
    .filter({ has: page.getByRole('link', { name, exact: true }) })
}

const acceptance = test.extend({
  fixture: async ({ page, browser }, use, info) => {
    expect(browser.version()).toBe(run.versions[browser.browserType().name()])
    await info.attach('browser-version', {
      body: browser.version(),
      contentType: 'text/plain',
    })
    verifyImages(run)
    const version = await page.request.get('/version')
    expect(version.status()).toBe(200)
    expect((await version.json()).commit_sha).toBe(run.sha)
    const { data: user } = await api(page, run, '/me')
    expect(user.organization.slug).toBe(run.organization)
    expect(user.actions).toEqual(
      expect.arrayContaining(['connections.manage', 'sync.read']),
    )

    const journalStart = readJournal(run).length
    const fixture = {
      name: 'AC-11 ' + info.title,
      journal: () => readJournal(run).slice(journalStart),
    }
    try {
      await use(fixture)
    } finally {
      try {
        await info.attach('requests', {
          body: JSON.stringify(fixture.journal()),
          contentType: 'application/json',
        })
      } finally {
        if (fixture.id) {
          await api(page, run, fixture.path, { status: 204, method: 'DELETE' })
        }
        setScenario(run)
      }
    }
  },
})

async function createDraft(page, fixture) {
  await page.goto(list + '/new')
  await page.getByRole('combobox', { name: 'Адаптер' }).click()
  await page.getByRole('option', { name: 'Jira Cloud', exact: true }).click()
  await page.getByLabel('Имя подключения').fill(fixture.name)
  // A syntactically valid public address. The recorded adapter makes no source network calls.
  await page.getByLabel('Базовый адрес источника').fill('https://93.184.216.34')
  await page.getByLabel('Идентификатор области в источнике').fill('10000')
  await page
    .getByLabel('Email служебной учётной записи Atlassian')
    .fill('fixture@example.invalid')
  await page
    .getByLabel('API token служебной учётной записи Atlassian')
    .fill('ac11-test-token')
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/v1/connections',
  )
  await page.getByRole('button', { name: 'Сохранить черновик' }).click()
  const created = await saved
  expect(created.status()).toBe(201)
  fixture.id = (await created.json()).id
  expect(fixture.id).toMatch(/^[0-9a-f-]{36}$/)
  fixture.path = '/connections/' + fixture.id
  fixture.detail = list + '/' + fixture.id
  fixture.sync = fixture.detail + '/sync'
  await page.waitForURL(fixture.detail)
}

async function probe(page) {
  const started = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname.endsWith('/probes'),
  )
  await page.getByRole('button', { name: 'Проверить подключение' }).click()
  const response = await started
  expect(response.status()).toBe(202)
  const location = response.headers().location
  expect(location).toMatch(
    /^\/api\/v1\/connections\/[0-9a-f-]+\/probes\/[0-9a-f-]+$/,
  )
  return location.slice('/api/v1'.length)
}

async function confirm(page, fixture, partial) {
  await activate(page).click()
  const dialog = page.getByRole('dialog', { name: 'Подтвердите подключение' })
  if (partial)
    await expect(dialog.getByText('Подключение будет частичным.')).toBeVisible()
  await dialog.getByRole('button', { name: 'Подтвердить', exact: true }).click()
  await page.waitForURL(fixture.sync)
}

async function readStatus(page, fixture) {
  const { data } = await api(page, run, fixture.path + '/sync-status')
  return {
    ...data,
    task: data.data_kinds.find((kind) => kind.data_kind === 'tasks'),
  }
}

async function settled(page, fixture, predicate, timeout = 100_000) {
  let state
  await expect
    .poll(
      async () => {
        state = await readStatus(page, fixture)
        return predicate(state)
      },
      { timeout, intervals: [250, 500, 1_000] },
    )
    .toBe(true)
  return state
}

async function attachSequence(info, journal, family) {
  await info.attach('diagnostic-sequence', {
    body: JSON.stringify(sequence(journal, family)),
    contentType: 'application/json',
  })
}

for (const id of ['probe-401', 'probe-timeout']) {
  acceptance(id, async ({ page, fixture }, info) => {
    const scenario = cases[id]
    setScenario(run, scenario.config)
    await createDraft(page, fixture)
    await monochrome(page)
    await expect(activate(page)).toBeDisabled()
    const path = await probe(page)
    const failed = page
      .getByRole('alert')
      .filter({ hasText: 'Проверка не пройдена' })
    await expect(
      failed.getByText(scenario.reason, { exact: true }),
    ).toBeVisible({ timeout: 65_000 })
    await expect(activate(page)).toBeDisabled()
    const { data: result } = await api(page, run, path)
    expect(result).toMatchObject({
      status: 'failed',
      reason_code: scenario.code,
    })
    expect(result.capabilities).toEqual([])
    const { data: connection } = await api(page, run, fixture.path)
    expect(connection).toMatchObject({ status: 'draft', last_success_at: null })
    await screenshot(page, info, 'UI-10')
    await visitMonochrome(page, list)
    await expect(
      fixtureRow(page, fixture.name).getByText('История ещё не получена'),
    ).toBeVisible()
    await screenshot(page, info, 'UI-09')
    const calls = fixture
      .journal()
      .filter(({ operation }) => operation === 'probe')
    expect(calls).toMatchObject([{ fault: scenario.config.faults[0].kind }])
    await attachSequence(info, calls, 'probe')
  })
}

acceptance('probe-history', async ({ page, fixture }, info) => {
  setScenario(run, cases['probe-history'].config)
  await createDraft(page, fixture)
  await monochrome(page)
  const path = await probe(page)
  await expect(activate(page)).toBeEnabled()
  const { data: result } = await api(page, run, path)
  expect(result.status).toBe('succeeded')
  // The API also returns missing/not_checked for capabilities the adapter did not check.
  for (const name of [
    'read_status_history',
    'read_field_history',
    'read_resolution_history',
  ]) {
    expect(
      result.capabilities.find(({ capability }) => capability === name),
      name,
    ).toMatchObject({
      state: expect.stringMatching(/^(partial|missing)$/),
      reason_code: 'permission_missing',
    })
  }
  for (const name of ['read_current', 'read_permissions']) {
    expect(
      result.capabilities.find(({ capability }) => capability === name),
      name,
    ).toMatchObject({ state: 'verified' })
  }
  const history = page
    .getByRole('listitem')
    .filter({ hasText: 'Чтение истории статусов' })
  await expect(history.getByText(/^(недоступно|частично)$/)).toBeVisible()
  await expect(history.getByText('Недостаточно прав в источнике')).toBeVisible()
  for (const name of ['Чтение текущего состояния', 'Чтение прав доступа']) {
    await expect(
      page
        .getByRole('listitem')
        .filter({ hasText: name })
        .getByText('проверено', { exact: true }),
    ).toBeVisible()
  }
  await screenshot(page, info, 'UI-10')
  await confirm(page, fixture, true)
  const { data: connection } = await api(page, run, fixture.path)
  expect(connection.status).toBe('active')
  expect(connection.last_success_at).toBeNull()
  expect(
    connection.capabilities.find(
      ({ capability }) => capability === 'read_status_history',
    ),
  ).toMatchObject({
    state: result.capabilities.find(
      ({ capability }) => capability === 'read_status_history',
    ).state,
    reason_code: 'permission_missing',
  })
  await monochrome(page)
  await expect(history.getByText('Недостаточно прав в источнике')).toBeVisible()
  await screenshot(page, info, 'UI-11')
  await visitMonochrome(page, list)
  const row = fixtureRow(page, fixture.name)
  await expect(
    row.getByRole('cell', { name: 'Активно', exact: true }),
  ).toBeVisible()
  await expect(
    row.getByRole('cell', { name: 'Нет данных', exact: true }),
  ).toHaveText('Нет данных')
  await screenshot(page, info, 'UI-09')
  await attachSequence(info, fixture.journal(), 'probe')
})

async function checkFailure(page, fixture, info, scenario, before, fault) {
  await visitMonochrome(page, list)
  const row = fixtureRow(page, fixture.name)
  await expect(field(row, 'Ошибка')).toContainText(scenario.reason)
  await expect(lastSuccess(row)).toHaveAttribute(
    'datetime',
    before.last_success_at,
  )
  await expect(field(row, 'Полнота')).toHaveText('частично')
  if (fault.paused_until) {
    await expect(retryTime(row)).toHaveAttribute('datetime', fault.paused_until)
  } else if (scenario.recover) {
    await expect(field(row, 'Страница с ошибкой')).toContainText(
      'повтор продолжит с неё',
    )
    await expect(row.getByText(autoRetry)).toBeVisible()
  } else {
    await expect(row.getByText(authRequired)).toBeVisible()
  }
  await screenshot(page, info, 'UI-09')

  await row.getByRole('link', { name: fixture.name }).click()
  await page.waitForURL(fixture.sync)
  const card = tasks(page)
  await expect(field(card, 'Ошибка')).toContainText(scenario.reason)
  await expect(field(card, 'Исход попытки')).toHaveText('Ошибка')
  await expect(field(card, 'Полнота')).toHaveText('частично')
  await expect(lastSuccess(card)).toHaveAttribute(
    'datetime',
    before.last_success_at,
  )
  await expect(
    field(card, 'Выборка подтверждена сверкой до').locator('time'),
  ).toHaveAttribute('datetime', before.watermark)
  if (fault.paused_until) {
    await expect(retryTime(page)).toHaveAttribute(
      'datetime',
      fault.paused_until,
    )
    await expect(resume(card)).toBeDisabled()
  } else if (scenario.recover) {
    await expect(field(card, 'Страница с ошибкой')).toContainText(
      'повтор продолжит с неё',
    )
    await expect(card.getByText(autoRetry)).toBeVisible()
    await expect(resume(card)).toBeEnabled()
  } else {
    await expect(page.getByText(authRequired).first()).toBeVisible()
    await expect(
      page.getByRole('link', { name: 'Заменить учётные данные' }),
    ).toHaveAttribute('href', fixture.detail)
    await expect(resume(card)).toBeDisabled()
  }
  await screenshot(page, info, 'UI-11')
}

for (const id of [
  'sync-401',
  'sync-403',
  'sync-429',
  'sync-timeout',
  'sync-next-page',
]) {
  acceptance(id, async ({ page, fixture }, info) => {
    const scenario = cases[id]
    const trigger = scenario.config.faults[0]
    setScenario(run)
    await createDraft(page, fixture)
    await probe(page)
    await confirm(page, fixture, false)
    const baseline = await settled(
      page,
      fixture,
      ({ task, last_reconcile }) =>
        task?.completeness === 'complete' &&
        last_reconcile?.outcome === 'complete',
    )
    const before = baseline.task
    expect(before.last_success_at).toBeTruthy()
    expect(before.watermark).toBeTruthy()

    const start = fixture.journal().length
    const calls = () => fixture.journal().slice(start)
    setScenario(run, scenario.config)
    // Start an independent attempt. The recovery action below is exercised via UI-11.
    await api(page, run, fixture.path + '/sync-runs', {
      method: 'POST',
      body: { kind: 'resume', data_kind: 'tasks' },
      status: 202,
    })
    const fault = await settled(
      page,
      fixture,
      ({ task }) => task?.last_error_code === scenario.code,
      30_000,
    )
    expect(fault.task).toMatchObject({
      last_outcome: 'error',
      completeness: 'partial',
      last_success_at: before.last_success_at,
      watermark: before.watermark,
    })
    const target = ({ operation, schema, page: number }) =>
      operation === 'fetch' && schema === 'tasks' && number === trigger.page
    const injected = calls().findIndex(
      (call) => target(call) && call.fault === trigger.kind,
    )
    expect(injected).toBeGreaterThanOrEqual(0)
    if (scenario.recover) {
      expect(fault.task.failed_page_present).toBe(true)
      expect(calls().slice(0, injected)).toContainEqual(
        expect.objectContaining({
          operation: 'fetch',
          schema: 'tasks',
          page: 1,
          fault: null,
        }),
      )
    }
    await checkFailure(page, fixture, info, scenario, before, fault)

    let diagnosticEnd = injected + 1
    if (id === 'sync-429') {
      const deadline = Date.parse(fault.paused_until)
      const pause = deadline - Date.parse(calls()[injected].at)
      expect(
        Math.abs(pause - trigger.retry_after_seconds * 1_000),
      ).toBeLessThan(2_000)
      // Require a real post-pause request, so an empty tail cannot pass.
      await expect
        .poll(
          () =>
            calls()
              .slice(injected + 1)
              .some((call) => target(call) && call.fault === null),
          { timeout: 65_000, intervals: [1_000] },
        )
        .toBe(true)
      const tail = calls().slice(injected + 1)
      expect(tail.every(({ at }) => Date.parse(at) >= deadline)).toBe(true)
      diagnosticEnd +=
        tail.findIndex((call) => target(call) && call.fault === null) + 1
    }

    if (scenario.recover) {
      const card = tasks(page)
      // Join the queued retry from the UI before allowing the adapter to respond.
      const requested = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          new URL(response.url()).pathname ===
            '/api/v1' + fixture.path + '/sync-runs',
      )
      await resume(card).click()
      expect((await requested).status()).toBe(202)
      setScenario(run, recoveryConfig)
      const during = await settled(
        page,
        fixture,
        ({ last_reconcile }) => last_reconcile?.outcome === 'running',
        55_000,
      )
      expect(during.task).toMatchObject({
        completeness: 'partial',
        last_success_at: before.last_success_at,
        watermark: before.watermark,
      })
      await visitMonochrome(page, fixture.sync)
      await expect(page.getByText('Сверка выполняется')).toBeVisible()
      await expect(lastSuccess(tasks(page))).toHaveAttribute(
        'datetime',
        before.last_success_at,
      )
      await expect(field(tasks(page), 'Полнота')).toHaveText('частично')
      const after = await settled(
        page,
        fixture,
        ({ task, last_reconcile }) =>
          task?.completeness === 'complete' &&
          Date.parse(task.last_success_at) >
            Date.parse(before.last_success_at) &&
          last_reconcile?.outcome === 'complete',
        55_000,
      )
      expect(after.last_reconcile.missing_count).toBe(0)
      expect(Date.parse(after.task.watermark)).toBeGreaterThan(
        Date.parse(before.watermark),
      )
      await visitMonochrome(page, fixture.sync)
      await expect(field(tasks(page), 'Исход попытки')).toHaveText('Успешно')
      await expect(field(tasks(page), 'Страница с ошибкой')).toHaveText('Нет')
      await expect(lastSuccess(tasks(page))).toHaveAttribute(
        'datetime',
        after.task.last_success_at,
      )
      await expect(
        field(tasks(page), 'Выборка подтверждена сверкой до').locator('time'),
      ).toHaveAttribute('datetime', after.task.watermark)
      await expect(field(tasks(page), 'Полнота')).toHaveText('Полные данные')
      await expect(field(page, 'Отсутствующие объекты')).toHaveText('0')
      await screenshot(page, info, 'UI-11-recovered')
      await visitMonochrome(page, list)
      const row = fixtureRow(page, fixture.name)
      await expect(lastSuccess(row)).toHaveAttribute(
        'datetime',
        after.task.last_success_at,
      )
      await expect(field(row, 'Полнота')).toHaveText('Полные данные')
      await screenshot(page, info, 'UI-09-recovered')
      const recovery = calls().findIndex(
        (call, index) =>
          index > injected && target(call) && call.fault === null,
      )
      expect(recovery).toBeGreaterThan(injected)
      const reconcile = calls().findIndex(
        (call, index) =>
          index > recovery &&
          call.operation === 'manifest' &&
          call.schema === 'tasks' &&
          call.fault === 'delay',
      )
      expect(reconcile).toBeGreaterThan(recovery)
      diagnosticEnd = reconcile + 1
    }
    await attachSequence(info, calls().slice(0, diagnosticEnd), 'sync')
  })
}
