/**
 * Shared linear icon library with centralized dimensions and stroke widths.
 */

const iconViewBox = '0 0 24 24'
const chevronViewBox = '0 0 20 20'

const iconSizes = {
  sm: 14,
  bookmark: 17,
  standard: 18,
  composer: 19,
  mailboxDefault: 20,
} as const

const iconStrokes = {
  eye: 1.6,
  composer: 1.65,
  nav: 1.75,
  chevron: 1.8,
  feedback: 2.2,
} as const

export function SunIcon() {
  return (
    <svg aria-hidden="true" width={iconSizes.standard} height={iconSizes.standard} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.nav} strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  )
}

export function MoonIcon() {
  return (
    <svg aria-hidden="true" width={iconSizes.standard} height={iconSizes.standard} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.nav} strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </svg>
  )
}

export function ChatBubbleIcon() {
  return (
    <svg aria-hidden="true" width={iconSizes.standard} height={iconSizes.standard} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.nav} strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
    </svg>
  )
}

export function UserIcon() {
  return (
    <svg aria-hidden="true" width={iconSizes.standard} height={iconSizes.standard} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.nav} strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="8" r="3.8" />
      <path d="M5 19.5c1.4-3.2 4-5 7-5s5.6 1.8 7 5" />
    </svg>
  )
}

export function OverviewIcon() {
  return (
    <svg aria-hidden="true" width={iconSizes.standard} height={iconSizes.standard} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.nav} strokeLinecap="round">
      <path d="M5 19V11m7 8V5m7 14v-9" />
    </svg>
  )
}

export function SponsorIcon() {
  return (
    <svg aria-hidden="true" width={iconSizes.standard} height={iconSizes.standard} viewBox={iconViewBox} fill="#e60000" stroke="currentColor" strokeWidth={iconStrokes.nav} strokeLinejoin="round">
      <path d="M20.3 5.9a5 5 0 0 0-7.1 0L12 7.2l-1.2-1.3a5 5 0 0 0-7.1 7.1L12 21l8.3-8a5 5 0 0 0 0-7.1Z" />
    </svg>
  )
}

export function ChevronDownIcon({ className = 'w-4 h-4 shrink-0 text-ink-secondary' }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} viewBox={chevronViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.chevron}>
      <path d="M5.5 7.5L10 12L14.5 7.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function BookmarkIcon({ filled }: { filled: boolean }) {
  return (
    <svg aria-hidden="true" width={iconSizes.bookmark} height={iconSizes.bookmark} viewBox={iconViewBox} fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={iconStrokes.nav} strokeLinecap="round" strokeLinejoin="round">
      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
    </svg>
  )
}

export function CheckIcon({ animated = false }: { animated?: boolean }) {
  return (
    <svg aria-hidden="true" width={iconSizes.standard} height={iconSizes.standard} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.feedback} strokeLinecap="round" strokeLinejoin="round">
      <path className={animated ? 'animate-check-draw' : undefined} d="M20 6L9 17l-5-5" />
    </svg>
  )
}

export function CrossIcon() {
  return (
    <svg aria-hidden="true" width={iconSizes.standard} height={iconSizes.standard} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.feedback} strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 6L6 18M6 6l12 12" />
    </svg>
  )
}

export function BackArrowIcon() {
  return (
    <svg aria-hidden="true" width={iconSizes.standard} height={iconSizes.standard} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.chevron} strokeLinecap="round" strokeLinejoin="round">
      <path d="m14 6-6 6 6 6" />
    </svg>
  )
}

export function EditPencilIcon({ size = iconSizes.sm }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.chevron} strokeLinecap="round" strokeLinejoin="round">
      <path d="m15 5 4 4M4 20l4-.8L20 7a2.8 2.8 0 0 0-4-4L4.8 15Z" />
    </svg>
  )
}

export function EmojiIcon() {
  return (
    <svg aria-hidden="true" width={iconSizes.composer} height={iconSizes.composer} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.composer} strokeLinecap="round">
      <circle cx="12" cy="12" r="8.8" />
      <path d="M8.3 14.2a4 4 0 0 0 7.4 0M9 9.1h.1m5.8 0h.1" />
    </svg>
  )
}

export function MentionIcon() {
  return (
    <svg aria-hidden="true" width={iconSizes.composer} height={iconSizes.composer} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.composer} strokeLinecap="round">
      <circle cx="12" cy="12" r="3.5" />
      <path d="M15.5 8.5v4.85a2.65 2.65 0 0 0 5.3 0V12a8.8 8.8 0 1 0-3.52 7.04" />
    </svg>
  )
}

export function EyeIcon({ visible }: { visible: boolean }) {
  return (
    <svg aria-hidden="true" width={iconSizes.standard} height={iconSizes.standard} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.eye} strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 12s3.64-6 10-6 10 6 10 6-3.64 6-10 6S2 12 2 12Z" />
      <circle cx="12" cy="12" r="2.5" />
      {visible && <path d="M4 4l16 16" />}
    </svg>
  )
}

export function MailboxIcon({ size = iconSizes.mailboxDefault }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.composer} strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 20v-7a6 6 0 0 1 6-6h6a6 6 0 0 1 6 6v7H3Z" />
      <path d="M9 7a6 6 0 0 1 6 6v7M6.5 14h5M17 7V3h4" />
    </svg>
  )
}

export function ImagePlusIcon() {
  return (
    <svg aria-hidden="true" width={iconSizes.standard} height={iconSizes.standard} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.nav} strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      <path d="m21 15-4.5-4.5L7 20" />
    </svg>
  )
}

export function CameraIcon({ size = iconSizes.sm }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.chevron} strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.6l1.3-1.8a1.5 1.5 0 0 1 1.2-.6h2.8a1.5 1.5 0 0 1 1.2.6L15.9 6h1.6A2.5 2.5 0 0 1 20 8.5v8.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17V8.5Z" />
      <circle cx="12" cy="12.5" r="3.2" />
    </svg>
  )
}

export function TrophyIcon() {
  return (
    <svg aria-hidden="true" width={iconSizes.standard} height={iconSizes.standard} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.nav} strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z" />
      <path d="M7 6H4.5a1.5 1.5 0 0 0-1.5 1.5v1A3.5 3.5 0 0 0 6.5 12H7M17 6h2.5A1.5 1.5 0 0 1 21 7.5v1a3.5 3.5 0 0 1-3.5 3.5H17" />
    </svg>
  )
}

export function MegaphoneIcon({ size = 16 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.nav} strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 11v2a1 1 0 0 0 1 1h2.5l5.5 4V6L6.5 10H4a1 1 0 0 0-1 1Z" />
      <path d="M15.5 8.5a4.5 4.5 0 0 1 0 7" />
      <path d="M18.5 6a8 8 0 0 1 0 12" />
    </svg>
  )
}

export function StarIcon({ size = 12 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox={iconViewBox} fill="currentColor" className="shrink-0">
      <path d="M12 2.4c.42 0 .8.24.98.62l2.24 4.74 5.2.69c.42.06.77.35.9.75.13.4.02.84-.29 1.13l-3.8 3.62.95 5.16c.08.42-.09.84-.44 1.09a1.08 1.08 0 0 1-1.15.08L12 17.78l-4.59 2.5c-.37.2-.82.17-1.15-.08a1.08 1.08 0 0 1-.44-1.09l.95-5.16-3.8-3.62a1.08 1.08 0 0 1-.29-1.13c.13-.4.48-.69.9-.75l5.2-.69 2.24-4.74c.18-.38.56-.62.98-.62Z" />
    </svg>
  )
}

export function DownloadIcon({ size = 15 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.nav} strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
      <path d="M12 3.5v11.5m0 0-4-4m4 4 4-4" />
      <path d="M4 17.5v1a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1" />
    </svg>
  )
}

export function ShareIcon({ size = 16 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.nav} strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
      <path d="M12 15V4.5m0 0-3.8 3.8M12 4.5l3.8 3.8" />
      <path d="M5 12.5v5A2.5 2.5 0 0 0 7.5 20h9a2.5 2.5 0 0 0 2.5-2.5v-5" />
    </svg>
  )
}

export function SnowflakeIcon({ size = iconSizes.standard }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox={iconViewBox} fill="none" stroke="currentColor" strokeWidth={iconStrokes.eye} strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
      <path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9" />
      <path d="m10 4.6 2 1.9 2-1.9M10 19.4 12 17.5l2 1.9" />
      <path d="m17.4 6.6-.6 2.7 2.7.7M6.6 17.4l.6-2.7-2.7-.7" />
      <path d="m6.6 6.6.6 2.7-2.7.7M17.4 17.4l-.6-2.7 2.7-.7" />
    </svg>
  )
}
