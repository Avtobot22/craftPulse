import { SectionTitle } from './section-card'
import { Sliders } from '@gravity-ui/icons'
import { Button, Icon, Label } from '@gravity-ui/uikit'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import './filter-panel.css'

interface FilterPanelProps {
  label?: string
  heading?: string
  resetDisabled?: boolean
  summary?: ReactNode
  additional?: {
    fields: ReactNode
    expanded: boolean
    onToggle: () => void
    badges?: readonly string[]
  }
  children: ReactNode
  onApply?: (fields: FormData) => void
  applyLabel?: string
  onReset?: (fields: FormData) => void
  resetLabel?: string
  actions?: ReactNode
  footer?: ReactNode
  noValidate?: boolean
}

type Layout = 'inline' | 'stacked' | 'overflow'

// Use the CSS flex bases, not the current field widths: a selection or an
// expanded section must not change the threshold for collapsing the row.
function measureLayout(panel: HTMLElement): Layout {
  const width = panel.clientWidth
  if (!width) return 'overflow'
  const gap = parseFloat(getComputedStyle(panel).columnGap)
  const fields = panel.querySelectorAll('.cp-filter-form__row > *')
  let required = 0
  for (const field of fields) {
    const style = getComputedStyle(field)
    if (style.display === 'none') continue
    const basis = parseFloat(style.flexBasis)
    if (!style.flexBasis.endsWith('px')) return 'overflow'
    required += basis + gap
  }
  if (required - gap > width) return 'overflow'
  const buttons = panel.querySelector('.cp-filter-form__buttons')
  return buttons && required + buttons.getBoundingClientRect().width > width
    ? 'stacked'
    : 'inline'
}

export function FilterPanel({
  label = 'Фильтры',
  heading = 'Фильтры',
  resetDisabled = false,
  summary,
  additional,
  children,
  onApply,
  applyLabel = 'Применить',
  onReset,
  resetLabel = 'Сбросить',
  actions,
  footer,
  noValidate,
}: FilterPanelProps) {
  const additionalId = useId()
  const layoutRef = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState<Layout>('overflow')
  useLayoutEffect(() => {
    const panel = layoutRef.current
    if (!panel) return
    const update = () => {
      setLayout(measureLayout(panel))
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(panel)
    const buttons = panel.querySelector('.cp-filter-form__buttons')
    if (buttons) observer.observe(buttons)
    return () => {
      observer.disconnect()
    }
  }, [children, additional?.fields])

  const collapsible = layout === 'overflow' && additional
  const badges =
    collapsible && !additional.expanded ? additional.badges : undefined
  const hasButtons = Boolean(onApply ?? onReset ?? actions)
  const toggleLabel = additional?.expanded
    ? 'Скрыть дополнительные фильтры'
    : 'Показать дополнительные фильтры'
  const content = (
    <>
      <div className="cp-filter-form__heading">
        <Icon data={Sliders} size={18} />
        <SectionTitle>{heading}</SectionTitle>
      </div>
      <div
        ref={layoutRef}
        className="cp-filter-form__layout"
        data-layout={layout}
      >
        <div className="cp-filter-form__fields">
          <div
            className="cp-filter-form__main"
            data-divider={
              Boolean(collapsible) ||
              (layout !== 'inline' && (hasButtons || Boolean(summary)))
            }
          >
            {children}
            {collapsible && (
              <Button
                className="cp-filter-form__toggle"
                type="button"
                view="outlined"
                size="xl"
                selected={additional.expanded}
                title={toggleLabel}
                aria-label={toggleLabel}
                aria-expanded={additional.expanded}
                aria-controls={additionalId}
                onClick={additional.onToggle}
              >
                Дополнительные
              </Button>
            )}
          </div>
          {additional && (
            <div
              className="cp-filter-form__additional"
              id={additionalId}
              hidden={layout === 'overflow' && !additional.expanded}
            >
              {additional.fields}
            </div>
          )}
        </div>
        {(hasButtons || Boolean(badges?.length) || Boolean(summary)) && (
          <div className="cp-filter-form__actions">
            {badges && badges.length > 0 && (
              <div
                className="cp-filter-form__badges"
                role="group"
                aria-label="Выбранные дополнительные фильтры"
              >
                {badges.map((badge) => (
                  <Label key={badge} size="m">
                    <span title={badge}>{badge}</span>
                  </Label>
                ))}
              </div>
            )}
            {summary && (
              <div className="cp-filter-form__summary">{summary}</div>
            )}
            {hasButtons && (
              <div className="cp-filter-form__buttons">
                {onApply && (
                  <Button size="xl" view="normal" type="submit">
                    {applyLabel}
                  </Button>
                )}
                {onReset && (
                  <Button
                    size="xl"
                    view="outlined"
                    type="reset"
                    disabled={resetDisabled}
                  >
                    {resetLabel}
                  </Button>
                )}
                {actions}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  )
  const className = 'cp-filter-panel cp-filter-form'
  if (!onApply && !onReset)
    return (
      <section className={className} aria-label={label}>
        {content}
        {footer}
      </section>
    )
  return (
    <div className={className}>
      <form
        className="cp-filter-form__body"
        aria-label={label}
        noValidate={noValidate}
        onSubmit={(event) => {
          event.preventDefault()
          onApply?.(new FormData(event.currentTarget))
        }}
        onReset={(event) => {
          event.preventDefault()
          onReset?.(new FormData(event.currentTarget))
        }}
      >
        {content}
      </form>
      {footer}
    </div>
  )
}

export function FilterRow({ children }: { children: ReactNode }) {
  return <div className="cp-filter-form__row">{children}</div>
}
