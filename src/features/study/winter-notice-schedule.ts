/**
 * 2026-12-27 考前（07:00 起）与考后（15:00 起）双波次冬日致意弹窗调度逻辑。
 * 所有时间边界显式使用北京时间（+08:00），确保在 UTC 与任意客户端时区下行为一致。
 */

export type WinterNoticeWave = 'morning' | 'post-exam'

export const winterNoticeSchedule = {
  morningStartIso: '2026-12-27T07:00:00+08:00',
  postExamStartIso: '2026-12-27T15:00:00+08:00',
} as const

export const winterNoticeMorningStartMs = Date.parse(winterNoticeSchedule.morningStartIso)
export const winterNoticePostExamStartMs = Date.parse(winterNoticeSchedule.postExamStartIso)
export const clockDriftThresholdMs = 60_000

const preferenceKeys: Record<WinterNoticeWave, string> = {
  morning: 'notice-seen:2026-12-27-morning',
  'post-exam': 'notice-seen:2026-12-27-post-exam',
}

const validPreferenceKeySet = new Set<string>(Object.values(preferenceKeys))

export function winterNoticePreferenceKey(wave: WinterNoticeWave): string {
  return preferenceKeys[wave]
}

export function isValidWinterNoticePreferenceKey(name: string): boolean {
  return validPreferenceKeySet.has(name)
}

/**
 * 若终端设备本地时钟与服务端时钟偏差超过 60 秒，则采用服务端校准偏移量，
 * 避免手机系统时间不准导致错过 07:00 / 15:00 触发窗口。
 */
export function resolveClockOffsetMs(serverNowMs: number | undefined, clientNowMs: number): number {
  if (typeof serverNowMs !== 'number' || !Number.isFinite(serverNowMs) || !Number.isFinite(clientNowMs)) return 0
  const delta = serverNowMs - clientNowMs
  return Math.abs(delta) > clockDriftThresholdMs ? delta : 0
}

export function resolveAdjustedNowMs(clientNowMs: number, clockOffsetMs: number): number {
  if (!Number.isFinite(clientNowMs)) return clientNowMs
  return Number.isFinite(clockOffsetMs) ? clientNowMs + clockOffsetMs : clientNowMs
}

/**
 * 按当前时间戳（ms）返回应生效的自动弹出波次：
 * - 早于 2026-12-27 07:00+08:00：null
 * - [07:00, 15:00)：'morning'
 * - >= 15:00：'post-exam'
 */
export function resolveActiveWinterNoticeWave(nowMs: number): WinterNoticeWave | null {
  if (!Number.isFinite(nowMs) || nowMs < winterNoticeMorningStartMs) return null
  if (nowMs < winterNoticePostExamStartMs) return 'morning'
  return 'post-exam'
}

/**
 * 右上角雪花入口手动重看时的波次选择：
 * - 2026-12-27 15:00+08:00 之前：展示考前冬日雪花弹窗（'morning'）
 * - 2026-12-27 15:00+08:00 及之后：展示考后雪花弹窗（'post-exam'）
 */
export function resolveManualWinterNoticeWave(nowMs: number): WinterNoticeWave {
  if (Number.isFinite(nowMs) && nowMs >= winterNoticePostExamStartMs) return 'post-exam'
  return 'morning'
}

/**
 * 返回下一个触发时间边界（ms），用于标签页常驻跨时间点时准时唤醒；
 * 已进入最后一波后返回 null。
 */
export function nextWinterNoticeBoundaryMs(nowMs: number): number | null {
  if (!Number.isFinite(nowMs)) return null
  if (nowMs < winterNoticeMorningStartMs) return winterNoticeMorningStartMs
  if (nowMs < winterNoticePostExamStartMs) return winterNoticePostExamStartMs
  return null
}

export function isWinterNoticeWaveSeen(
  wave: WinterNoticeWave,
  preferences: Record<string, unknown>,
  localSeen?: ReadonlySet<WinterNoticeWave>,
): boolean {
  if (localSeen?.has(wave)) return true
  return preferences[winterNoticePreferenceKey(wave)] === true
}

export function shouldShowWinterNotice(
  nowMs: number,
  preferences: Record<string, unknown>,
  localSeen?: ReadonlySet<WinterNoticeWave>,
): WinterNoticeWave | null {
  const activeWave = resolveActiveWinterNoticeWave(nowMs)
  if (!activeWave) return null
  return isWinterNoticeWaveSeen(activeWave, preferences, localSeen) ? null : activeWave
}

export function parseWinterNoticePreview(search: string, allowPreview: boolean): WinterNoticeWave | null {
  if (!allowPreview || !search) return null
  const value = new URLSearchParams(search).get('notice_preview')
  if (value === 'morning' || value === 'post-exam') return value
  return null
}

export function parseLocalSeenWaves(raw: unknown): Set<WinterNoticeWave> {
  const seen = new Set<WinterNoticeWave>()
  if (!Array.isArray(raw)) return seen
  for (const item of raw) {
    if (item === 'morning' || item === 'post-exam') seen.add(item)
  }
  return seen
}
