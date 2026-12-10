import type { ComponentType, ReactNode, Ref, SVGProps } from 'react'
import './page-heading.css'

export function PageHeading({
  title,
  icon: Icon,
  description,
  children,
  actions,
  footer,
  id,
  headingRef,
}: {
  title: ReactNode
  icon: ComponentType<SVGProps<SVGSVGElement>>
  description?: ReactNode
  children?: ReactNode
  actions?: ReactNode
  footer?: ReactNode
  id?: string
  headingRef?: Ref<HTMLHeadingElement>
}) {
  const copy = description ?? children
  return (
    <header className="cp-page-heading">
      <div className="cp-page-heading__copy">
        <span className="cp-page-heading__icon" aria-hidden="true">
          <Icon width={24} height={24} />
        </span>
        <div className="cp-page-heading__text">
          <h1
            className="cp-page-heading__title"
            id={id}
            ref={headingRef}
            tabIndex={-1}
          >
            {title}
          </h1>
          {copy && <p className="cp-page-heading__description">{copy}</p>}
        </div>
      </div>
      {actions && <div className="cp-page-heading__actions">{actions}</div>}
      {footer && <div className="cp-page-heading__footer">{footer}</div>}
    </header>
  )
}
