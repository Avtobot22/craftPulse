import type { ComponentProps, ReactNode } from 'react'
import './section-card.css'

export function SectionTitle({
  as: Heading = 'h2',
  className,
  ...props
}: ComponentProps<'h2'> & { as?: 'h2' | 'h3' }) {
  return (
    <Heading
      {...props}
      className={['cp-section-title', className].filter(Boolean).join(' ')}
    />
  )
}

type SectionCardProps = Omit<ComponentProps<'section'>, 'title'> & {
  title: ReactNode
  titleId?: string
  titleProps?: Omit<ComponentProps<'h2'>, 'id' | 'children'>
  icon?: ReactNode
  description?: ReactNode
  actions?: ReactNode
}

export function SectionCard({
  className,
  title,
  titleId,
  titleProps,
  icon,
  description,
  actions,
  children,
  ...props
}: SectionCardProps) {
  const heading = (
    <SectionTitle id={titleId} {...titleProps}>
      {title}
    </SectionTitle>
  )

  return (
    <section
      aria-label={!titleId && typeof title === 'string' ? title : undefined}
      aria-labelledby={titleId}
      {...props}
      className={['cp-surface', 'cp-section-card', className]
        .filter(Boolean)
        .join(' ')}
    >
      {icon || description || actions ? (
        <div className="cp-section-card__header">
          {icon && (
            <span aria-hidden="true" className="cp-section-card__icon">
              {icon}
            </span>
          )}
          <div className="cp-section-card__copy">
            {heading}
            {description && (
              <div className="cp-section-card__description">{description}</div>
            )}
          </div>
          {actions && <div className="cp-section-card__actions">{actions}</div>}
        </div>
      ) : (
        heading
      )}
      {children}
    </section>
  )
}
