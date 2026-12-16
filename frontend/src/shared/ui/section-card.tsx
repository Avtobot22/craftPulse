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

export function SectionDivider({
  children,
  ...props
}: Omit<ComponentProps<'h2'>, 'className'>) {
  return (
    <h2 className="cp-section-divider" {...props}>
      <span>{children}</span>
    </h2>
  )
}

export function SectionToolbar({ children }: { children: ReactNode }) {
  return <div className="cp-surface cp-section-toolbar">{children}</div>
}

interface HeaderProps {
  title: ReactNode
  titleId?: string | undefined
  titleProps?:
    Omit<ComponentProps<typeof SectionTitle>, 'id' | 'children'> | undefined
  icon?: ReactNode
  description?: ReactNode
  actions?: ReactNode
}

export function SectionHeader({
  title,
  titleId,
  titleProps,
  icon,
  description,
  actions,
  standalone = true,
}: HeaderProps & { standalone?: boolean }) {
  const heading = (
    <SectionTitle id={titleId} {...titleProps}>
      {title}
    </SectionTitle>
  )

  if (!standalone && !icon && !description && !actions) return heading
  return (
    <div
      className={
        standalone
          ? 'cp-surface cp-section-card__header'
          : 'cp-section-card__header'
      }
    >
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
  )
}

type SectionCardProps = Omit<ComponentProps<'section'>, 'title'> & HeaderProps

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
  return (
    <section
      aria-label={!titleId && typeof title === 'string' ? title : undefined}
      aria-labelledby={titleId}
      {...props}
      className={['cp-surface', 'cp-section-card', className]
        .filter(Boolean)
        .join(' ')}
    >
      <SectionHeader
        standalone={false}
        title={title}
        titleId={titleId}
        titleProps={titleProps}
        icon={icon}
        description={description}
        actions={actions}
      />
      {children}
    </section>
  )
}
