import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { ApiClient } from '@/shared/api'
import { jsonResponse } from '../../../../test/fixtures'
import { epicTask, epicSubtaskId } from '../../../../test/epic-fixtures'
import { taskDetail, taskPage } from '../../../../test/task-fixtures'
import { ProjectEpics } from './project-epics'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('открывает эпик в выбранном проекте и догружает следующую страницу при прокрутке', async () => {
  let scrolledToEnd: (() => void) | undefined
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(
        onIntersection: (items: { isIntersecting: boolean }[]) => void,
      ) {
        scrolledToEnd = () => {
          onIntersection([{ isIntersecting: true }])
        }
      }

      observe() {
        // The test controls when the sentinel enters the viewport.
      }

      disconnect() {
        // No DOM observer was registered.
      }
    },
  )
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
        <ProjectEpics api={new ApiClient(fetcher)} project={project} />
      </QueryClientProvider>
    </MemoryRouter>,
  )
  expect(
    await screen.findByRole('link', { name: 'CORE-15 · Перенести отчёт' }),
  ).toHaveAttribute(
    'href',
    '/tasks/' + taskDetail.id + '?project_id=' + project,
  )
  expect(screen.queryByRole('button', { name: 'Ещё эпики' })).toBeNull()
  expect(scrolledToEnd).toBeDefined()
  act(() => {
    scrolledToEnd?.()
  })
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

it('запрашивает состав только при раскрытии и показывает связи с подзадачами', async () => {
  const project = '0193a5b0-5555-7000-8000-000000000001'
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(jsonResponse({ ...taskPage, data: [epicTask] }))
    .mockResolvedValueOnce(jsonResponse(epicTask))
  render(
    <MemoryRouter>
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <ProjectEpics api={new ApiClient(fetcher)} project={project} />
      </QueryClientProvider>
    </MemoryRouter>,
  )
  const expand = await screen.findByRole('button', {
    name: /Раскрыть состав: PAY-50/u,
  })
  expect(fetcher).toHaveBeenCalledTimes(1)
  fireEvent.click(expand)
  expect(
    await screen.findByRole('list', { name: 'Задачи в составе' }),
  ).toBeVisible()
  expect(screen.getByRole('link', { name: /PAY-75 /u })).toBeVisible()
  expect(screen.getByText(/PAY-76 /u)).not.toBeVisible()
  fireEvent.click(screen.getByText(/Подзадачи · 0 из 1 завершено/u))
  expect(screen.getByRole('link', { name: /PAY-76 /u })).toHaveAttribute(
    'href',
    '/tasks/' + epicSubtaskId + '?project_id=' + project,
  )
  expect(fetcher).toHaveBeenCalledTimes(2)
})
