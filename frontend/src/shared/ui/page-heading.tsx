import type { ComponentType, ReactNode, Ref, SVGProps } from 'react'

export function PageHeading({
  title,
  icon: Icon,
  children,
  id,
  headingRef,
}: {
  title: string
  icon: ComponentType<SVGProps<SVGSVGElement>>
  children?: ReactNode
  id?: string
  headingRef?: Ref<HTMLHeadingElement>
}) {
  return (
    <div className="cp-page-heading">
      <span className="cp-page-heading__icon" aria-hidden="true">
        <Icon width={24} height={24} />
      </span>
      <div>
        <h1 id={id} ref={headingRef} tabIndex={-1}>
          {title}
        </h1>
        {children && <p>{children}</p>}
      </div>
    </div>
  )
}
