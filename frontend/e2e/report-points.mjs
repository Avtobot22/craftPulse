import { expect } from '@playwright/test'

const revision = (page) => page.getByRole('region', { name: 'Ревизия отчёта' })

export function reportPath(
  fixture,
  step = 'week',
  revisionId,
  period = fixture.manifest.period,
) {
  const query = new URLSearchParams({
    team_id: fixture.organization.team.id,
    ...period,
    step,
  })
  if (revisionId) query.set('revision_id', revisionId)
  return '/reports/team?' + query
}

export function responseFor(page, path, method = 'GET', query = () => true) {
  return page.waitForResponse((response) => {
    const url = new URL(response.url())
    return (
      response.request().method() === method &&
      url.pathname === '/api/v1' + path &&
      query(url.searchParams)
    )
  })
}

export async function successful(response, status = 200) {
  const received = await response
  expect(received.status()).toBe(status)
  return received.json()
}

export async function openReport(page, path) {
  await page.goto(path)
  await expect(revision(page)).toBeVisible()
}

export function expectRevision(page, number, options) {
  return expect(revision(page).locator('dd').nth(1)).toHaveText(
    String(number),
    options,
  )
}

export function readPoint(report, record) {
  const [metric, estimator] = record.metric_id.split('.')
  const series = report.metrics.find(
    (item) =>
      item.metric_id === metric &&
      (!estimator || item.estimator === estimator) &&
      (metric !== 'T14' || item.estimator === 'max'),
  )
  const point = series?.points.find(
    (point) => Date.parse(point.point_start) === Date.parse(record.period.from),
  )
  expect(point, 'Expected metric point').toBeDefined()
  return { series, point }
}

export function expectValue(value, record) {
  expect(value.state).toBe(record.state)
  expect(value.denominator).toBe(record.denominator)
  expect(value.numerator).toBe(record.numerator)
  expect(value.n ?? 0).toBe(record.n)
  if (value.value !== null && record.value !== null && record.unit === 'ratio')
    expect(value.value).toBeCloseTo(record.value, 6)
  else expect(value.value).toBe(record.value)
}

function byId(page, id) {
  return page.locator('[id=' + JSON.stringify(id) + ']')
}

async function chooseStep(page, label, start) {
  const step = page.getByLabel(label, { exact: true })
  if (await step.count()) await step.selectOption(start)
}

export async function pointButton(page, fixture, record, { series, point }) {
  const start = point.point_start
  const key = encodeURIComponent(
    JSON.stringify([series.metric_id, series.estimator, series.group]),
  )
  switch (record.metric_id) {
    case 'T04':
    case 'T05':
      return byId(
        page.getByRole('region', { name: 'Начало и завершение работы' }),
        'chart-throughput-' + key + '-' + start,
      )
    case 'T12':
      return byId(page, 'chart-wip-' + key + '-' + start)
    case 'T10':
    case 'T23':
      return byId(page, 'outcome-' + key + '-' + start)
    case 'T08.p50':
      await chooseStep(page, 'Шаг длительности', start)
      return byId(
        page,
        'cycle-size-' +
          JSON.stringify(
            record.filters.size?.[0] === 'unknown'
              ? null
              : record.filters.size?.[0],
          ),
      )
    case 'T14':
      await chooseStep(page, 'Шаг возраста и блокировок', start)
      return page
        .locator(
          record.cohort
            .map(
              (id) =>
                '[id=' + JSON.stringify('episode-' + fixture.taskIds[id]) + ']',
            )
            .join(','),
        )
        .first()
    default:
      throw new Error('Unsupported acceptance metric')
  }
}

export async function applyFilters(page, path, projects, type, size) {
  await page.getByRole('button', { name: /^Показать фильтры/u }).click()
  await page.getByLabel('Проекты отчёта').selectOption(projects)
  await page.getByLabel('Тип задачи', { exact: true }).fill(type)
  // Empty strings are mapped to no filter by the form.
  await page.getByLabel('Размер задачи', { exact: true }).fill(size)
  const loaded = responseFor(
    page,
    path,
    'GET',
    (query) =>
      [...query.getAll('project_id')].sort().join() ===
        [...projects].sort().join() &&
      (query.get('task_type') ?? '') === type &&
      (query.get('size_label') ?? '') === size,
  )
  await page.getByRole('button', { name: 'Применить', exact: true }).click()
  return successful(loaded)
}

function inclusion(metric, role) {
  return (
    role === 'numerator' ||
    role === 'denominator' ||
    (role === 'missing' && ['T04', 'T05', 'T08', 'T14'].includes(metric))
  )
}

function intervals(items, record) {
  const keys = new Set()
  for (const { object, interval, role } of items) {
    if (!interval?.from || ['T04', 'T05'].includes(record.metric_id)) continue
    const from = Date.parse(interval.from)
    const end = Date.parse(record.period.to)
    const stop = interval.to ? Date.parse(interval.to) : end
    const to = record.metric_id === 'T12' ? Math.min(stop, end) : stop
    if (from < to)
      keys.add(
        JSON.stringify([
          object.id,
          from,
          to,
          record.metric_id === 'T08.p50' && role === 'missing',
        ]),
      )
  }
  return [...keys].sort()
}

export async function openPassport(page, button, revisionId, metric, formula) {
  await button.click()
  await expect(page).toHaveURL(
    (url) =>
      url.pathname ===
      '/reports/revisions/' + revisionId + '/metrics/' + metric,
  )
  await expect(
    page.getByRole('heading', { name: 'Паспорт показателя' }),
  ).toBeVisible()
  if (formula)
    await expect(page.getByText(formula, { exact: true })).toBeVisible()
  return page.getByRole('link', { name: 'Открыть когорту точки' })
}

export async function openCohort(
  page,
  link,
  revisionId,
  metric,
  record,
  taskIds,
  { limited = false } = {},
) {
  const path = '/revisions/' + revisionId + '/cohort'
  const next = page.getByRole('button', { name: 'Следующая страница' })
  const first = responseFor(
    page,
    path,
    'GET',
    (params) => params.get('metric_id') === metric,
  )
  await link.click()
  await expect(
    page.getByRole('heading', { name: 'Когорта точки' }),
  ).toBeVisible()
  const all = []
  let pending = first
  for (;;) {
    const payload = await successful(pending)
    expect(Array.isArray(payload.data)).toBe(true)
    expect(
      payload.data.every(
        ({ object, basis_deleted }) =>
          object?.kind === 'task' &&
          taskIds.allowed.has(object.id) &&
          !basis_deleted,
      ),
    ).toBe(true)
    const rows = page
      .getByRole('region', { name: 'Таблица объектов точки' })
      .getByRole('row')
    if (payload.data.length) {
      await expect(rows).toHaveCount(payload.data.length + 1)
      for (const item of payload.data) {
        const id = item.object.id
        await expect(
          rows.locator('a[href^="/tasks/' + id + '?"]').first(),
        ).toBeVisible()
      }
      const shown = payload.data.find(({ interval }) => interval?.from)
      if (!all.length && shown) {
        const row = rows.filter({
          has: page.locator('a[href^="/tasks/' + shown.object.id + '?"]'),
        })
        const toggle = row
          .getByRole('button', { name: /^Раскрыть основания:/u })
          .first()
        await toggle.click()
        const details = toggle.locator(
          'xpath=ancestor::tr/following-sibling::tr[1]',
        )
        await expect(
          details.getByRole('heading', { name: 'Интервал вклада' }),
        ).toBeVisible()
        await expect(
          details
            .locator(
              'time[datetime=' + JSON.stringify(shown.interval.from) + ']',
            )
            .first(),
        ).toBeVisible()
      }
    } else {
      await expect(rows).toHaveCount(0)
    }
    all.push(...payload.data)
    if (!payload.next_cursor) break
    const cursor = payload.next_cursor
    pending = responseFor(
      page,
      path,
      'GET',
      (params) => params.get('cursor') === cursor,
    )
    await next.click()
  }
  await expect(next).toBeDisabled()
  if (!limited) {
    const denominator = record.denominator ?? 'нет данных'
    await expect(
      page.getByText(new RegExp('Знаменатель: ' + denominator + '\\.', 'u')),
    ).toBeVisible()
  } else {
    await expect(
      page.getByText('Есть закрытые результаты.', { exact: true }).first(),
    ).toBeVisible()
  }
  const contributions = all.filter(({ role }) => inclusion(metric, role))
  if (record.cohort) {
    expect(
      [...new Set(contributions.map(({ object }) => object.id))].sort(),
    ).toEqual(record.cohort.map((id) => taskIds.byDataset[id]).sort())
    const expectedIntervals = record.intervals.map(
      ({ object_id, from, to, kind }) =>
        JSON.stringify([
          taskIds.byDataset[object_id],
          Date.parse(from),
          Date.parse(to),
          kind === 'bounded_cycle',
        ]),
    )
    expect(intervals(contributions, record)).toEqual(
      [...new Set(expectedIntervals)].sort(),
    )
  }
  return [...new Set(contributions.map(({ object }) => object.id))]
}
