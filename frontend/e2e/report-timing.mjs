import { expect } from '@playwright/test'
import {
  openReport,
  readPoint,
  pointButton,
  reportPath,
  responseFor,
  successful,
} from './report-points.mjs'

const operations = ['report', 'chart', 'passport', 'cohort']

export function summarize(samples) {
  const values = [...samples].sort((a, b) => a - b)
  return {
    count: values.length,
    p95_ms: values[Math.ceil(values.length * 0.95) - 1],
    max_ms: values.at(-1),
  }
}

async function elapsed(page, action) {
  const start = await page.evaluate(
    () => performance.timeOrigin + performance.now(),
  )
  await action()
  // Wait for the next paint so DOM visibility is reflected on screen.
  const stop = await page.evaluate(
    () =>
      new Promise((resolve) =>
        globalThis.requestAnimationFrame(() =>
          globalThis.requestAnimationFrame(() =>
            resolve(performance.timeOrigin + performance.now()),
          ),
        ),
      ),
  )
  return stop - start
}

function emptySamples() {
  return Object.fromEntries(operations.map((name) => [name, []]))
}

async function openScreens(samples, page, fixture, revisionId) {
  const url = reportPath(fixture, 'week', revisionId)
  const chart = page.getByRole('region', { name: 'Начало и завершение работы' })
  const pending = responseFor(
    page,
    '/teams/' + fixture.organization.team.id + '/report',
    'GET',
    (params) => params.get('revision_id') === revisionId,
  )
  samples.report.push(await elapsed(page, () => openReport(page, url)))
  const report = await successful(pending)
  const point = readPoint(report, fixture.livePoint)
  const button = await pointButton(page, fixture, fixture.livePoint, point)
  samples.chart.push(
    await elapsed(page, async () => {
      // Time a separate opening with the chart ready and in the viewport.
      await page.goto(url)
      await button.scrollIntoViewIfNeeded()
      await expect(button).toBeInViewport()
      await expect(chart.locator('.cp-series-chart__plot')).toBeVisible()
    }),
  )
  const link = page.getByRole('link', { name: 'Открыть когорту точки' })
  samples.passport.push(
    await elapsed(page, async () => {
      await button.click()
      await expect(link).toBeVisible()
      await expect(
        page.getByText(/^Число задач, впервые завершённых/u),
      ).toBeVisible()
      await expect(page.getByText(/n = /u).first()).toBeVisible()
    }),
  )
  samples.cohort.push(
    await elapsed(page, async () => {
      await link.click()
      await expect(
        page
          .getByRole('region', { name: 'Таблица объектов точки' })
          .getByRole('row')
          .nth(1),
      ).toBeVisible()
    }),
  )
}

export async function measureOpenings(
  info,
  page,
  coldPage,
  fixture,
  revisionId,
) {
  const samples = emptySamples()
  const cold = emptySamples()
  try {
    await openScreens(cold, coldPage, fixture, revisionId)
    await page.bringToFront()
    for (let i = 0; i < 25; i++)
      await openScreens(samples, page, fixture, revisionId)
  } finally {
    const distribution = Object.fromEntries(
      operations.map((name) => [name, summarize(samples[name])]),
    )
    const total = summarize(Object.values(samples).flat())
    await info.attach('browser-timing', {
      body: JSON.stringify({
        samples_ms: samples,
        cold_start_ms: cold,
        distribution,
        total,
      }),
      contentType: 'application/json',
    })
  }

  const values = Object.values(samples).flat()
  expect(values).toHaveLength(100)
  for (const series of [...Object.values(samples), values]) {
    expect(series.every((value) => Number.isFinite(value) && value >= 0)).toBe(
      true,
    )
    const { p95_ms, max_ms } = summarize(series)
    expect(p95_ms).toBeLessThanOrEqual(2000)
    expect(max_ms).toBeLessThanOrEqual(5000)
  }
}
