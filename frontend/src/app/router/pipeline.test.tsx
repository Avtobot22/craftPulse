import { openRecords } from '../../../test/open-records'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { createBrowserRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { afterEach, expect, it, vi } from 'vitest'
import type { components } from '@/shared/api'
import {
  currentUser,
  jsonResponse,
  problemResponse,
  teams,
} from '../../../test/fixtures'
import {
  executionRows,
  emptyAttempts,
  jobKey,
  linux,
  noReports,
  pipelineId,
  v28,
  v28Attempts,
  windows,
} from '../../../test/pipeline-fixtures'
import { mergeRequest } from '../../../test/task-changes-fixtures'
import { AppProviders } from '../initialization/app-providers'
import { createAppRuntime } from '../initialization/runtime'
import { createAppRoutes } from './routes'

type Schema = components['schemas']
const path = `/pipelines/${pipelineId}`
const job = `${path}/jobs/${encodeURIComponent(jobKey)}`
const originalUrl = window.location.href
const originalState: unknown = window.history.state
const apiPath = `/api/v1${path}`
const cleanups: (() => void)[] = []

function mount({
  initial = path,
  pipeline = v28,
  request = mergeRequest,
  actions = ['session.read', 'ci.read', 'mr.read'],
  attempts = () => jsonResponse(v28Attempts),
  executions = (params) => {
    const outcome = params.get('outcome')
    return jsonResponse({
      data: outcome
        ? executionRows.filter((row) => row.outcome === outcome)
        : executionRows,
      next_cursor: null,
    } satisfies Schema['TestExecutionPage'])
  },
}: {
  initial?: string
  pipeline?: Schema['Pipeline']
  request?: Schema['MergeRequest']
  actions?: string[]
  attempts?: (params: URLSearchParams) => Response
  executions?: (params: URLSearchParams) => Response
} = {}) {
  const fetcher = vi.fn<typeof fetch>().mockImplementation((input) => {
    if (typeof input !== 'string') throw new Error('Expected a request URL')
    const url = new URL(input, 'https://craftpulse.test')
    switch (url.pathname) {
      case '/api/v1/me':
        return Promise.resolve(
          jsonResponse({
            ...currentUser,
            actions,
          }),
        )
      case '/api/v1/teams':
        return Promise.resolve(jsonResponse(teams))
      case apiPath:
        return Promise.resolve(jsonResponse(pipeline))
      case apiPath + '/attempts':
        return Promise.resolve(attempts(url.searchParams))
      case apiPath + '/test-executions':
        return Promise.resolve(executions(url.searchParams))
      case `/api/v1/merge-requests/${mergeRequest.id}`:
        return Promise.resolve(jsonResponse(request))
      case `/api/v1/merge-requests/${mergeRequest.id}/summary`:
        return Promise.resolve(problemResponse('not_found', 404))
      default:
        throw new Error(`Unexpected request: ${url.pathname}`)
    }
  })
  vi.spyOn(window, 'scrollTo').mockReturnValue(undefined)
  window.history.replaceState(null, '', initial)
  const runtime = createAppRuntime(fetcher)
  const router = createBrowserRouter(createAppRoutes(runtime))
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
  return { router, fetcher }
}

afterEach(() => {
  for (const clean of cleanups.splice(0)) clean()
  window.history.replaceState(originalState, '', originalUrl)
  localStorage.clear()
})

// jsdom does not synthesize a click on Enter. Dispatch its keyboard click
// after moving focus to the control.
function activateFromKeyboard(control: HTMLElement) {
  control.focus()
  expect(control).toHaveFocus()
  fireEvent.keyDown(control, { key: 'Enter' })
  fireEvent.click(control, { detail: 0 })
  fireEvent.keyUp(control, { key: 'Enter' })
}

async function jobFor(config: string) {
  await openRecords('Таблица заданий')
  const table = await screen.findByRole('table', { name: 'Задания CI' })
  const row = within(table).getByText(config).closest('tr')
  if (!row) throw new Error('Expected a matrix job row')
  return { row, link: within(row).getByRole('link', { name: jobKey }) }
}

function showTechnicalValue(value: HTMLElement, label: string) {
  expect(value).not.toBeVisible()
  const details = value.closest('details')
  if (!details) throw new Error('Expected technical information disclosure')
  fireEvent.click(within(details).getByText(label))
  expect(value).toBeVisible()
}

it('показывает V-28 с расходом 130 с, повтором 30 с и отдельными исходами matrix', async () => {
  mount()
  const failedJob = await jobFor(linux)
  const parallelJob = await jobFor(windows)
  expect(
    screen.getByText('Известные попытки').nextElementSibling,
  ).toHaveTextContent('3')
  expect(
    screen.getByText('Общий расход CI').nextElementSibling,
  ).toHaveTextContent(/^130 с$/u)
  expect(
    screen.getByText('Время повторов').nextElementSibling,
  ).toHaveTextContent(/^30 с$/u)
  expect(
    screen.getByText('Статус в источнике').nextElementSibling,
  ).toHaveTextContent('passed')
  fireEvent.click(
    screen.getByText('Технические сведения', { selector: 'summary' }),
  )
  showTechnicalValue(screen.getByText(v28.sha), `SHA ${v28.sha.slice(0, 12)}`)
  expect(
    await screen.findByRole('link', { name: '!42 · Перенос отчёта' }),
  ).toHaveAttribute(
    'href',
    `/merge-requests/${v28.merge_request_id ?? ''}/summary?head_sha=${v28.sha}`,
  )
  showTechnicalValue(screen.getByText(mergeRequest.id), 'ID связанного MR')
  expect(
    screen.getByRole('link', { name: 'Открыть запуск в источнике' }),
  ).toHaveAttribute('href', v28.source_url)
  expect(
    screen.getByText('Первый исход запуска').nextElementSibling,
  ).toHaveTextContent('Сбой')
  expect(within(failedJob.row).getAllByRole('cell').slice(0, 2)).toEqual([
    expect.toHaveTextContent('Сбой'),
    expect.toHaveTextContent('Успешно'),
  ])
  expect(
    within(failedJob.row).getByText('Сбой → успех после повтора'),
  ).toBeVisible()
  expect(within(failedJob.row).getByText('linux-medium')).toBeVisible()
  expect(within(parallelJob.row).getAllByRole('cell').slice(0, 2)).toEqual([
    expect.toHaveTextContent('Успешно'),
    expect.toHaveTextContent('Успешно'),
  ])
  expect(
    within(parallelJob.row).queryByText('Сбой → успех после повтора'),
  ).not.toBeInTheDocument()
})

it('отличает время до старта GitHub от измеренной очереди', async () => {
  const data = v28Attempts.data.map((attempt) => ({
    ...attempt,
    start_delay_seconds: 24,
  }))
  mount({ attempts: () => jsonResponse({ ...v28Attempts, data }) })
  const job = await jobFor(linux)
  expect(within(job.row).getByText('До старта 24 с')).toBeVisible()
})

it('показывает измеренную очередь отдельно от исполнения и неизвестного значения', async () => {
  const data = v28Attempts.data.map((attempt) =>
    attempt.config_fingerprint === linux
      ? {
          ...attempt,
          queued_duration_seconds: attempt.attempt_no === 1 ? 93.25 : 0,
        }
      : attempt,
  )
  mount({ attempts: () => jsonResponse({ ...v28Attempts, data }) })
  const measured = await jobFor(linux)
  const unavailable = await jobFor(windows)
  expect(within(measured.row).getByText('30 с')).toBeVisible()
  expect(within(measured.row).getByText('0 с')).toBeVisible()
  expect(within(unavailable.row).getByText('Очередь неизвестна')).toBeVisible()
  fireEvent.click(measured.link)
  await openRecords('Таблица попыток и интервалов')
  const table = await screen.findByRole('table', { name: 'Попытки задания' })
  expect(
    within(table).getByRole('columnheader', { name: 'Очередь' }),
  ).toBeVisible()
  expect(within(table).getByText('93.25 с')).toBeVisible()
})

it('показывает ссылку на квитанцию архивного запуска', async () => {
  const receiptId = '0193a5b0-5858-7000-8000-000000000001'
  mount({
    pipeline: { ...v28, source_url: null, import_receipt_id: receiptId },
  })

  expect(
    await screen.findByRole('link', { name: 'Квитанция импорта запуска' }),
  ).toHaveAttribute('href', `/settings/receipts/${receiptId}`)
})

it('показывает квитанцию архивного MR до расчёта сводки', async () => {
  const receiptId = '0193a5b0-5858-7000-8000-000000000002'
  mount({
    initial: `/merge-requests/${mergeRequest.id}/summary?head_sha=${mergeRequest.head_sha}`,
    request: {
      ...mergeRequest,
      iid: null,
      source_url: null,
      import_receipt_id: receiptId,
      links: [
        {
          id: '0193a5b0-c0c0-7000-8000-000000000004',
          from_object_id: mergeRequest.id,
          link_type: 'mr_run',
          method: 'source_explicit',
          status: 'confirmed',
          decided_at: null,
          to: {
            id: pipelineId,
            kind: 'pipeline',
            display_key: '#year-run-1',
            title: null,
            source_url: null,
          },
        },
      ],
    },
  })

  expect(
    await screen.findByRole('link', { name: 'Квитанция импорта MR' }),
  ).toHaveAttribute('href', `/settings/receipts/${receiptId}`)
  fireEvent.click(
    screen.getByRole('link', { name: 'Результаты сборки #year-run-1' }),
  )
  expect(
    await screen.findByRole('heading', { name: 'Выполнения тестов' }),
  ).toBeInTheDocument()
})

const childPipelineId = '0193a5b0-d1d1-7000-8000-000000000002'

it('разделяет одноимённые задания родительского и дочернего pipeline при переходе к попыткам', async () => {
  const search = '?org_slug=example&test_outcome=failed'
  const data = v28Attempts.data
    .filter(({ attempt_no }) => attempt_no === 1)
    .map((attempt) => ({
      ...attempt,
      pipeline_id:
        attempt.config_fingerprint === linux ? pipelineId : childPipelineId,
      config_fingerprint: linux,
    }))
  mount({
    initial: path + search,
    pipeline: { ...v28, attempts_total: 2, retried_jobs: 0 },
    attempts: () =>
      jsonResponse({
        ...v28Attempts,
        data,
        usage_seconds: { ...v28Attempts.usage_seconds, value: 100, n: 2 },
      } satisfies Schema['AttemptPage']),
  })

  for (const { origin, outcome, usage } of [
    { origin: 'Основная сборка', outcome: 'Сбой', usage: '60 с' },
    { origin: 'Дочерняя сборка', outcome: 'Успешно', usage: '40 с' },
  ]) {
    await openRecords('Таблица заданий')
    const jobs = await screen.findByRole('table', { name: 'Задания CI' })
    expect(within(jobs).getAllByRole('rowheader')).toHaveLength(2)
    expect(within(jobs).getByText(childPipelineId)).not.toBeVisible()
    const row = within(jobs).getByText(origin).closest('tr')
    if (!row) throw new Error('Expected a job row')
    expect(within(row).getAllByText(outcome)).toHaveLength(2)
    expect(
      within(row).queryByText('Сбой → успех после повтора'),
    ).not.toBeInTheDocument()
    activateFromKeyboard(within(row).getByRole('link', { name: jobKey }))

    await openRecords('Таблица попыток и интервалов')
    const table = await screen.findByRole('table', { name: 'Попытки задания' })
    expect(within(table).getAllByRole('rowheader')).toHaveLength(1)
    expect(within(table).getByText(outcome)).toBeVisible()
    expect(
      screen.getByText('Расход задания').nextElementSibling?.textContent,
    ).toBe(usage)

    activateFromKeyboard(screen.getByRole('button', { name: 'Назад к сборке' }))
    await waitFor(() => {
      const returnedRow = screen.getByText(origin).closest('tr')
      if (!returnedRow) throw new Error('Expected a job row on return')
      expect(
        within(returnedRow).getByRole('link', { name: jobKey }),
      ).toBeVisible()
    })
    expect(window.location.search).toBe(search)
  }
})

it.each([
  ['V-28', v28, linux, 'failed'],
  [
    'pipeline без отчётов',
    { ...noReports, attempts_total: 3, retried_jobs: 1 },
    windows,
    '',
  ],
] as const)(
  'открывает попытки выбранной конфигурации и возвращается к сборке для %s',
  async (_, pipeline, config, outcome) => {
    const search = outcome
      ? `?org_slug=example&test_outcome=${outcome}`
      : '?org_slug=example'
    const { router } = mount({ initial: path + search, pipeline })
    const { link } = await jobFor(config)
    activateFromKeyboard(link)

    const title = await screen.findByRole('heading', {
      level: 1,
      name: 'Попытки задания CI',
    })
    expect(title).toBeVisible()
    expect(
      router.state.location.pathname.split('/').map(decodeURIComponent),
    ).toEqual(['', 'pipelines', pipelineId, 'jobs', jobKey])
    expect(
      new URLSearchParams(router.state.location.search).get(
        'config_fingerprint',
      ),
    ).toBe(config)
    await openRecords('Таблица попыток и интервалов')
    const table = await screen.findByRole('table', { name: 'Попытки задания' })
    showTechnicalValue(screen.getByText(config), 'Отпечаток конфигурации')
    expect(
      screen.queryByText(config === linux ? windows : linux),
    ).not.toBeInTheDocument()
    expect(
      within(table)
        .getAllByRole('rowheader')
        .map(({ textContent }) => textContent),
    ).toEqual(config === linux ? ['№ 1', '№ 2'] : ['№ 1'])
    if (config === linux) {
      expect(within(table).getByText('Причина неизвестна')).toBeVisible()
      expect(within(table).getAllByText('linux-medium')).toHaveLength(2)
      expect(
        screen.getByText('Расход задания').nextElementSibling,
      ).toHaveTextContent('90 с')
    }

    activateFromKeyboard(screen.getByRole('button', { name: 'Назад к сборке' }))
    const returned = await jobFor(config)
    await waitFor(() => {
      expect(returned.link).toBeVisible()
    })
    expect(router.state.location.search).toBe(search)
    if (outcome)
      expect(
        screen.getByRole('combobox', { name: 'Исход теста' }),
      ).toHaveTextContent('Упали')
  },
)

it('не подставляет процент и нули вместо отсутствующих JUnit и покрытия', async () => {
  const { fetcher } = mount({ pipeline: noReports })
  await screen.findByText('Покрытие строк')
  expect(screen.getAllByText('Не измерено')).toHaveLength(2)
  expect(
    screen.getByText('Сведений об отчёте JUnit для этого запуска нет.'),
  ).toBeVisible()
  expect(screen.queryByText('Прошли')).not.toBeInTheDocument()
  expect(
    screen.queryByText('Доля успешных без пропущенных'),
  ).not.toBeInTheDocument()
  expect(
    fetcher.mock.calls.some(
      ([url]) => typeof url === 'string' && url.includes('/test-executions'),
    ),
  ).toBe(false)
})

it('показывает состояние I19 и измеряет строки и ветви отдельно', async () => {
  mount()
  expect(
    (await screen.findByText('Уникальные тесты')).nextElementSibling,
  ).toHaveTextContent('4')
  expect(screen.getByText('Выполнения').nextElementSibling).toHaveTextContent(
    '5',
  )
  expect(
    screen.getByText('Ошибки', { selector: 'dt' }).nextElementSibling,
  ).toHaveTextContent('1')
  expect(
    screen.getByText('Пропущены', { selector: 'dt' }).nextElementSibling,
  ).toHaveTextContent('1')
  expect(
    screen.getByText('Доля успешных без пропущенных').nextElementSibling,
  ).toHaveTextContent(/50\s*%/u)
  expect(
    screen.getByText('Покрытие строк').nextElementSibling,
  ).toHaveTextContent(/50\s*%/u)
  expect(
    screen.getByText('Покрытие ветвей').nextElementSibling,
  ).toHaveTextContent(/25\s*%/u)
  for (const [label, coverage] of [
    ['Покрытие строк', '2 из 4'],
    ['Покрытие ветвей', '1 из 4'],
  ] as const) {
    const value = screen.getByText(label).nextElementSibling
    if (!value) throw new Error(label)
    const details = within(value as HTMLElement)
    fireEvent.click(details.getByText('Расчёт'))
    expect(details.getByText('Охват').nextElementSibling).toHaveTextContent(
      coverage,
    )
    expect(details.getByText(coverage)).toBeVisible()
  }
  expect(
    screen.getByText('Длительность запуска').nextElementSibling,
  ).toHaveTextContent('660 с')
})

it('показывает пропущенный отчёт, повреждённый JUnit и разрешённое падение при успехе', async () => {
  mount({
    pipeline: {
      ...noReports,
      attempts_total: 1,
      allowed_failures: 1,
      reports: [
        { analysis_kind: 'junit', state: 'malformed' },
        { analysis_kind: 'coverage', state: 'missing' },
        { analysis_kind: 'code', state: 'partial' },
      ],
      tests: { ...noReports.tests, state: 'UNKNOWN' },
    },
    attempts: () =>
      jsonResponse({
        ...v28Attempts,
        data: v28Attempts.data
          .filter(({ outcome }) => outcome === 'failed')
          .map((attempt) => ({
            ...attempt,
            allow_failure: true,
            failure_kind: 'runner_system_failure',
            duration_seconds: null,
          })),
      } satisfies Schema['AttemptPage']),
  })
  const { row } = await jobFor(linux)
  expect(
    screen.getByText('Разрешённые падения').nextElementSibling,
  ).toHaveTextContent('1')
  expect(within(row).getByText('Разрешённое падение')).toBeVisible()
  expect(within(row).getByText('Сбой раннера')).toBeVisible()
  expect(within(row).getByText('Нет данных')).toBeVisible()
  expect(
    within(row).getByRole('link', { name: 'Попытка № 1' }),
  ).toHaveAttribute('href', 'https://gitlab.example/core/-/jobs/99101')
  expect(
    screen.getByText('Отчёт о тестах JUnit').nextElementSibling,
  ).toHaveTextContent('повреждён')
  expect(screen.getByText('Отчёт JUnit не удалось прочитать.')).toBeVisible()
  expect(
    screen.getByText('Покрытие тестами').nextElementSibling,
  ).toHaveTextContent('Не получен')
  expect(screen.getByText('Анализ кода').nextElementSibling).toHaveTextContent(
    'Частичный',
  )
  expect(
    screen.queryByText('Доля успешных без пропущенных'),
  ).not.toBeInTheDocument()
  expect(screen.getAllByText('Успешно')).toHaveLength(1)
})

it('показывает нижнюю границу при усечённой истории на обоих экранах', async () => {
  mount({
    pipeline: { ...v28, attempt_history: 'truncated' },
    attempts: () =>
      jsonResponse({
        ...v28Attempts,
        usage_seconds: {
          ...v28Attempts.usage_seconds,
          state: 'BOUNDED',
          value: null,
          bound: { kind: 'lower', value: 130 },
          reason_code: 'history_incomplete',
        },
      } satisfies Schema['AttemptPage']),
  })
  const { link } = await jobFor(linux)
  fireEvent.click(
    screen.getByText('Статистика попыток', { selector: 'summary' }),
  )
  expect(screen.getByText('Известны не все повторы')).toBeVisible()
  expect(
    screen.getByText('Общий расход CI').nextElementSibling,
  ).toHaveTextContent('Не менее 130 с')
  expect(
    screen.getByRole('columnheader', { name: 'Последний известный исход' }),
  ).toBeVisible()
  fireEvent.click(link)
  expect(
    (await screen.findByText('Расход задания')).nextElementSibling,
  ).toHaveTextContent('Не менее 90 с')
  expect(
    screen.getByText('Время повторов').nextElementSibling,
  ).toHaveTextContent('Не менее 30 с')
})

it('сохраняет два выполнения одного теста и применяет фильтр на API', async () => {
  const { fetcher } = mount()
  await openRecords('Таблица выполнений')
  const table = await screen.findByRole('table', { name: 'Выполнения тестов' })
  expect(
    within(table).getAllByRole('rowheader', { name: 'billing.TestExport/csv' }),
  ).toHaveLength(2)
  showTechnicalValue(within(table).getByText(linux), 'Отпечаток конфигурации')
  expect(within(table).getByText(windows)).not.toBeVisible()
  expect(within(table).getByText('linux-medium')).toBeVisible()
  expect(within(table).getAllByText('1840 мс')).toHaveLength(2)
  activateFromKeyboard(
    screen.getByRole('link', { name: 'Перейти к выполнениям тестов' }),
  )
  expect(
    screen.getByRole('heading', { name: 'Выполнения тестов' }),
  ).toBeVisible()
  activateFromKeyboard(screen.getByRole('link', { name: 'Показать упавшие' }))
  expect(
    screen.getByRole('combobox', { name: 'Исход теста' }),
  ).toHaveTextContent('Упали')
  await openRecords('Таблица выполнений')
  const filtered = await screen.findByRole('table', {
    name: 'Выполнения тестов',
  })
  expect(within(filtered).getAllByRole('rowheader')).toHaveLength(1)
  expect(within(filtered).queryByText(windows)).not.toBeInTheDocument()
  expect(fetcher.mock.calls.map(([url]) => url)).toContain(
    apiPath + '/test-executions?limit=100&outcome=failed',
  )
})

it('не открывает сведения MR без прав и оставляет полный ID попытки только в диагностике', async () => {
  const { fetcher } = mount({
    actions: ['session.read', 'ci.read'],
    attempts: () => jsonResponse(emptyAttempts),
  })
  expect(await screen.findByText('Связанный MR недоступен')).toBeVisible()
  expect(screen.queryByText(mergeRequest.id)).not.toBeInTheDocument()
  expect(fetcher.mock.calls.map(([url]) => url)).not.toContain(
    `/api/v1/merge-requests/${mergeRequest.id}`,
  )
  await openRecords('Таблица выполнений')
  const table = await screen.findByRole('table', { name: 'Выполнения тестов' })
  expect(
    within(table).getAllByText('Сведения о попытке недоступны'),
  ).toHaveLength(2)
  const attempt = executionRows[0]?.attempt_id
  if (!attempt) throw new Error('Expected an identified report execution')
  showTechnicalValue(within(table).getByText(attempt), 'ID попытки')
})

it('догружает попытки по курсору после сбоя и сохраняет уже показанные строки', async () => {
  let failNext = true
  mount({
    initial: `${job}?config_fingerprint=${linux}&job_pipeline_id=${pipelineId}&test_outcome=failed`,
    attempts: (params) => {
      if (!params.has('cursor'))
        return jsonResponse({
          ...v28Attempts,
          data: v28Attempts.data.slice(0, 1),
          next_cursor: 'next+1',
        })
      if (failNext) {
        failNext = false
        return problemResponse('internal_error', 500)
      }
      return jsonResponse({ ...v28Attempts, data: v28Attempts.data.slice(1) })
    },
  })
  const table = await screen.findByRole('table', { name: 'Попытки задания' })
  expect(within(table).getAllByRole('rowheader')).toHaveLength(1)
  expect(
    screen.getByText('Расход задания').nextElementSibling,
  ).toHaveTextContent('Не менее 30 с')
  fireEvent.click(screen.getByRole('button', { name: 'Загрузить ещё попытки' }))
  const retry = await screen.findByRole('button', { name: 'Повторить' })
  expect(within(table).getAllByRole('rowheader')).toHaveLength(1)
  fireEvent.click(retry)
  await waitFor(() => {
    expect(within(table).getAllByRole('rowheader')).toHaveLength(2)
  })
  expect(
    screen.getByText('Расход задания').nextElementSibling,
  ).toHaveTextContent(/^90 с$/u)
  expect(screen.queryByText('Назад к сборке')).not.toBeInTheDocument()
})

it('открывает только тесты отмеченного требования и снимает фильтр', async () => {
  const calls: (string | null)[] = []
  mount({
    initial: path + '?requirement=PAY-42#test-executions',
    executions: (params) => {
      const key = params.get('requirement')
      calls.push(key)
      return jsonResponse({
        data: key
          ? [{ ...executionRows[0], requirement_keys: ['PAY-42'] }]
          : executionRows,
        next_cursor: null,
      })
    },
  })
  await openRecords('Таблица выполнений')
  expect(
    await screen.findByRole('button', {
      name: 'Выполнения для требования PAY-42',
    }),
  ).toBeVisible()
  expect(calls).toContain('PAY-42')
  fireEvent.click(screen.getByRole('button', { name: 'Все требования' }))
  await waitFor(() => {
    expect(calls).toContain(null)
  })
})
