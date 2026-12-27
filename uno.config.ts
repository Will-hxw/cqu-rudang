import { defineConfig, presetWind3 } from 'unocss'
import {
  buildThemePreflight,
  onDemandAnimations,
  typographyTheme,
  unoThemeColors,
} from './src/config/theme.ts'

/**
 * UnoCSS 高性能按需编译引擎配置（零 globals.css、单源令牌、从容优雅的弹簧动效体系）
 */
export default defineConfig({
  content: {
    filesystem: ['src/app/**/*.tsx', 'src/features/**/*.tsx', 'src/components/**/*.tsx'],
  },
  safelist: Array.from({ length: 7 }, (_, i) => `stagger-${i}`),
  presets: [
    presetWind3({
      preflight: 'on-demand',
      dark: {
        dark: '[data-theme="dark"]',
        light: '[data-theme="light"]',
      },
    }),
  ],
  preflights: [
    {
      layer: 'preflights',
      getCSS: buildThemePreflight,
    },
  ],
  theme: {
    colors: unoThemeColors,
    ...typographyTheme,
  },
  shortcuts: {
    'auth-footer-link': 'min-h-11 appearance-none border-0 bg-transparent p-0 cursor-pointer underline decoration-1 underline-offset-3 disabled:cursor-default',
    tactile:
      'transition-[transform,color,background-color,box-shadow] duration-tactile ease-spring active:scale-97 cursor-pointer select-none border-0',
    'btn-surface':
      'tactile bg-surface text-ink-primary hover:bg-surface-hover disabled:opacity-35 disabled:cursor-default',
    'btn-cta':
      'tactile bg-cta text-cta-ink disabled:bg-cta-disabled disabled:text-cta-disabled-ink disabled:cursor-default',
    'btn-ghost':
      'tactile bg-transparent text-ink-secondary hover:bg-surface-hover',
    'btn-selected':
      'tactile bg-selected-fill text-selected-ink',
    'btn-base': 'inline-flex items-center justify-center gap-1.5',
    'btn-xs': 'px-2.5 py-1 rounded-tag text-xs font-medium',
    'btn-sm': 'h-9 px-3.5 rounded-micro text-meta font-medium',
    'btn-md': 'h-9.5 px-4 rounded-compact text-meta font-medium',
    'btn-lg': 'h-12 px-5 rounded-control text-action font-medium',
    'badge-base': 'inline-flex items-center shrink-0',
    'badge-neutral': 'bg-surface text-ink-secondary',
    'badge-canvas': 'bg-canvas text-ink-secondary',
    'badge-selected': 'bg-selected-fill text-selected-ink',
    'badge-correct': 'bg-correct-fill text-correct-ink',
    'badge-wrong': 'bg-wrong-fill text-wrong-ink',
    'badge-missed': 'bg-missed-fill text-missed-ink',
    'badge-xs': 'px-1.5 py-0.5 rounded-tag text-nano font-semibold',
    'badge-sm': 'px-2.5 py-1 rounded-tag text-xs font-medium',
    'badge-status': 'px-2 py-0.5 rounded-tag text-micro font-medium',
    'unread-dot-sm': 'w-1.5 h-1.5 bg-wrong-badge shrink-0',
    'unread-dot-md': 'w-2 h-2 bg-wrong-badge shrink-0',
    'floating-header': 'bg-transparent sticky top-0 z-20 pointer-events-none',
    'glass-footer':
      'mt-5 flex items-center gap-2.5',
    'badge-tag':
      'px-2.5 py-1 rounded-tag text-label font-medium bg-surface text-ink-secondary inline-flex items-center gap-1.5',
    'icon-btn': 'btn-surface w-9.5 h-9.5 rounded-compact flex items-center justify-center shrink-0',
    'option-row':
      'cursor-pointer select-none border-0 w-full px-4 py-3.75 min-h-14 rounded-option flex items-center justify-between gap-3 text-left transition-colors duration-tactile',
    'option-row-static':
      'border-0 w-full px-4 py-3.75 min-h-14 rounded-option flex items-center justify-between gap-3 text-left',
    'option-badge':
      'w-7.5 h-7.5 rounded-micro text-meta font-semibold tabular-nums flex items-center justify-center shrink-0 transition-all duration-tactile ease-spring group-hover:scale-106 group-active:scale-95',
    'option-badge-static':
      'w-7.5 h-7.5 rounded-micro text-meta font-semibold tabular-nums flex items-center justify-center shrink-0',
    'stat-tile': 'p-3.5 rounded-control bg-surface',
    'sheet-cell':
      'tactile h-11 rounded-compact text-control font-semibold tabular-nums flex items-center justify-center',
    'input-flat':
      'w-full h-12 px-4 rounded-control bg-surface text-ink-primary text-body border-0 transition-colors duration-tactile ease-silk focus:bg-surface-hover',
    'textarea-flat':
      'w-full min-h-28 p-4 rounded-option bg-surface text-ink-primary text-body leading-relaxed border-0 outline-none resize-y transition-colors duration-tactile ease-silk focus:bg-surface-hover',
    'drawer-overlay':
      'fixed inset-0 m-0 w-full max-w-none h-dvh max-h-none p-0 border-0 bg-transparent text-ink-primary backdrop:bg-scrim',
    'drawer-panel':
      'bg-canvas rounded-t-sheet max-h-[85dvh] min-h-0 flex flex-col',
    'community-link': 'inline-flex flex-col sm:flex-row items-center gap-1.5 min-w-15 min-h-11 justify-center text-meta font-medium text-ink-secondary no-underline hover:text-selected-ink',
    'community-icon': 'relative w-9 h-9 rounded-full inline-flex items-center justify-center bg-surface text-ink-primary',
    'study-two-col':
      'lg:grid lg:study-grid-cols lg:justify-between lg:gap-10 lg:items-start',
    'study-rail': 'hidden lg:flex lg:flex-col lg:gap-5 lg:sticky lg:top-22',
    'dropdown-panel':
      'animate-popover-in origin-top absolute top-full mt-1.5 min-w-full w-max max-w-80 bg-canvas rounded-option shadow-desktop p-1.5 z-30 max-h-72 overflow-y-auto no-scrollbar flex flex-col gap-0.5',
    'chat-shell': 'max-w-chat w-full mx-auto flex flex-1 min-h-0 flex-col gap-3 overflow-hidden',
    'chat-log-viewport': 'flex-1 min-h-0 overflow-y-auto overscroll-contain no-scrollbar py-2 flex flex-col gap-3',
    'chat-composer-form':
      'shrink-0 relative z-10 p-3 rounded-option bg-surface flex flex-col gap-2.5',
    'chat-composer-input':
      'w-full min-h-15 p-1 bg-transparent text-ink-primary text-body border-0 resize-none',
    'emoji-popover':
      'animate-popover-up origin-bottom-left absolute bottom-full mb-2 left-0 p-2 rounded-option bg-canvas shadow-desktop grid grid-cols-8 gap-1 z-30',
    'otp-input': 'input-flat tabular-nums tracking-widest text-base font-semibold placeholder:tracking-normal placeholder:font-normal',
    'progress-pill': 'w-11 h-1.25 rounded-full overflow-hidden bg-progress-track',
    'progress-fill-bar': 'h-full rounded-full bg-progress-fill transition-all duration-progress ease-silk',
    'nav-indicator':
      'nav-pill-glide pointer-events-none absolute top-1 bottom-1 left-0 rounded-micro bg-canvas shadow-nav-pill',
    'status-pill-correct':
      'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-micro text-meta font-semibold bg-correct-fill text-correct-ink',
    'status-pill-wrong':
      'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-micro text-meta font-semibold bg-wrong-fill text-wrong-ink',
    'missed-tag':
      'px-2 py-0.5 rounded-tag text-micro font-semibold bg-missed-label-fill text-missed-label-ink shrink-0',
    'confirm-dialog':
      'rounded-sheet bg-canvas text-ink-primary p-6 max-w-sm w-11/12 shadow-desktop border-0 backdrop:bg-scrim',
    'collapse-grid':
      'grid transition-rows duration-collapse ease-silk motion-reduce:transition-none',
    'collapse-inner': 'overflow-hidden min-h-0',
  },
  rules: [
    ['shadow-desktop', { 'box-shadow': 'var(--desktop-shadow)' }],
    ['shadow-nav-pill', { 'box-shadow': 'var(--nav-pill-shadow)' }],
    ['study-grid-cols', { 'grid-template-columns': 'minmax(0, var(--study-main-max)) var(--study-rail-width)' }],
    ['ease-silk', { 'transition-timing-function': 'var(--ease-silk)' }],
    ['ease-spring', { 'transition-timing-function': 'var(--ease-spring)' }],
    ['ease-bounce', { 'transition-timing-function': 'var(--ease-bounce)' }],
    ['duration-tactile', { 'transition-duration': 'var(--motion-tactile)' }],
    ['duration-collapse', { 'transition-duration': 'var(--motion-collapse)' }],
    ['duration-drawer', { 'transition-duration': 'var(--motion-drawer)' }],
    ['duration-scrim', { 'transition-duration': 'var(--motion-scrim)' }],
    ['duration-progress', { 'transition-duration': 'var(--motion-progress)' }],
    [
      'nav-pill-glide',
      {
        transition:
          'transform var(--motion-option) var(--ease-silk), width var(--motion-option) var(--ease-silk), opacity var(--motion-tactile) var(--ease-silk)',
      },
    ],
    ['grid-rows-collapsed', { 'grid-template-rows': '0fr' }],
    ['collapse-open', { 'grid-template-rows': '1fr' }],
    ['transition-rows', { 'transition-property': 'grid-template-rows' }],
    [
      /^no-scrollbar$/,
      function* (_, { symbols }) {
        yield { '-ms-overflow-style': 'none', 'scrollbar-width': 'none' }
        yield { [symbols.selector]: (selector) => `${selector}::-webkit-scrollbar`, display: 'none' }
      },
    ],
    [
      /^animate-([a-z-]+)$/,
      function* ([, name], { symbols }) {
        const spec = onDemandAnimations[name]
        if (!spec) return
        yield { ...(spec.extra ?? {}), animation: spec.declaration }
        yield {
          [symbols.selector]: () => `@keyframes ${spec.keyframeName}`,
          [symbols.body]: spec.keyframes,
        }
      },
    ],
    [/^stagger-(\d+)$/, ([, n]) => ({ 'animation-delay': `calc(var(--motion-stagger-step) * ${Number(n)})` })],
  ],
})
