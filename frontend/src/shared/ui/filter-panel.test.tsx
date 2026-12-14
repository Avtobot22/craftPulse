import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { FilterPanel, FilterRow } from './filter-panel'
import { useFilterSearch } from './use-filter-search'

it('passes the current fields only on apply or reset', () => {
  const apply = vi.fn<(fields: FormData) => void>()
  const reset = vi.fn<(fields: FormData) => void>()
  render(
    <FilterPanel
      label="Фильтры"
      onApply={apply}
      onReset={reset}
      applyLabel="Сохранить"
    >
      <FilterRow>
        <input aria-label="Поиск" name="q" />
      </FilterRow>
    </FilterPanel>,
  )
  const input = screen.getByRole('textbox')
  fireEvent.change(input, { target: { value: 'test' } })
  expect(apply).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
  expect(apply.mock.calls[0]?.[0].get('q')).toBe('test')
  fireEvent.click(screen.getByRole('button', { name: 'Сбросить' }))
  expect(reset.mock.calls[0]?.[0].get('q')).toBe('test')
  expect(apply).toHaveBeenCalledTimes(1)
})

it('allows automatic filters without a submit button', () => {
  render(
    <FilterPanel label="Фильтры">
      <input aria-label="Поиск" />
    </FilterPanel>,
  )
  expect(screen.getByRole('region', { name: 'Фильтры' })).toBeVisible()
  expect(screen.queryByRole('button')).toBeNull()
})

it('keeps entered values when fields and actions move between rows', () => {
  const form = () => (
    <FilterPanel
      onApply={vi.fn()}
      additional={{
        expanded: false,
        onToggle: vi.fn(),
        badges: ['Автор'],
        fields: (
          <FilterRow>
            <input aria-label="Автор" style={{ flexBasis: '180px' }} />
          </FilterRow>
        ),
      }}
    >
      <FilterRow>
        <input aria-label="Поиск" style={{ flexBasis: '180px' }} />
      </FilterRow>
    </FilterPanel>
  )
  const { container, rerender } = render(form())
  const panel = container.querySelector<HTMLElement>('.cp-filter-form__layout')
  const buttons = container.querySelector('.cp-filter-form__buttons')
  if (!panel || !buttons) throw Error('Missing filter controls')
  panel.style.columnGap = '12px'
  vi.spyOn(buttons, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 100, 44),
  )
  const resize = (width: number) => {
    Object.defineProperty(panel, 'clientWidth', {
      configurable: true,
      value: width,
    })
    rerender(form())
  }
  resize(500)
  expect(panel).toHaveAttribute('data-layout', 'inline')
  const author = screen.getByLabelText('Автор')
  fireEvent.change(author, { target: { value: 'Анна' } })
  resize(400)
  expect(panel).toHaveAttribute('data-layout', 'stacked')
  expect(author).toBeVisible()
  resize(365)
  expect(author).not.toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Показать дополнительные фильтры' }),
  ).toBeVisible()
  expect(screen.getByRole('group')).toBeVisible()
  resize(500)
  expect(screen.queryByRole('group')).toBeNull()
  expect(screen.getByLabelText('Автор')).toHaveValue('Анна')
  expect(author).toBeVisible()
})

it('waits for the last keystroke, clears immediately and cancels pending searches', () => {
  vi.useFakeTimers()
  try {
    const { result, unmount } = renderHook(() => useFilterSearch())
    act(() => {
      result.current.onUpdate('a')
    })
    act(() => {
      vi.advanceTimersByTime(200)
    })
    act(() => {
      result.current.onUpdate('ab ')
    })
    act(() => {
      vi.advanceTimersByTime(299)
    })
    expect(result.current.value).toBe('ab ')
    expect(result.current.search).toBe('')
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(result.current.search).toBe('ab')
    act(() => {
      result.current.onUpdate('abc')
    })
    act(() => {
      result.current.reset()
    })
    expect(result.current.search).toBe('')
    act(() => {
      vi.advanceTimersByTime(301)
    })
    expect(result.current.search).toBe('')
    act(() => {
      result.current.onUpdate('x')
    })
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})
