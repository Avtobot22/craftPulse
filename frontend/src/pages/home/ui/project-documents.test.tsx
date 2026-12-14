import { VisualMode } from '@/shared/lib/visual-mode'
import { Provider } from '@gravity-ui/uikit'
import { pasteCalendar } from '../../../../test/paste-calendar'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { ApiClient } from '@/shared/api'
import type { components } from '@/shared/api'
import { documentPage, service } from '../../../../test/documentation-fixtures'
import { jsonResponse } from '../../../../test/fixtures'
import { ProjectDocuments } from './project-documents'

const project = '0193a5b0-5555-7000-8000-000000000001'
const wikiURL =
  'https://wiki.example.test/wiki/pages/viewpage.action?pageId=3571713'

afterEach(cleanup)

function mount(
  data: components['schemas']['ProjectDocumentCatalog'],
  visual = false,
) {
  const fetcher = vi.fn<typeof fetch>(() => Promise.resolve(jsonResponse(data)))
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <Provider lang="ru">
      <MemoryRouter initialEntries={[`/?project_id=${project}&mr_id=ignored`]}>
        <QueryClientProvider client={client}>
          <VisualMode value={visual}>
            <ProjectDocuments api={new ApiClient(fetcher)} project={project} />
          </VisualMode>
        </QueryClientProvider>
      </MemoryRouter>
    </Provider>,
  )
  return fetcher
}

it('показывает документы проекта с исходниками, проверкой версии и каталогом сервиса', async () => {
  const git = documentPage.data[0]
  if (!git) throw new Error('Missing Git document fixture')
  const serviceContext = { service_id: service.id, service_name: service.name }
  const fetcher = mount({
    access_limited: false,
    access_notes: [],
    data: [
      { services: [serviceContext], document: git },
      {
        services: [serviceContext],
        document: {
          ...git,
          id: '0193a5b0-e5e5-7000-8000-000000000005',
          title: 'Расчёт доступной суммы возврата',
          doc_format: 'confluence',
          path: null,
          version_ref: '1',
          last_checked_at: null,
          open_violations: null,
          source_url: wikiURL,
        },
      },
    ],
  })
  expect(
    await screen.findByRole('link', {
      name: 'Расчёт доступной суммы возврата',
    }),
  ).toHaveAttribute('href', wikiURL)
  expect(
    screen.getByRole('link', { name: 'Руководство Billing' }),
  ).toHaveAttribute('href', git.source_url)
  expect(screen.getByRole('region', { name: 'Confluence' })).toHaveTextContent(
    'Billing',
  )
  expect(
    screen.getByRole('region', { name: 'Markdown в Git' }),
  ).toHaveTextContent('Billing')
  expect(screen.getByText(/замечаний 1/u)).toBeVisible()
  expect(screen.getByText('Нет результата проверки')).toBeVisible()
  const catalog = screen.getByRole('link', {
    name: 'Каталог сервиса «Billing»',
  })
  expect(catalog).toHaveAttribute(
    'href',
    `/documentation/services/${service.id}?project_id=${project}`,
  )
  expect(fetcher).toHaveBeenCalledWith(
    `/api/v1/projects/${project}/documents`,
    expect.objectContaining({ method: 'GET' }),
  )
})

it('показывает отсутствие доступных результатов и пометку ограничения', async () => {
  mount({
    data: [],
    access_limited: true,
    access_notes: [{ code: 'restricted_by_access' }],
  })
  expect(
    await screen.findByText('В проекте пока нет доступных документов.'),
  ).toBeVisible()
  expect(screen.getByText('Есть закрытые результаты.')).toBeVisible()
  expect(
    screen.getByRole('link', { name: /Все документы проекта/u }),
  ).toHaveAttribute('href', '/documentation/services?project_id=' + project)
  expect(
    screen.queryByRole('link', { name: /Каталог сервиса/u }),
  ).not.toBeInTheDocument()
})

it('открывает список документов из выбранной группы по текущим правам', async () => {
  const document = documentPage.data[0]
  if (!document) throw new Error('Expected Git document')
  const fetcher = mount({
    data: [
      {
        document,
        services: [{ service_id: service.id, service_name: 'Billing' }],
      },
    ],
    check_counts: [
      {
        doc_format: 'markdown',
        findings: 1,
        clear: 0,
        unchecked: 0,
        incomplete: 0,
      },
    ],
    access_limited: false,
    access_notes: [],
  })
  fireEvent.click(
    await screen.findByRole('button', {
      name: 'Markdown в Git, С замечаниями, 1',
    }),
  )
  const detail = await screen.findByRole('region', {
    name: 'Выбранные документы',
  })
  expect(
    await within(detail).findByRole('link', { name: document.title }),
  ).toHaveAttribute('href', document.source_url)
  const urls = fetcher.mock.calls.map(
    ([url]) =>
      new URL(
        url instanceof Request ? url.url : url,
        'https://craftpulse.test',
      ),
  )
  expect(
    urls.some(
      (url) =>
        url.searchParams.get('check_state') === 'findings' &&
        url.searchParams.get('doc_format') === 'markdown',
    ),
  ).toBe(true)
  fireEvent.click(
    within(detail).getByRole('button', { name: 'Закрыть список' }),
  )
  expect(
    screen.queryByRole('region', { name: 'Выбранные документы' }),
  ).toBeNull()
})

it('отбирает страницы по дате версии Confluence и показывает исходник', async () => {
  const basis = documentPage.data[0]
  if (!basis) throw new Error('Missing document fixture')
  const document = {
    ...basis,
    doc_format: 'confluence' as const,
    title: 'Договор API',
    version_ref: '7',
    source_updated_at: '2026-02-01T10:00:00Z',
    source_url: wikiURL,
  }
  const fetcher = mount({
    data: [
      {
        document,
        services: [{ service_id: service.id, service_name: 'Payments' }],
      },
    ],
    matched_count: 1,
    check_counts: [
      {
        doc_format: 'confluence',
        clear: 0,
        incomplete: 0,
        findings: 0,
        unchecked: 1,
      },
    ],
    access_limited: false,
    access_notes: [],
  })
  const review = await screen.findByRole('region', {
    name: 'Ревью страниц Confluence',
  })
  pasteCalendar(
    within(review).getByLabelText('Последнее изменение до'),
    '01.03.2026',
  )
  fireEvent.click(
    within(review).getByRole('button', { name: 'Показать страницы' }),
  )
  expect(
    await within(review).findByRole('link', { name: 'Договор API' }),
  ).toHaveAttribute('href', wikiURL)
  expect(within(review).getByText(/версия 7 от/u)).toBeVisible()
  expect(within(review).getByText('Подходящих документов: 1')).toBeVisible()
  expect(
    fetcher.mock.calls.some(([input]) => {
      const params = new URL(
        input instanceof Request ? input.url : input,
        'https://craftpulse.test',
      ).searchParams
      return (
        params.get('modified_before') === '2026-03-01T00:00:00Z' &&
        params.get('doc_format') === 'confluence'
      )
    }),
  ).toBe(true)
})

it('показывает путь к доступу, когда выборка Confluence ограничена', async () => {
  mount({
    data: [],
    matched_count: 0,
    check_counts: [],
    access_limited: true,
    access_notes: [{ code: 'restricted_by_access' }],
  })
  fireEvent.click(
    await screen.findByRole('button', { name: 'Показать страницы' }),
  )
  expect(
    await screen.findByRole('link', {
      name: 'Проверить подключение учётной записи Confluence',
    }),
  ).toHaveAttribute('href', '/source-links')
})

it('разделяет даты версий и проверок и раскрывает структуру по сервисам', async () => {
  const git = documentPage.data[0]
  if (!git) throw new Error('Missing Git document fixture')
  const recent = new Date(Date.now() - 86400000).toISOString()
  mount(
    {
      access_limited: false,
      access_notes: [],
      data: [
        {
          services: [{ service_id: service.id, service_name: service.name }],
          document: { ...git, last_checked_at: recent },
        },
        {
          services: [],
          document: {
            ...git,
            id: '0193a5b0-e5e5-7000-8000-000000000005',
            doc_format: 'confluence',
            title: 'План',
            path: null,
            source_url: wikiURL,
            source_updated_at: recent,
            last_checked_at: null,
            open_violations: null,
          },
        },
      ],
      check_counts: [
        {
          doc_format: 'confluence',
          unchecked: 1,
          incomplete: 0,
          clear: 0,
          findings: 0,
        },
        {
          doc_format: 'markdown',
          unchecked: 0,
          incomplete: 0,
          clear: 0,
          findings: 1,
        },
      ],
    },
    true,
  )
  const news = within(
    await screen.findByRole('region', {
      name: 'Последние события документации',
    }),
  )
  expect(news.getByText('План')).toBeVisible()
  expect(news.queryByText('Руководство Billing')).toBeNull()
  fireEvent.click(news.getByText('Последние проверки'))
  expect(news.getByText('Руководство Billing')).toBeVisible()
  expect(news.queryByText('План')).toBeNull()
  fireEvent.click(screen.getByText('Billing'))
  expect(screen.getByText(/Каталог сервиса «Billing»/u)).toBeVisible()
  expect(screen.getByText('0 из 2')).toBeVisible()
})
