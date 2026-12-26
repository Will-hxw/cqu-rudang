'use client'

import { Fragment, useEffect, useId, useRef, useState } from 'react'
import { ChevronDownIcon, StarIcon } from '@/components/icons'
import { messages } from '@/config/messages'
import { type Topic } from './api'
import { isFocusTopic } from './practice-random'
export { AttemptCountBadge, ExplanationPanel, LoadMessage } from './explanation-panel'

export function ChoicePicker<Value extends string | number>({ entries, value, fallback, label, alignEnd, onChange }: {
  entries: { value: Value; label: string; group?: string; groupAccent?: boolean }[]
  value: Value
  fallback: string
  label?: string
  alignEnd?: boolean
  onChange: (value: Value) => void
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const panel = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target)) setOpen(false)
    }
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', keyboard)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', keyboard)
    }
  }, [open])

  const selected = entries.find((entry) => entry.value === value)?.label ?? fallback

  return (
    <div className="relative inline-block max-w-full" ref={panel}>
      <button
        type="button"
        className="btn-surface h-10 px-3.5 rounded-compact inline-flex items-center justify-between gap-2 text-control font-medium max-w-full"
        aria-label={label && messages.controls.pickerAria(label, selected)}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        ref={trigger}
        onClick={() => setOpen(!open)}
      >
        <span className="truncate">{selected}</span>
        <ChevronDownIcon className={['w-4 h-4 shrink-0 text-ink-secondary transition-transform duration-300 ease-silk', open ? 'rotate-180' : ''].filter(Boolean).join(' ')} />
      </button>
      {open && (
        <div
          className={['dropdown-panel', alignEnd ? 'right-0' : 'left-0'].join(' ')}
          id={id}
        >
          {entries.map((entry, index) => {
            const active = value === entry.value
            const prevGroup = index > 0 ? entries[index - 1]?.group : undefined
            const showGroup = Boolean(entry.group && entry.group !== prevGroup)
            return (
              <Fragment key={entry.value}>
                {showGroup && (
                  <>
                    {index > 0 && <div className="my-1.5 mx-2 h-px bg-surface-hover" aria-hidden="true" />}
                    <div
                      className={entry.groupAccent
                        ? 'px-3 pt-1.5 pb-1 inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-selected-ink select-none'
                        : 'px-3 pt-1 pb-1 text-micro font-medium text-ink-muted select-none'}
                      role="presentation"
                    >
                      {entry.groupAccent && <StarIcon size={12} />}
                      <span>{entry.group}</span>
                    </div>
                  </>
                )}
                <button
                  type="button"
                  aria-pressed={active}
                  className={[
                    'tactile w-full text-left px-3 py-2.5 rounded-micro text-control leading-snug flex items-center justify-between gap-2',
                    active ? 'bg-selected-fill text-selected-ink font-semibold' : 'bg-transparent text-ink-primary hover:bg-surface',
                  ].join(' ')}
                  onClick={() => {
                    onChange(entry.value)
                    setOpen(false)
                    trigger.current?.focus()
                  }}
                >
                  <span className="min-w-0">{entry.label}</span>
                </button>
              </Fragment>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function TopicPicker({ topics, value, allowAll = false, onChange }: {
  topics: Topic[]
  value: string
  allowAll?: boolean
  onChange: (value: string) => void
}) {
  const focusTopics = topics.filter(({ id }) => isFocusTopic(id))
  const otherTopics = topics.filter(({ id }) => !isFocusTopic(id))
  const hasGroups = focusTopics.length > 0 && otherTopics.length > 0
  const entries: { value: string; label: string; group?: string; groupAccent?: boolean }[] = [
    ...(allowAll ? [{ value: '', label: messages.common.all }] : []),
    ...focusTopics.map(({ id, name }) => ({
      value: id,
      label: name,
      ...(hasGroups ? { group: messages.controls.focusTopicsGroup, groupAccent: true } : {}),
    })),
    ...otherTopics.map(({ id, name }) => ({
      value: id,
      label: name,
      ...(hasGroups ? { group: messages.controls.otherTopicsGroup } : {}),
    })),
  ]
  return <ChoicePicker entries={entries} value={value} fallback={allowAll ? messages.common.all : messages.common.choose} onChange={onChange} />
}
