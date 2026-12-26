import 'server-only'
import { createAiAnnouncement, postAiPublicBroadcast } from './chat'
import { isLoopbackDatabase, query } from './db'

type ClaimedBroadcast = {
  key: string
  body: string
  mentionAll: boolean
  announcementTitle: string | null
  announcementBody: string | null
  announcementId: string | null
}

const lazyCheckIntervalMs = 15_000
let lastLazyCheckMs = 0
let inFlightDelivery: Promise<{ delivered: string[] }> | null = null

async function runScheduledBroadcastDelivery(now: Date): Promise<{ delivered: string[] }> {
  const nowIso = now.toISOString()

  // Recover any stale claim left behind by an abrupt serverless recycle before sending.
  await query(`
    UPDATE scheduled_chat_broadcasts
    SET status = 'pending', updated_at = clock_timestamp()
    WHERE status = 'sending'
      AND chat_message_id IS NULL
      AND updated_at < $1::timestamptz - interval '3 minutes'
  `, [nowIso])

  const claimed = await query<ClaimedBroadcast>(`
    UPDATE scheduled_chat_broadcasts
    SET status = 'sending', updated_at = clock_timestamp()
    WHERE key IN (
      SELECT key
      FROM scheduled_chat_broadcasts
      WHERE status = 'pending'
        AND scheduled_at <= $1::timestamptz
        AND (expires_at IS NULL OR expires_at > $1::timestamptz)
      ORDER BY scheduled_at ASC
      FOR UPDATE SKIP LOCKED
    )
    RETURNING
      key,
      body,
      mention_all AS "mentionAll",
      announcement_title AS "announcementTitle",
      announcement_body AS "announcementBody",
      announcement_id::text AS "announcementId"
  `, [nowIso])

  const delivered: string[] = []
  for (const row of claimed) {
    try {
      let announcementId = row.announcementId
      if (!announcementId && row.announcementTitle && row.announcementBody) {
        const created = await createAiAnnouncement(row.announcementTitle, row.announcementBody)
        announcementId = created.id
        await query(
          'UPDATE scheduled_chat_broadcasts SET announcement_id = $2::bigint, updated_at = clock_timestamp() WHERE key = $1',
          [row.key, announcementId],
        )
      }

      const posted = await postAiPublicBroadcast(row.body, row.mentionAll)
      if (!posted) {
        await query(
          `UPDATE scheduled_chat_broadcasts
           SET status = 'pending', updated_at = clock_timestamp()
           WHERE key = $1 AND chat_message_id IS NULL`,
          [row.key],
        )
        continue
      }

      await query(
        `UPDATE scheduled_chat_broadcasts
         SET status = 'sent',
             chat_message_id = $2::bigint,
             announcement_id = COALESCE(announcement_id, $3::bigint),
             sent_at = clock_timestamp(),
             updated_at = clock_timestamp()
         WHERE key = $1`,
        [row.key, posted.id, announcementId],
      )
      delivered.push(row.key)
    } catch (cause) {
      await query(
        `UPDATE scheduled_chat_broadcasts
         SET status = 'pending', updated_at = clock_timestamp()
         WHERE key = $1 AND chat_message_id IS NULL`,
        [row.key],
      ).catch(() => {})
      console.error(JSON.stringify({
        operation: 'scheduled_chat_broadcast_error',
        key: row.key,
        error: cause instanceof Error ? cause.message : 'Unexpected error',
      }))
    }
  }

  return { delivered }
}

/**
 * 幂等派发所有已到点的定时 AI 群聊消息 / 群公告。
 * - `force: true`（供定时任务调用）立即查库派发；
 * - `force: false`（供群聊/未读轮询附带唤醒）按 15 秒内存节流，避免增加数据库压力。
 */
export async function deliverDueScheduledBroadcasts(options?: { force?: boolean; now?: Date }): Promise<{ delivered: string[] }> {
  const force = options?.force === true
  const now = options?.now ?? new Date()
  if (!force && !isLoopbackDatabase()) {
    const currentMs = now.getTime()
    if (currentMs - lastLazyCheckMs < lazyCheckIntervalMs) return { delivered: [] }
    lastLazyCheckMs = currentMs
  }
  if (inFlightDelivery) return inFlightDelivery
  const task = runScheduledBroadcastDelivery(now).finally(() => {
    if (inFlightDelivery === task) inFlightDelivery = null
  })
  inFlightDelivery = task
  return task
}

export async function triggerDueScheduledBroadcastsSafely(options?: { force?: boolean; now?: Date }) {
  try {
    return await deliverDueScheduledBroadcasts(options)
  } catch (cause) {
    console.error(JSON.stringify({
      operation: 'scheduled_chat_broadcast_check_failed',
      error: cause instanceof Error ? cause.message : 'Unexpected error',
    }))
    return { delivered: [] as string[] }
  }
}
