import assert from 'node:assert/strict'
import { test } from 'node:test'
import scheduler from '../../functions/signup-followup/index.mjs'

const makeRequest = (name, path, headers = {}) => new Request('https://scheduler.example.test' + path, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify({
    version: 1,
    invocation_id: 'test-invocation',
    trigger: { type: 'schedule', id: 'trigger-test', name },
    data: { scheduled_at: '2026-11-26T14:00:00Z' },
  }),
})

test('Neon signup follow-up validates the trigger and calls the existing mail endpoint', async (t) => {
  const token = 'test-scheduler-token'
  const previous = process.env.EQB_FOLLOWUP_SCHEDULER_TOKEN
  process.env.EQB_FOLLOWUP_SCHEDULER_TOKEN = token
  t.after(() => {
    if (previous === undefined) delete process.env.EQB_FOLLOWUP_SCHEDULER_TOKEN
    else process.env.EQB_FOLLOWUP_SCHEDULER_TOKEN = previous
  })
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, ...options })
    return Response.json({ sent: 2, more: false })
  })

  const valid = { 'x-neon-trigger-invocation-id': 'test-invocation' }
  assert.equal((await scheduler.fetch(makeRequest('signup-followup-even-hours', '/'))).status, 401)
  assert.equal((await scheduler.fetch(makeRequest('signup-followup-even-hours', '/', {
    'x-neon-trigger-invocation-id': 'different-invocation',
  }))).status, 401)
  assert.equal((await scheduler.fetch(makeRequest('unexpected-trigger', '/', valid))).status, 404)
  assert.equal(calls.length, 0)

  const response = await scheduler.fetch(makeRequest('signup-followup-even-hours', '/', valid))
  assert.equal(response.status, 200)
  assert.equal((await response.json()).sent, 2)
  assert.equal(calls[0].url, 'https://cqu.xiaoweihua.cn/api/internal/signup-followup')
  assert.equal(calls[0].method, 'POST')
  assert.equal(calls[0].headers.authorization, 'Bearer ' + token)
  assert.equal(calls[0].headers['x-eqb-scheduled-at'], '2026-11-26T14:00:00.000Z')
  assert.equal(calls[0].headers['x-eqb-followup-batch'], '0')

  assert.equal((await scheduler.fetch(makeRequest('signup-followup-probe', '/probe', valid))).status, 200)
  assert.equal(calls[1].method, 'HEAD')
})

test('Neon signup follow-up logs structured context without leaking the token on batch failure', async (t) => {
  const token = 'eqb-followup-secret-token-should-never-log'
  const previous = process.env.EQB_FOLLOWUP_SCHEDULER_TOKEN
  process.env.EQB_FOLLOWUP_SCHEDULER_TOKEN = token
  t.after(() => {
    if (previous === undefined) delete process.env.EQB_FOLLOWUP_SCHEDULER_TOKEN
    else process.env.EQB_FOLLOWUP_SCHEDULER_TOKEN = previous
  })
  const errors = []
  t.mock.method(console, 'error', (line) => { errors.push(String(line)) })
  t.mock.method(globalThis, 'fetch', async () => new Response('upstream error', { status: 502 }))

  const valid = { 'x-neon-trigger-invocation-id': 'test-invocation' }
  const response = await scheduler.fetch(makeRequest('signup-followup-even-hours', '/', valid))
  assert.equal(response.status, 503)
  assert.equal(errors.length, 1)
  assert.equal(errors[0].includes(token), false)
  const logged = JSON.parse(errors[0])
  assert.equal(logged.operation, 'signup_followup_schedule')
  assert.equal(logged.probe, false)
  assert.equal(logged.scheduledAt, '2026-11-26T14:00:00.000Z')
  assert.equal(logged.batch, 0)
  assert.equal(logged.sent, 0)
  assert.equal(logged.status, 502)
  assert.equal(logged.complete, false)
  assert.equal(typeof logged.error, 'string')
})
