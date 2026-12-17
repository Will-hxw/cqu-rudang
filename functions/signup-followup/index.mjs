import { setTimeout as wait } from 'node:timers/promises'
import { parseTriggerDelivery } from '@neon/functions/triggers'

const endpoint = 'https://cqu.xiaoweihua.cn/api/internal/signup-followup'
const scheduleName = 'signup-followup-even-hours'
const probeName = 'signup-followup-probe'

const scheduler = {
  async fetch(request) {
    if (request.method !== 'POST') return new Response(null, { status: 405 })
    const parsed = await parseTriggerDelivery(request)
    if (!parsed.ok) return new Response(null, { status: parsed.error === 'invalid_body' ? 400 : 401 })

    const { invocation } = parsed
    const path = new URL(request.url).pathname
    const probe = path === '/probe' && invocation.trigger.name === probeName
    if (invocation.type !== 'schedule' || (!probe && (path !== '/' || invocation.trigger.name !== scheduleName))) {
      return new Response(null, { status: 404 })
    }

    const token = process.env.EQB_FOLLOWUP_SCHEDULER_TOKEN
    if (!token) return new Response(null, { status: 503 })
    const authorization = 'Bearer ' + token
    const fail = (message, status) => Object.assign(new Error(message), { status })
    let scheduledAt = null
    let batch = null
    let sent = 0

    try {
      if (probe) {
        const response = await fetch(endpoint, {
          method: 'HEAD', headers: { authorization }, redirect: 'error', signal: AbortSignal.timeout(15000),
        })
        if (!response.ok) throw fail('Probe rejected', response.status)
        console.log(JSON.stringify({ operation: 'signup_followup_probe', ok: true }))
        return Response.json({ ok: true })
      }

      scheduledAt = new Date(invocation.data.scheduledAt).toISOString()
      for (batch = 0; batch < 10; batch++) {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            authorization,
            'x-eqb-scheduled-at': scheduledAt,
            'x-eqb-followup-batch': String(batch),
          },
          redirect: 'error',
          signal: AbortSignal.timeout(28000),
        })
        if (!response.ok) throw fail('Scheduled delivery rejected', response.status)
        const result = await response.json()
        if (!Number.isInteger(result?.sent) || result.sent < 0 || typeof result.more !== 'boolean') {
          throw fail('Unexpected delivery result', response.status)
        }
        sent += result.sent
        if (!result.more) {
          const summary = { operation: 'signup_followup_schedule', scheduledAt, sent, complete: true }
          console.log(JSON.stringify(summary))
          return Response.json(summary)
        }
        if (batch < 9) await wait(4000)
      }
      console.error(JSON.stringify({ operation: 'signup_followup_schedule', scheduledAt, sent, complete: false }))
      return new Response(null, { status: 503 })
    } catch (error) {
      console.error(JSON.stringify({
        operation: 'signup_followup_schedule',
        probe,
        ...(scheduledAt ? { scheduledAt } : {}),
        ...(batch !== null ? { batch } : {}),
        sent,
        ...(typeof error?.status === 'number' ? { status: error.status } : {}),
        error: error instanceof Error ? error.message : 'Unexpected error',
        complete: false,
      }))
      return new Response(null, { status: 503 })
    }
  },
}

export default scheduler
