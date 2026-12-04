import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { ApiClient } from '@/shared/api'
import { jsonResponse } from '../../../../test/fixtures'
import { taskDetail, taskPage } from '../../../../test/task-fixtures'
import { operationsLink } from '../model/operations'
import { ProjectEpics } from './project-epics'

afterEach(cleanup)

it('открывает эпик в выбранном проекте и догружает следующую страницу', async () => {
  const project = '0193a5b0-5555-7000-8000-000000000001'
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(jsonResponse({ ...taskPage, next_cursor: 'page-2' }))
    .mockResolvedValueOnce(
      jsonResponse({
        ...taskPage,
        data: [
          {
            ...taskDetail,
            id: '0193a5b0-f000-7000-8000-000000000003',
            key: 'CORE-18',
            title: 'Выплаты',
          },
        ],
      }),
    )
  render(
    <MemoryRouter>
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ProjectEpics
          api={new ApiClient(fetcher)}
          project={project}
          link={operationsLink(project)}
        />
      </QueryClientProvider>
    </MemoryRouter>,
  )
  expect(
    await screen.findByRole('link', { name: 'CORE-15 · Перенести отчёт' }),
  ).toHaveAttribute(
    'href',
    '/tasks/' + taskDetail.id + '?project_id=' + project,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Ещё эпики' }))
  expect(
    await screen.findByRole('link', { name: 'CORE-18 · Выплаты' }),
  ).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Ещё эпики' })).toBeNull()
  const urls = fetcher.mock.calls.map(
    ([url]) =>
      new URL(
        url instanceof Request ? url.url : url,
        'https://craftpulse.test',
      ),
  )
  expect(
    urls.map((url) => [
      url.searchParams.get('project_id'),
      url.searchParams.get('epics_only'),
      url.searchParams.get('cursor'),
    ]),
  ).toEqual([
    [project, 'true', null],
    [project, 'true', 'page-2'],
  ])
})
