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
  children,
}: {
  tone?: BadgeTone
  size?: BadgeSize
  className?: string
  children: ReactNode
}) {
  const classes = `badge-base ${toneClassMap[tone]} ${sizeClassMap[size]}${className ? ` ${className}` : ''}`
  return <span className={classes}>{children}</span>
}

export function UnreadDot({ size = 'md', className }: { size?: 'sm' | 'md'; className?: string }) {
  const dimension = size === 'sm' ? 'unread-dot-sm' : 'unread-dot-md'
  return <span className={`${dimension} rounded-full${className ? ` ${className}` : ''}`} aria-hidden="true" />
}
