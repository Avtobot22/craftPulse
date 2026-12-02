import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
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

function mount(data: components['schemas']['ProjectDocumentCatalog']) {
  const fetcher = vi.fn<typeof fetch>(() => Promise.resolve(jsonResponse(data)))
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <MemoryRouter initialEntries={[`/?project_id=${project}&mr_id=ignored`]}>
      <QueryClientProvider client={client}>
        <ProjectDocuments api={new ApiClient(fetcher)} project={project} />
      </QueryClientProvider>
    </MemoryRouter>,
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
      { ...serviceContext, document: git },
      {
        ...serviceContext,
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
  expect(screen.getByText('Confluence · Billing')).toBeVisible()
  expect(screen.getByText('Git · Markdown · Billing')).toBeVisible()
  expect(screen.getByText(/Замечания: 1/u)).toBeVisible()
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
    await screen.findByText('Доступных документов в корнях проекта пока нет.'),
  ).toBeVisible()
  expect(screen.getByText('Есть закрытые результаты.')).toBeVisible()
  expect(screen.queryByRole('link')).not.toBeInTheDocument()
})
