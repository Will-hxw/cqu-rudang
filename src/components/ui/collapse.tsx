import type { ReactNode } from 'react'

export function CollapsePanel({
  open,
  children,
  className,
  contentClassName,
}: {
  open: boolean
  children: ReactNode
  className?: string
  contentClassName?: string
}) {
  const outerClass = ['collapse-grid', open ? 'collapse-open' : 'grid-rows-collapsed', className].filter(Boolean).join(' ')
  const innerClass = ['collapse-inner', contentClassName].filter(Boolean).join(' ')
  return (
    <div
      className={outerClass}
      aria-hidden={!open}
      inert={!open}
    >
      <div className={innerClass}>
        {children}
      </div>
    </div>
  )
}
