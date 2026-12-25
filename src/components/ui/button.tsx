import type { AnchorHTMLAttributes, ButtonHTMLAttributes, Ref } from 'react'

export type ButtonVariant = 'cta' | 'surface' | 'ghost' | 'icon' | 'selected'
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg' | 'icon'

const variantClassMap: Record<ButtonVariant, string> = {
  cta: 'btn-cta',
  surface: 'btn-surface',
  ghost: 'btn-ghost',
  icon: 'icon-btn',
  selected: 'btn-selected',
}

const sizeClassMap: Record<ButtonSize, string> = {
  xs: 'btn-xs',
  sm: 'btn-sm',
  md: 'btn-md',
  lg: 'btn-lg',
  icon: '',
}

function resolveButtonClass(variant: ButtonVariant, size: ButtonSize, className?: string) {
  const base = variant === 'icon' ? variantClassMap.icon : `${variantClassMap[variant]} ${sizeClassMap[size]} btn-base`
  return className ? `${base} ${className}` : base
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  ref?: Ref<HTMLButtonElement>
}

export function Button({ variant = 'surface', size = 'sm', type = 'button', className, ref, children, ...rest }: ButtonProps) {
  return (
    <button ref={ref} type={type} className={resolveButtonClass(variant, size, className)} {...rest}>
      {children}
    </button>
  )
}

export interface ActionLinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  variant?: ButtonVariant
  size?: ButtonSize
}

export function ActionLink({ variant = 'surface', size = 'sm', className, children, ...rest }: ActionLinkProps) {
  return (
    <a className={resolveButtonClass(variant, size, `no-underline ${className ?? ''}`.trim())} {...rest}>
      {children}
    </a>
  )
}
