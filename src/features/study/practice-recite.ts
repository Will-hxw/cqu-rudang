/**
 * Shared preference key and navigation helpers for independent 背题模式 (recite mode).
 */
export const practiceRecitePreference = 'practice-recite-mode'

/** Modes backed by a deterministic indexed list support direct question jumping via the sheet. */
export function canJumpInPracticeMode(mode: string) {
  return mode === 'topic' || mode === 'wrong' || mode === 'favorite'
}
