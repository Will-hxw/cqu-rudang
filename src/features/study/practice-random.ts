/**
 * Shared, dependency-free helpers for focus-weighted random practice.
 * Used by the server (seeded random pages) and the browser (only-undone random stepping),
 * so both sides draw roughly 90% of questions from the main focus topics.
 */
export const focusTopicIds = [
  't01', // 习近平新时代中国特色社会主义思想
  't06', // 中国共产党历史
  't07', // 中国共产党章程
  't08', // 中国共产党纪律处分条例
  't02', // 党的二十大精神
  't03', // 党的二十届五中全会精神
  't04', // 树立和践行正确政绩观学习教育
  't10', // 发展党员程序与重庆大学工作要求
] as const

const focusTopicSet = new Set<string>(focusTopicIds)

export function isFocusTopic(topicId: string) {
  return focusTopicSet.has(topicId)
}

/** 32-bit FNV-1a; deterministic in every runtime without crypto APIs. */
export function practiceHash(text: string) {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  // Final avalanche so neighbouring inputs spread evenly across small moduli.
  hash ^= hash >>> 16
  hash = Math.imul(hash, 0x85ebca6b) >>> 0
  hash ^= hash >>> 13
  hash = Math.imul(hash, 0xc2b2ae35) >>> 0
  hash ^= hash >>> 16
  return hash >>> 0
}

/** Within every block of ten seeded slots exactly one slot is reserved for non-focus topics. */
export function randomSlotIsFocus(seed: string, slot: number) {
  return practiceHash(`${seed}:slot:${Math.floor(slot / 10)}`) % 10 !== slot % 10
}

/** Each only-undone random step leaves the focus topics 10% of the time, stable for the same question. */
export function randomStepIsFocus(seed: string, fromId: string) {
  return practiceHash(`${seed}:step:${fromId}`) % 10 !== 0
}

/** Interleave two seeded pools 9:1, falling back to the other pool once one runs out. */
export function interleaveFocus<T>(focus: readonly T[], other: readonly T[], seed: string, limit: number) {
  const picked: T[] = []
  let focusAt = 0
  let otherAt = 0
  for (let slot = 0; picked.length < limit && (focusAt < focus.length || otherAt < other.length); slot++) {
    const wantFocus = randomSlotIsFocus(seed, slot)
    if ((wantFocus && focusAt < focus.length) || otherAt >= other.length) picked.push(focus[focusAt++])
    else picked.push(other[otherAt++])
  }
  return picked
}
