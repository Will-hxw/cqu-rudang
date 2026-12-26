import type { ReactNode } from 'react'

export type BadgeTone = 'neutral' | 'canvas' | 'selected' | 'correct' | 'wrong' | 'missed'
export type BadgeSize = 'xs' | 'sm' | 'status'

const toneClassMap: Record<BadgeTone, string> = {
  neutral: 'badge-neutral',
  canvas: 'badge-canvas',
  selected: 'badge-selected',
  correct: 'badge-correct',
  wrong: 'badge-wrong',
  missed: 'badge-missed',
}

const sizeClassMap: Record<BadgeSize, string> = {
  xs: 'badge-xs',
  sm: 'badge-sm',
  status: 'badge-status',
}

export function Badge({
  tone = 'neutral',
  size = 'sm',
  className,
  title,
  ariaLabel,
  children,
}: {
  tone?: BadgeTone
  size?: BadgeSize
  className?: string
  title?: string
  ariaLabel?: string
  children: ReactNode
}) {
  const classes = ['badge-base', toneClassMap[tone], sizeClassMap[size], className].filter(Boolean).join(' ')
  return <span className={classes} title={title} aria-label={ariaLabel}>{children}</span>
}

export function UnreadDot({ size = 'md', className }: { size?: 'sm' | 'md'; className?: string }) {
  const dimension = size === 'sm' ? 'unread-dot-sm' : 'unread-dot-md'
  const classes = [dimension, 'rounded-full', className].filter(Boolean).join(' ')
  return <span className={classes} aria-hidden="true" />
}
