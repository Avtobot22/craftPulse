import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { expect, it } from 'vitest'
import { createMemoryRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import {
  currentUser,
  jsonResponse,
  projects,
  teams,
} from '../../../test/fixtures'
import { chooseOption } from '../../../test/choose-option'
import { taskDetail, taskHistory, taskId } from '../../../test/task-fixtures'
import { AppProviders } from '../initialization/app-providers'
import { createAppRuntime } from '../initialization/runtime'
import { createAppRoutes } from './routes'

it('opens an unplanned task from the sprint and restores the team, period and cohort', async () => {
  const project = projects.data[0]
  const team = teams.data[0]
  if (!project || !team) throw new Error('Missing test scope')
  const metrics = {
    planned: 10,
    completed: 7,
    remaining: 3,
    changed_tasks: 2,
    added_tasks: 2,
    removed_tasks: 1,
    add_operations: 2,
    remove_operations: 1,
    added_completed: 2,
    completion_ratio: 0.7,
    remaining_ratio: 0.3,
  }
  const sprint = {
    id: '0193a5b0-1111-7000-8000-000000000022',
    board_id: 'payments',
    native_id: '9',
    team_id: team.id,
    team_name: team.name,
    name: 'Возвраты без ручной сверки',
    goal: 'Сократить ожидание возврата',
    state: 'closed',
    timezone: 'UTC',
    start_at: '2025-12-01T00:00:00Z',
    planned_end_at: '2025-12-15T00:00:00Z',
    closed_at: '2025-12-15T01:00:00Z',
    result_kind: 'closed',
    coverage: 'complete',
    provenance: 'import',
    metrics,
    tasks: [
      {
        task_id: taskId,
        key: 'PAY-18',
        title: 'Срочный возврат',
        relation: 'task',
        planned: false,
        added: true,
        removed: false,
        in_scope: true,
        outcome: 'completed',
      },
    ],
    events: [],
    points: [],
  }
  const requests: URL[] = []
  const runtime = createAppRuntime((input) => {
    if (typeof input !== 'string') throw new Error('Expected request URL')
    const url = new URL(input, 'https://craftpulse.test')
    requests.push(url)
    switch (url.pathname) {
      case '/api/v1/me':
        return Promise.resolve(
          jsonResponse({
            ...currentUser,
            actions: [...currentUser.actions, 'tasks.read'],
            areas: { ...currentUser.areas, projects: projects.data },
          }),
        )
      case '/api/v1/teams':
        return Promise.resolve(jsonResponse(teams))
      case '/api/v1/projects/' + project.id + '/sprints':
        return Promise.resolve(
          jsonResponse({
            data: [sprint],
            project: { ...metrics, coverage: 'complete' },
            access_limited: true,
          }),
        )
      case '/api/v1/tasks/' + taskId:
        return Promise.resolve(jsonResponse(taskDetail))
      case '/api/v1/tasks/' + taskId + '/events':
        return Promise.resolve(jsonResponse(taskHistory))
      default:
        throw new Error('Unexpected request ' + url.pathname)
    }
  })
  const router = createMemoryRouter(createAppRoutes(runtime), {
    initialEntries: ['/sprints?project_id=' + project.id],
  })
  const view = render(
    <AppProviders runtime={runtime}>
      <RouterProvider router={router} />
    </AppProviders>,
  )
  try {
    expect(await screen.findByText('7 / 10 (70 %)')).toBeVisible()
    await chooseOption(
      screen.getByRole('combobox', { name: 'Команда спринта' }),
      team.name,
    )
    fireEvent.click(
      await screen.findByRole('button', { name: /Готово сверх плана/u }),
    )
    const board = await screen.findByRole('article')
    const link = within(board).getByRole('link', { name: /PAY-18/u })
    const origin = router.state.location.search
    expect(new URLSearchParams(origin).get('cohort')).toBe('extra')
    expect(new URLSearchParams(origin).get('sprint_team')).toBe(team.id)
    expect(
      requests.some(
        (r) =>
          r.searchParams.get('team_id') === team.id &&
          r.searchParams.has('from') &&
          r.searchParams.get('alignment') === 'planned_midpoint',
      ),
    ).toBe(true)
    fireEvent.click(link)
    fireEvent.click(await screen.findByRole('link', { name: 'Назад' }))
    expect(
      await screen.findByRole('heading', { name: 'Готово сверх плана (1)' }),
    ).toBeVisible()
    expect(router.state.location.search).toBe(origin)
    expect(
      screen.getByText('Показаны данные доступных источников.'),
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Сбросить' }))
    await waitFor(() => {
      const search = new URLSearchParams(router.state.location.search)
      expect(search.get('project_id')).toBe(project.id)
      expect(search.has('sprint_team')).toBe(false)
      expect(search.has('cohort')).toBe(false)
      expect(search.has('from')).toBe(true)
      expect(search.has('to')).toBe(true)
    })
  } finally {
    view.unmount()
    router.dispose()
    runtime.session.dispose()
    runtime.queryClient.clear()
  }
})
