import { expect } from '@playwright/test'
import { responseFor, successful } from './report-points.mjs'

const confirm = (page) =>
  page
    .getByRole('dialog')
    .getByRole('button', { name: 'Подтвердить', exact: true })
const post = (page, fixture, name) =>
  responseFor(
    page,
    '/teams/' + fixture.organization.team.id + '/' + name,
    'POST',
  )

export async function configureMapping(page, fixture) {
  await page.goto(
    '/settings/process?' +
      new URLSearchParams({ team_id: fixture.organization.team.id }),
  )
  await page.getByLabel('Часовой пояс календаря (IANA)').fill('UTC')
  for (const name of ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'])
    await page
      .getByRole('checkbox', { name, exact: true })
      .setChecked(name !== 'Сб' && name !== 'Вс')
  await page.getByLabel('Начало рабочего дня').fill('09:00')
  await page.getByLabel('Конец рабочего дня').fill('18:00')
  await page
    .getByRole('button', { name: 'Подтвердить календарь', exact: true })
    .click()
  const calendar = post(page, fixture, 'calendar-versions')
  await confirm(page).click()
  const { version_no: version } = await successful(calendar, 201)
  await expect(
    page.getByText('Календарь подтверждён', { exact: true }),
  ).toBeVisible()
  await page
    .getByLabel('Версия рабочего календаря')
    .selectOption(String(version))

  // The stand fixture contains the translated native field and option IDs.
  for (const { group, add, label, value, kind } of fixture.scenario.mapping) {
    const scope = group
      ? page.getByRole('group', { name: group, exact: true })
      : page
    if (add) await scope.getByRole('button', { name: add, exact: true }).click()
    const control = scope.getByLabel(label, { exact: true })
    if (kind === 'select') await control.selectOption(String(value))
    else if (kind === 'check') await control.setChecked(value)
    else await control.fill(String(value))
  }
  const preview = post(page, fixture, 'mapping-previews')
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
  const { tasks } = await successful(preview)
  const table = page.getByRole('table', { name: 'Задачи предпросмотра' })
  await expect(table.getByRole('row')).toHaveCount(11)
  const displayed = tasks.slice(0, 10)
  const bound = new Set(Object.values(fixture.taskIds))
  expect(new Set(displayed.map(({ task }) => task.id)).size).toBe(10)
  expect(displayed.every(({ task }) => bound.has(task.id))).toBe(true)
  await expect(table.getByRole('rowheader')).toHaveText(
    tasks
      .slice(0, 10)
      .map(
        ({ task }) =>
          new RegExp(
            (task.display_key ?? task.title ?? task.id).replace(
              /[.*+?^${}()|[\]\\]/gu,
              '\\$&',
            ),
            'u',
          ),
      ),
  )

  await page
    .getByRole('button', { name: 'Подтвердить соответствие', exact: true })
    .click()
  const mapping = post(page, fixture, 'mapping-versions')
  await confirm(page).click()
  expect((await successful(mapping, 201)).calendar_version_no).toBe(version)
  await expect(
    page.getByText('Соответствие подтверждено', { exact: true }),
  ).toBeVisible()
}

function targetUrl(fixture, target) {
  return (
    '/settings/targets?' +
    new URLSearchParams({
      team_id: fixture.organization.team.id,
      task_type: target.task_type,
      size_label: target.size_label,
      ...fixture.manifest.period,
    })
  )
}

async function draftTarget(page, seconds) {
  await page
    .getByLabel('Сутки', { exact: true })
    .fill(String(Math.floor(seconds / 86400)))
  await page
    .getByLabel('Часы', { exact: true })
    .fill(String((seconds % 86400) / 3600))
  await page.getByLabel('Основание', { exact: true }).selectOption('manual')
  await page
    .getByRole('button', { name: 'Сохранить срок', exact: true })
    .click()
}

async function expectTarget(page, pending, target) {
  const result = await successful(pending, 201)
  expect(result.version_no).toBe(target.version_no)
  expect(result.duration_seconds).toBe(target.duration_seconds)
  await expect(
    page.getByRole('rowheader', {
      name: 'v' + target.version_no + ' (действует)',
    }),
  ).toBeVisible()
}

export async function firstTargets(page, fixture) {
  for (const target of fixture.settings.targets.filter(
    ({ version_no }) => version_no === 1,
  )) {
    await page.goto(targetUrl(fixture, target))
    await draftTarget(page, target.duration_seconds)
    const pending = post(page, fixture, 'target-versions')
    await confirm(page).click()
    await expectTarget(page, pending, target)
  }
}

export async function targetConflict(page, other, fixture) {
  const targets = fixture.settings.targets.filter(
    ({ version_no }) => version_no === 2,
  )
  expect(targets).toHaveLength(1)
  const target = targets[0]
  const url = targetUrl(fixture, target)
  await other.goto(url)
  await expect(
    other.getByRole('rowheader', { name: 'v1 (действует)' }),
  ).toBeVisible()
  await draftTarget(other, target.duration_seconds + 86400)
  await page.goto(url)
  await draftTarget(page, target.duration_seconds)
  const current = post(page, fixture, 'target-versions')
  await confirm(page).click()
  await expectTarget(page, current, target)
  await expect(
    page.getByRole('rowheader', { name: 'v1', exact: true }),
  ).toBeVisible()

  const conflict = post(other, fixture, 'target-versions')
  await confirm(other).click()
  expect((await conflict).status()).toBe(412)
  await expect(other.getByRole('dialog').getByText(/^Было: /u)).toBeVisible()
  await expect(confirm(other)).toBeEnabled()
  await other
    .getByRole('dialog')
    .getByRole('button', { name: 'Отмена', exact: true })
    .click()
  await expect(
    other.getByRole('rowheader', { name: 'v2 (действует)' }),
  ).toBeVisible()
}
