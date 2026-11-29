import { expect, test } from '@playwright/test'
import {
  reportFixture,
  reportSettings,
  runHook,
} from './report-environment.mjs'
import {
  configureMapping,
  firstTargets,
  targetConflict,
} from './report-process.mjs'
import {
  applyFilters,
  expectRevision,
  expectValue,
  openCohort,
  openPassport,
  openReport,
  pointButton,
  readPoint,
  reportPath,
  responseFor,
  successful,
} from './report-points.mjs'
import { measureOpenings } from './report-timing.mjs'

const run = reportSettings()
const formulas = {
  T04: /^Число задач, впервые начатых за период\.$/u,
  T05: /^Число задач, впервые завершённых с принятым результатом за период\./u,
  T08: /^Перцентиль длительности от первого начала работы до первого принятого завершения\./u,
  T10: /^Число завершённых задач с длительностью в пределах целевого срока, делённое на число задач/u,
  T12: /^Число задач в работе на конец точки\.$/u,
  T14: /возраст[а]? текущего эпизода/u,
  T23: /^Доля впервые завершённых задач из зрелой когорты, которые переоткрылись в окне наблюдения\.$/u,
}

const teamReport = (fixture) =>
  '/teams/' + fixture.organization.team.id + '/report'

async function openWithReport(page, fixture, path, filter) {
  const pending = responseFor(page, teamReport(fixture), 'GET', filter)
  await openReport(page, path)
  return successful(pending)
}

async function inspectPoint(page, fixture, report, record, taskIds, limited) {
  const selection = readPoint(report, record)
  expectValue(selection.point.value, record)
  const metric = selection.series.metric_id
  const button = await pointButton(page, fixture, record, selection)
  if (['T04', 'T05', 'T12'].includes(metric) && record.value !== null) {
    const shown = new Intl.NumberFormat('ru-RU', {
      maximumFractionDigits: 20,
    }).format(record.value)
    await expect(
      button.locator('xpath=ancestor::tr').getByRole('cell').last(),
    ).toContainText(shown)
  }
  const opening = await openPassport(
    page,
    button,
    report.revision.id,
    metric,
    formulas[metric],
  )
  const search = new URL(page.url()).searchParams
  expect(Date.parse(search.get('point_start'))).toBe(
    Date.parse(record.period.from),
  )
  return openCohort(
    page,
    opening,
    report.revision.id,
    metric,
    record,
    taskIds,
    {
      limited,
    },
  )
}

async function scale(page, fixture, step) {
  const pending = responseFor(
    page,
    teamReport(fixture),
    'GET',
    (q) => q.get('step') === step,
  )
  await page
    .getByRole('group', { name: 'Масштаб', exact: true })
    .getByText(step === 'week' ? 'Неделя' : 'Месяц', { exact: true })
    .click()
  const report = await successful(pending)
  expect(report.step).toBe(step)
  await expectRevision(page, report.revision.revision_no)
}

async function checkExpectedPoints(page, fixture, revisions, taskIds) {
  let missingTarget = false
  let incompleteFollowUp = false
  for (const record of fixture.records) {
    const { step, scope, filters } = record
    const generation =
      scope.targets_known_at ===
      fixture.settings.targets.find(({ version_no }) => version_no === 2)
        ?.confirmed_at
        ? 2
        : 1
    const id = revisions[generation][step]
    const path = reportPath(fixture, step, id)
    let report = await openWithReport(
      page,
      fixture,
      path,
      (q) => q.get('revision_id') === id,
    )
    const projects = scope.projects
      .split(',')
      .map((project) => fixture.organization.projects[project])
    const type = filters.type?.[0] ?? ''
    const size = filters.size?.[0] ?? ''
    report = await applyFilters(page, teamReport(fixture), projects, type, size)
    expect(report.revision.id).toBe(id)
    expect(Date.parse(report.revision.as_of)).toBe(Date.parse(record.as_of))
    expect(report.step).toBe(step)
    if (size === 'unknown')
      await expect(
        page.getByText('Размер: Без размера', { exact: true }),
      ).toBeVisible()
    if (record.metric_id === 'T10' || record.metric_id === 'T23') {
      const isTarget = record.metric_id === 'T10'
      const region = page.getByRole('region', {
        name: isTarget ? 'Соблюдение целевых сроков' : 'Переоткрытия workflow',
      })
      const { point } = readPoint(report, record)
      const row = region.locator('tr').filter({
        has: page.locator(
          'time[datetime=' + JSON.stringify(point.point_start) + ']',
        ),
      })
      if (isTarget && record.sideCount > 0) {
        expect(point.value.missing_count).toBe(record.sideCount)
        await expect(
          region.getByRole('columnheader', { name: 'Неизвестно', exact: true }),
        ).toBeVisible()
        await expect(row.locator('button[id$="-unknown"]')).toHaveText(
          String(record.sideCount),
        )
        missingTarget = true
      }
      if (!isTarget) {
        await expect(
          region.getByRole('columnheader', { name: 'Окно наблюдения' }),
        ).toBeVisible()
        await expect(
          region.getByText(/production.defect|дефект/iu),
        ).toHaveCount(0)
        if (record.sideCount > 0) {
          expect(point.value.excluded_count).toBe(record.sideCount)
          await expect(row.locator('button[id$="-immature"]')).toHaveText(
            String(record.sideCount),
          )
          incompleteFollowUp = true
        }
      }
    }
    await inspectPoint(page, fixture, report, record, taskIds, false)
  }
  expect(missingTarget, 'Selected oracle must exercise missing targets').toBe(
    true,
  )
  expect(
    incompleteFollowUp,
    'Selected oracle must exercise immature completions',
  ).toBe(true)
}

async function save(page, name, pinned) {
  await page
    .getByRole('button', { name: 'Сохранить срез', exact: true })
    .click()
  const dialog = page.getByRole('dialog', { name: 'Сохранить срез' })
  await dialog.getByLabel('Название среза').fill(name)
  await dialog
    .getByRole('radio', {
      name: pinned
        ? 'Закрепить текущую ревизию'
        : 'Показывать актуальную ревизию',
    })
    .check()
  const pending = responseFor(page, '/saved-views', 'POST')
  await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click()
  const view = await successful(pending, 201)
  const link = page.getByRole('link', { name: 'Открыть «' + name + '»' })
  await expect(link).toBeVisible()
  return {
    id: view.id,
    pinned: view.pinned_revision_id,
    path: await link.getAttribute('href'),
  }
}

async function openSaved(page, view) {
  const pending = responseFor(page, '/saved-views/' + view.id)
  await openReport(page, view.path)
  return successful(pending)
}

test('AC-18 / AC-14 / NFR-01, шаги 2 и 3 показа', async ({ browser }, info) => {
  const fixture = reportFixture()
  const engine = browser.browserType().name()
  expect(browser.version()).toBe(run.versions[engine])
  await runHook(fixture, 'restore', [
    engine,
    String(info.repeatEachIndex + 1),
    run.sha,
  ])
  const contexts = []
  try {
    for (const state of Object.values(fixture.states)) {
      contexts.push(
        await browser.newContext({
          viewport: { width: 1280, height: 800 },
          baseURL: run.site,
          timezoneId: 'UTC',
          storageState: state,
        }),
      )
    }
    const [ownerContext, leaderContext, restrictedContext] = contexts
    const owner = await ownerContext.newPage()
    const leader = await leaderContext.newPage()
    const denied = await restrictedContext.newPage()
    const version = await leader.request.get('/version')
    expect(version.status()).toBe(200)
    expect((await version.json()).commit_sha).toBe(run.sha)
    await info.attach('verified-fixture', {
      body: JSON.stringify({
        browser: browser.version(),
        expectation_sha256: fixture.expectations,
        dataset: {
          period: fixture.manifest.period,
          as_of: fixture.manifest.as_of,
          tasks:
            fixture.manifest.counts?.tasks ??
            Object.keys(fixture.taskIds).length,
          points: fixture.records.length,
        },
      }),
      contentType: 'application/json',
    })

    await test.step('UI-14: календарь и предпросмотр десяти задач', () =>
      configureMapping(owner, fixture))
    const revisions = {}
    await test.step('UI-16: первая версия срока', async () => {
      await firstTargets(owner, fixture)
      revisions[1] = await runHook(fixture, 'publish-v1')
    })
    await test.step('UI-16: вторая версия срока и конфликт вкладок', async () => {
      const stale = await ownerContext.newPage()
      await targetConflict(owner, stale, fixture)
      await stale.close()
      revisions[2] = await runHook(fixture, 'publish-v2')
    })

    const taskIds = {
      byDataset: fixture.taskIds,
      allowed: new Set(Object.values(fixture.taskIds)),
    }
    const live = reportPath(fixture)
    await test.step('UI-20, UI-23 и UI-24: масштабы, фильтры, формулы и когорты', async () => {
      await openReport(leader, live)
      await scale(leader, fixture, 'month')
      await scale(leader, fixture, 'week')
      await checkExpectedPoints(leader, fixture, revisions, taskIds)
    })

    await test.step('UI-37: сохранённые срезы и ограничения Jira', async () => {
      const baseline = await openWithReport(leader, fixture, live)
      expectValue(
        readPoint(baseline, fixture.livePoint).point.value,
        fixture.livePoint,
      )
      const pinned = await save(leader, 'Приёмка AC-18 — закреплённый', true)
      const latest = await save(leader, 'Приёмка AC-18 — актуальный', false)
      expect(pinned.pinned).toBe(baseline.revision.id)
      expect(latest.pinned).toBeNull()
      // This reader's task visibility is restricted to the project oracle.
      const allowed = {
        byDataset: fixture.taskIds,
        allowed: new Set(
          fixture.scenario.allowedTasks.map((id) => fixture.taskIds[id]),
        ),
      }
      expect(allowed.allowed.has(undefined)).toBe(false)
      expect(
        fixture.livePoint.cohort.some(
          (id) => !allowed.allowed.has(fixture.taskIds[id]),
        ),
      ).toBe(true)
      for (const view of [pinned, latest]) {
        const opened = await openSaved(denied, view)
        expect(opened.report.access_limited).toBe(true)
        await inspectPoint(
          denied,
          fixture,
          opened.report,
          fixture.allowedPoint,
          allowed,
          true,
        )
      }
    })

    await test.step('AC-14: новая ревизия после планового сбора', async () => {
      const { from, to, pointStart } = fixture.scenario.scheduledWindow
      const path = reportPath(fixture, 'week', undefined, { from, to })
      const baseline = await openWithReport(leader, fixture, path)
      const selector = { metric_id: 'T05', period: { from: pointStart, to } }
      const previous = readPoint(baseline, selector).point.value
      expect(previous.state).toBe('ASSESSED')
      expect(typeof previous.value).toBe('number')
      const comparison = { ...selector, ...previous, n: previous.n ?? 0 }
      const pinned = await save(leader, 'Плановый сбор — закреплённый', true)
      const latest = await save(leader, 'Плановый сбор — актуальный', false)
      const pinnedTab = await leaderContext.newPage()
      const latestTab = await leaderContext.newPage()
      const old = await openSaved(pinnedTab, pinned)
      const before = await openSaved(latestTab, latest)
      expect(before.report.revision.id).toBe(baseline.revision.id)
      const cohort = await inspectPoint(
        pinnedTab,
        fixture,
        old.report,
        comparison,
        taskIds,
        false,
      )
      const completed = fixture.scenario.completedTask
      expect(cohort).not.toContain(fixture.taskIds[completed])
      const byUuid = new Map(
        Object.entries(fixture.taskIds).map(([id, uuid]) => [uuid, id]),
      )
      const oldPoint = {
        ...comparison,
        cohort: cohort.map((uuid) => byUuid.get(uuid)),
        intervals: [],
      }
      const increment = (value) => (value === null ? null : value + 1)
      const newPoint = {
        ...oldPoint,
        value: oldPoint.value + 1,
        n: oldPoint.n + 1,
        numerator: increment(oldPoint.numerator),
        denominator: increment(oldPoint.denominator),
        cohort: [...oldPoint.cohort, completed],
      }
      await leader.bringToFront()
      const published = leader.waitForResponse(
        async (response) => {
          if (
            response.request().method() !== 'GET' ||
            new URL(response.url()).pathname !==
              '/api/v1' + teamReport(fixture) ||
            !response.ok()
          )
            return false
          const { revision, metrics } = await response.json()
          return (
            revision.published_at &&
            revision.id !== baseline.revision.id &&
            metrics.some(
              ({ metric_id, points }) =>
                metric_id === 'T05' &&
                points.some(
                  ({ point_start, value }) =>
                    Date.parse(point_start) === Date.parse(pointStart) &&
                    value.value === newPoint.value,
                ),
            )
          )
        },
        { timeout: 12 * 60_000 },
      )
      const [fresh] = await Promise.all([
        successful(published),
        runHook(fixture, 'late-event'),
      ])
      await expectRevision(leader, fresh.revision.revision_no)
      await inspectPoint(leader, fixture, fresh, newPoint, taskIds, false)
      await latestTab.bringToFront()
      await expectRevision(latestTab, fresh.revision.revision_no, {
        timeout: 45_000,
      })
      await pinnedTab.bringToFront()
      const reopened = await openSaved(pinnedTab, pinned)
      await expectRevision(pinnedTab, baseline.revision.revision_no)
      expect(reopened.report.revision.id).toBe(baseline.revision.id)
      expect(reopened.report.metrics).toEqual(old.report.metrics)
      await inspectPoint(
        pinnedTab,
        fixture,
        reopened.report,
        oldPoint,
        taskIds,
        false,
      )
    })

    await test.step('NFR-01: 100 открытий', async () => {
      const coldContext = await browser.newContext({
        baseURL: run.site,
        storageState: fixture.states.leader,
        viewport: { width: 1280, height: 800 },
        timezoneId: 'UTC',
      })
      contexts.push(coldContext)
      const cold = await coldContext.newPage()
      await measureOpenings(info, leader, cold, fixture, revisions[2].week)
    })
  } finally {
    for (const context of contexts) await context.close()
  }
})
