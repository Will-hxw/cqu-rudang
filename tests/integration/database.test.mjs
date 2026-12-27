import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { copyFile, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { after, before, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import pg from 'pg'
import { migrate } from '../../scripts/database/migrate.mjs'
import { reviewFixture, seedQuestions } from './fixture.mjs'

const testUrl = process.env.TEST_DATABASE_URL
if (!testUrl) throw new Error('Set TEST_DATABASE_URL to a development PostgreSQL cluster with CREATEDB permission.')

const admin = new pg.Client({ connectionString: testUrl })
const databaseName = `eqb_test_${randomBytes(8).toString('hex')}`
const isolatedUrl = new URL(testUrl)
isolatedUrl.pathname = '/' + databaseName
const pool = new pg.Pool({ connectionString: isolatedUrl.href, max: 8 })
let questions
let created = false
const countMigration = '007_exam_question_count.sql'
const consistencyMigration = '010_exam_wrong_book_consistency.sql'
const followupMigration = '011_signup_followup_email.sql'
const shuffleMigration = '017_shuffle_exam_replays.sql'

async function migrateBefore(client, boundary) {
  const migrations = new URL('../../db/migrations/', import.meta.url)
  const prior = await mkdtemp(join(tmpdir(), 'eqb-migrations-'))
  try {
    const directory = pathToFileURL(prior + sep)
    const files = (await readdir(migrations)).filter(file => /^\d{3}_[a-z0-9_]+\.sql$/.test(file) && file < boundary)
    await Promise.all(files.map(file => copyFile(new URL(file, migrations), new URL(file, directory))))
    return await migrate(client, directory)
  } finally {
    await rm(prior, { recursive: true, force: true })
  }
}

before(async () => {
  await admin.connect()
  await admin.query(`CREATE DATABASE ${databaseName}`)
  created = true
  const client = await pool.connect()
  try {
    assert.ok((await migrateBefore(client, countMigration)).includes('006_exams.sql'))
    await client.query('BEGIN')
    const topics = JSON.parse(await readFile(new URL('../../content/topics.json', import.meta.url), 'utf8'))
    for (const [position, { id, name, scopeNote, active }] of topics.entries()) {
      await client.query('INSERT INTO topics (id, name, scope_note, sort_order, active) VALUES ($1, $2, $3, $4, $5)',
        [id, name, scopeNote, position + 1, active])
    }
    questions = await seedQuestions(client)
    await client.query('COMMIT')
  } finally {
    client.release()
  }
})

after(async () => {
  await pool.end()
  if (created) await admin.query(`DROP DATABASE ${databaseName}`)
  await admin.end()
})

test('approved topics load in the requested order', async () => {
  const { rows } = await pool.query('SELECT id FROM topics ORDER BY sort_order')
  assert.deepEqual(rows.map(({ id }) => id), [
    't01', 't06', 't07', 't08', 't02', 't03', 't04', 't10',
    't13', 't14', 't05', 't11', 't09', 't12', 't15',
  ])
})

test('publication requires matching separate reviews and locks approved content', async () => {
  const item = questions[0]
  await assert.rejects(pool.query("UPDATE questions SET status = 'published' WHERE id = $1", [item.id]), /two separate matching reviews/)
  await reviewFixture(pool, item)
  await pool.query("UPDATE question_options SET rationale = '修改后需要重审' WHERE question_id = $1 AND id = $2", [item.id, item.correct])
  await assert.rejects(pool.query("UPDATE questions SET status = 'approved' WHERE id = $1", [item.id]), /two separate matching reviews/)
  await pool.query('DELETE FROM question_reviews WHERE question_id = $1', [item.id])
  for (const question of questions) {
    await reviewFixture(pool, question)
    await pool.query("UPDATE questions SET status = 'published' WHERE id = $1", [question.id])
  }
  await assert.rejects(pool.query('DELETE FROM question_answers WHERE question_id = $1', [item.id]), /Return the question to review/)
  await assert.rejects(pool.query("UPDATE questions SET stem = '修改' WHERE id = $1", [item.id]), /Return the question to review/)
  const { rows: [{ count }] } = await pool.query("SELECT count(*)::int FROM questions WHERE status = 'published'")
  assert.equal(count, 52)
})

test('legacy practice retries are idempotent before the wrong-book migration', async () => {
  const [item] = questions
  const event = { eventId: randomUUID(), questionId: item.id, optionIds: [item.wrong] }
  const record = (owner, entry) => pool.query('SELECT record_practice_batch($1, $2) AS results', [owner, JSON.stringify([entry])])
  const progress = async owner => (await pool.query(
    'SELECT attempt_count, is_wrong FROM question_progress WHERE user_id = $1 AND question_id = $2',
    [owner, item.id],
  )).rows[0]
  const results = await Promise.all(Array.from({ length: 8 }, () => record('practice-a', event)))
  for (const result of results) assert.equal(result.rows[0].results[0].status, 'saved')
  assert.deepEqual(await progress('practice-a'), { attempt_count: 1, is_wrong: true })
  assert.equal(await progress('practice-b'), undefined)
  const conflict = await record('practice-a', { ...event, optionIds: [item.correct] })
  assert.equal(conflict.rows[0].results[0].status, 'conflict')
  await record('practice-a', { ...event, eventId: randomUUID(), optionIds: [item.correct] })
  assert.deepEqual(await progress('practice-a'), { attempt_count: 2, is_wrong: true })
  await record('practice-a', { ...event, eventId: randomUUID(), optionIds: [item.correct] })
  assert.deepEqual(await progress('practice-a'), { attempt_count: 3, is_wrong: false })
})

test('migration preserves an in-progress 50-question draft and submitted exam snapshots', async () => {
  const selected = questions.slice(0, 50)
  const ids = selected.map(({ id }) => id)
  const marks = [ids[49]]
  const answers = JSON.stringify({ [ids[49]]: [selected[49].correct] })
  for (const [owner, submit] of [['legacy-draft', false], ['legacy-submitted', true]]) {
    const { rows: [{ id }] } = await pool.query('SELECT start_exam($1, $2) AS id', [owner, ids])
    const { rows: [{ status }] } = await pool.query('SELECT update_exam($1, $2, 0, 49, $3, $4, $5) AS status',
      [owner, id, marks, answers, submit])
    assert.equal(status, 'ok')
  }
  const existing = `SELECT s.*, (SELECT jsonb_agg(i ORDER BY i.position) FROM exam_items i WHERE i.exam_id = s.id) AS items
    FROM exam_sessions s WHERE s.user_id IN ('legacy-draft', 'legacy-submitted') ORDER BY s.user_id`
  const { rows: prior } = await pool.query(existing)
  const client = await pool.connect()
  try {
    assert.ok((await migrateBefore(client, consistencyMigration)).includes(countMigration))
  } finally {
    client.release()
  }
  const { rows: migrated } = await pool.query(existing)
  assert.deepEqual(migrated, prior.map(row => ({ ...row, question_count: 50, replay_of: null })))
  assert.deepEqual(migrated.map(({ items }) => items.map(({ question_id }) => question_id)), [ids, ids])
  const { rows: [{ status }] } = await pool.query('SELECT update_exam($1, $2, 1, 49, $3, $4, true) AS status',
    ['legacy-draft', prior[0].id, marks, answers])
  assert.equal(status, 'ok')
})

test('migration restores omitted exam items while preserving a later manual removal', async () => {
  const owner = 'omitted-exam-fixture'
  const [untouched, removed, practiced] = questions
  for (const [item, selection] of [[removed, removed.wrong], [practiced, practiced.correct]]) {
    await pool.query('SELECT record_practice_batch($1,$2)', [owner, JSON.stringify([
      { eventId: randomUUID(), questionId: item.id, optionIds: [selection] },
    ])])
  }
  const { rows: [{ id }] } = await pool.query('SELECT start_exam($1,$2) AS id', [owner, [untouched.id, removed.id, practiced.id]])
  const submit = "SELECT update_exam($1,$2,0,0,ARRAY[]::uuid[],'{}',true) AS status"
  assert.equal((await pool.query(submit, [owner, id])).rows[0].status, 'ok')
  const attempts = () => pool.query("SELECT question_id, selection, correct FROM attempts WHERE user_id=$1 AND mode='exam'", [owner])
  assert.equal((await attempts()).rowCount, 0)
  await pool.query('UPDATE question_progress SET is_wrong=false, updated_at=clock_timestamp() WHERE user_id=$1 AND question_id=$2', [owner, removed.id])
  const client = await pool.connect()
  try {
    assert.deepEqual(await migrateBefore(client, followupMigration), [consistencyMigration])
    assert.deepEqual(await migrateBefore(client, followupMigration), [])
  } finally {
    client.release()
  }
  const progress = async ({ id: itemId }) => (await pool.query(
    'SELECT attempt_count, is_wrong FROM question_progress WHERE user_id=$1 AND question_id=$2', [owner, itemId],
  )).rows[0]
  assert.deepEqual(await progress(untouched), { attempt_count: 1, is_wrong: true })
  assert.deepEqual(await progress(removed), { attempt_count: 1, is_wrong: false })
  assert.deepEqual(await progress(practiced), { attempt_count: 2, is_wrong: true })
  const { rows } = await attempts()
  assert.deepEqual(new Set(rows.map(row => row.question_id)), new Set([untouched.id, practiced.id]))
  assert.ok(rows.every(row => row.correct === false && row.selection.length === 0))
  assert.equal((await pool.query(submit, [owner, id])).rows[0].status, 'ok')
  assert.equal((await attempts()).rowCount, 2)
})

test('50-item exam retains option IDs, rejects other owners and stale drafts, and grades retries once', async () => {
  const selected = questions.slice(0, 50)
  const ids = selected.map(({ id }) => id)
  const starts = await Promise.all(Array.from({ length: 4 }, () => pool.query(
    'SELECT start_exam($1, $2) AS id', ['exam-a', ids],
  )))
  const id = starts[0].rows[0].id
  assert.ok(id)
  assert.ok(starts.every(result => result.rows[0].id === id))
  const responses = { [selected[0].id]: [selected[0].correct], [selected[1].id]: [selected[1].wrong] }
  const update = async (owner, revision, answers, submit) => (await pool.query(
    'SELECT update_exam($1, $2, $3, 1, $4, $5, $6) AS status',
    [owner, id, revision, [selected[0].id], JSON.stringify(answers), submit],
  )).rows[0].status
  assert.equal(await update('exam-b', 0, responses, false), 'missing')
  assert.equal(await update('exam-a', 0, { [selected[0].id]: [selected[1].correct] }, false), 'invalid')
  assert.equal(await update('exam-a', 0, responses, false), 'ok')
  assert.equal(await update('exam-a', 0, responses, false), 'stale')
  assert.deepEqual(await Promise.all([update('exam-a', 1, responses, true), update('exam-a', 1, responses, true)]), ['ok', 'ok'])
  const { rows: [session] } = await pool.query('SELECT score, status, revision FROM exam_sessions WHERE id = $1', [id])
  assert.deepEqual(session, { score: 1, status: 'submitted', revision: 2 })
  const { rows: [{ count }] } = await pool.query("SELECT count(*)::int FROM attempts WHERE user_id = 'exam-a'")
  assert.equal(count, 50)
})

test('first practice and every wrong exam pin a question until manual removal', async () => {
  const owner = 'new-wrong-rules'
  const [first, second, skipped] = questions
  const practice = ({ id }, option) => pool.query('SELECT record_practice_batch($1, $2) AS results', [
    owner, JSON.stringify([{ eventId: randomUUID(), questionId: id, optionIds: [option] }]),
  ])
  const state = async ({ id }) => (await pool.query(
    'SELECT attempt_count, is_wrong FROM question_progress WHERE user_id=$1 AND question_id=$2', [owner, id],
  )).rows[0]
  const remove = ({ id }) => pool.query('UPDATE question_progress SET is_wrong=false WHERE user_id=$1 AND question_id=$2', [owner, id])
  await practice(first, first.correct)
  await practice(first, first.wrong)
  assert.deepEqual(await state(first), { attempt_count: 2, is_wrong: false })
  await practice(second, second.wrong)
  await practice(second, second.correct)
  await practice(second, second.correct)
  assert.deepEqual(await state(second), { attempt_count: 3, is_wrong: true })
  await remove(second)
  await practice(second, second.wrong)
  assert.equal((await state(second)).is_wrong, false)

  async function examWith(option) {
    const { rows: [{ id }] } = await pool.query('SELECT start_exam($1,$2) AS id', [owner, [first.id, skipped.id]])
    const sql = 'SELECT update_exam($1,$2,0,0,ARRAY[]::uuid[],$3,true) AS status'
    const args = [owner, id, JSON.stringify({ [first.id]: [option] })]
    assert.equal((await pool.query(sql, args)).rows[0].status, 'ok')
    assert.equal((await pool.query(sql, args)).rows[0].status, 'ok')
  }
  await examWith(first.wrong)
  await examWith(first.correct)
  assert.deepEqual(await state(first), { attempt_count: 4, is_wrong: true })
  await remove(first)
  assert.equal((await state(first)).is_wrong, false)
  await examWith(first.wrong)
  assert.deepEqual(await state(first), { attempt_count: 5, is_wrong: true })
  assert.deepEqual(await state(skipped), { attempt_count: 3, is_wrong: true })
})

test('52-item exams support the last position and scores beyond 50 without changing the snapshot', async () => {
  const ids = questions.map(({ id }) => id)
  const answers = JSON.stringify(Object.fromEntries(questions.map(({ id, correct }) => [id, [correct]])))
  const { rows: [{ id }] } = await pool.query('SELECT start_exam($1, $2) AS id', ['exam-52', ids])
  assert.ok(id)
  assert.equal((await pool.query('SELECT start_exam($1, $2) AS id', ['exam-52', ids.slice(0, 1)])).rows[0].id, id)
  const { rows: [{ ordered }] } = await pool.query(
    'SELECT array_agg(question_id ORDER BY position) AS ordered FROM exam_items WHERE exam_id = $1', [id])
  assert.deepEqual(ordered, ids)

  const update = async (position, revision, submit) => (await pool.query(
    'SELECT update_exam($1, $2, $3, $4, $5, $6, $7) AS status',
    ['exam-52', id, revision, position, ids, answers, submit],
  )).rows[0].status
  assert.equal(await update(52, 0, false), 'invalid_position')
  assert.equal(await update(51, 0, false), 'ok')
  assert.equal(await update(51, 1, true), 'ok')
  assert.equal(await update(51, 1, true), 'ok')
  const { rows: [session] } = await pool.query('SELECT question_count, score, status, revision, position FROM exam_sessions WHERE id = $1', [id])
  assert.deepEqual(session, { question_count: 52, score: 52, status: 'submitted', revision: 2, position: 51 })
  const { rows: [{ count }] } = await pool.query("SELECT count(*)::int FROM attempts WHERE user_id = 'exam-52'")
  assert.equal(count, 52)
})

test('follow-up claims new accounts once after 24 hours or 61 actual answers', async () => {
  const client = await pool.connect()
  try {
    assert.deepEqual(await migrateBefore(client, '012'), [followupMigration])
  } finally {
    client.release()
  }

  await pool.query(`
    CREATE SCHEMA neon_auth;
    CREATE TABLE neon_auth."user" (
      id text PRIMARY KEY, email text NOT NULL, "emailVerified" boolean NOT NULL, "createdAt" timestamptz NOT NULL
    );
    UPDATE schema_migrations SET applied_at = now() - interval '2 days' WHERE file = '011_signup_followup_email.sql';
    INSERT INTO neon_auth."user" VALUES
      ('followup-old', 'old@example.test', true, now() - interval '3 days'),
      ('followup-aged', 'aged@example.test', true, now() - interval '24 hours 1 minute'),
      ('followup-unverified', 'unverified@example.test', false, now() - interval '25 hours'),
      ('followup-young', 'young@example.test', true, now() - interval '1 hour');
  `)

  const claim = async () => (await pool.query('SELECT * FROM claim_signup_followup()')).rows
  assert.deepEqual(await claim(), [])
  await pool.query(`
    UPDATE signup_followup_deliveries SET verified_at = now() - interval '24 hours 1 minute'
    WHERE user_id = 'followup-aged'
  `)
  const competing = await Promise.all(Array.from({ length: 8 }, claim))
  assert.deepEqual(competing.flat(), [{ user_id: 'followup-aged', email: 'aged@example.test', attempts: 1 }])
  assert.deepEqual(await claim(), [])

  const [question] = questions
  await pool.query("INSERT INTO profiles (user_id) VALUES ('followup-young')")
  await pool.query(`
    INSERT INTO attempts (user_id, event_id, question_id, selection, correct, mode)
      SELECT 'followup-young', gen_random_uuid(), $1, ARRAY[$2::uuid], true, 'practice' FROM generate_series(1, 60)
  `, [question.id, question.correct])
  await pool.query(`
    INSERT INTO attempts (user_id, event_id, question_id, selection, correct, mode)
      VALUES ('followup-young', gen_random_uuid(), $1, '{}', false, 'exam')
  `, [question.id])
  assert.deepEqual(await claim(), [])
  await pool.query(`
    INSERT INTO attempts (user_id, event_id, question_id, selection, correct, mode)
      VALUES ('followup-young', gen_random_uuid(), $1, ARRAY[$2::uuid], true, 'exam')
  `, [question.id, question.correct])
  assert.deepEqual(await claim(), [{ user_id: 'followup-young', email: 'young@example.test', attempts: 1 }])

  await pool.query(`
    UPDATE signup_followup_deliveries SET state = 'sent' WHERE user_id = 'followup-aged';
    UPDATE signup_followup_deliveries
      SET state = 'retryable', failure = 'smtp_auth', retry_at = now() + interval '1 hour'
      WHERE user_id = 'followup-young';
  `)
  assert.deepEqual(await claim(), [])
  await pool.query(`
    UPDATE signup_followup_deliveries
      SET retry_at = now() - interval '1 minute', updated_at = now() - interval '1 hour 1 minute'
      WHERE user_id = 'followup-young'
  `)
  assert.deepEqual(await claim(), [{ user_id: 'followup-young', email: 'young@example.test', attempts: 2 }])
  await pool.query("UPDATE signup_followup_deliveries SET state = 'uncertain' WHERE user_id = 'followup-young'")
  assert.deepEqual(await claim(), [])
})

test('follow-up enrolls accounts in the launch gap after verification without resetting delivery state', async () => {
  const client = await pool.connect()
  try {
    assert.ok((await migrateBefore(client, shuffleMigration)).includes('016_signup_followup_launch_gap.sql'))
  } finally {
    client.release()
  }

  await pool.query(`
    UPDATE schema_migrations SET applied_at = '2026-11-25 10:44:47.782+00'
    WHERE file = '011_signup_followup_email.sql';
    INSERT INTO neon_auth."user" VALUES
      ('gap-before', 'before@example.test', true, '2026-11-25 10:21:19.762899+00'),
      ('gap-start', 'start@example.test', true, '2026-11-25 10:21:19.7629+00'),
      ('gap-unverified', 'verify@example.test', false, '2026-11-25 10:42:00+00'),
      ('gap-end', 'after@example.test', true, '2026-11-25 10:44:47.782+00');
    SELECT enqueue_signup_followups();
  `)
  const enrollments = async () => (await pool.query(`
    SELECT user_id, state, attempts FROM signup_followup_deliveries
    WHERE user_id LIKE 'gap-%' ORDER BY user_id
  `)).rows
  assert.deepEqual(await enrollments(), [
    { user_id: 'gap-end', state: 'waiting', attempts: 0 },
    { user_id: 'gap-start', state: 'waiting', attempts: 0 },
  ])
  await pool.query(`
    UPDATE signup_followup_deliveries SET state = 'sent', attempts = 1 WHERE user_id = 'gap-start';
    UPDATE neon_auth."user" SET "emailVerified" = true WHERE id = 'gap-unverified';
    SELECT * FROM claim_signup_followup();
  `)
  assert.deepEqual(await enrollments(), [
    { user_id: 'gap-end', state: 'waiting', attempts: 0 },
    { user_id: 'gap-start', state: 'sent', attempts: 1 },
    { user_id: 'gap-unverified', state: 'waiting', attempts: 0 },
  ])
})

test('replay migration preserves existing drafts and shuffles new replays at the smallest paper sizes', async () => {
  const owner = 'exam-replay-migration'
  const ids = questions.slice(0, 2).map(({ id }) => id)
  const start = async (items) => (await pool.query('SELECT start_exam($1, $2) AS id', [owner, items])).rows[0].id
  const replay = async (source) => (await pool.query('SELECT exam_id FROM replay_exam($1, $2)', [owner, source])).rows[0].exam_id
  const order = async (id) => (await pool.query(
    'SELECT array_agg(question_id ORDER BY position) AS ordered FROM exam_items WHERE exam_id = $1', [id],
  )).rows[0].ordered
  const submit = async (id) => assert.equal((await pool.query(
    "SELECT update_exam($1, $2, 0, 0, '{}'::uuid[], '{}'::jsonb, true) AS status", [owner, id],
  )).rows[0].status, 'ok')

  const source = await start(ids)
  await submit(source)
  const legacyDraft = await replay(source)
  assert.deepEqual(await order(legacyDraft), ids)
  const client = await pool.connect()
  try {
    assert.equal((await migrate(client))[0], shuffleMigration)
  } finally {
    client.release()
  }

  assert.equal(await replay(source), legacyDraft)
  assert.deepEqual(await order(legacyDraft), ids)
  await submit(legacyDraft)

  const shuffled = await replay(source)
  assert.notEqual(shuffled, legacyDraft)
  assert.deepEqual(await order(shuffled), [ids[1], ids[0]])
  await submit(shuffled)
  const replayOfReplay = await replay(shuffled)
  assert.deepEqual(await order(replayOfReplay), ids)
  assert.deepEqual(await order(source), ids)
  await submit(replayOfReplay)

  const single = await start(ids.slice(0, 1))
  await submit(single)
  const singleReplay = await replay(single)
  assert.notEqual(singleReplay, single)
  assert.deepEqual(await order(singleReplay), ids.slice(0, 1))
})

test('retirement clears live state, preserves grades, and excludes the retired item from new replays', async () => {
  const owner = 'retired-exam-questions'
  const [removed, kept] = questions.slice(3, 5)
  const query = async (sql, params) => (await pool.query(sql, params)).rows[0]
  const start = async () => (await query('SELECT start_exam($1,$2) AS id', [owner, [removed.id, kept.id]])).id
  const submit = async (id) => (await query(
    "SELECT update_exam($1,$2,0,0,'{}'::uuid[],$3,true) AS status",
    [owner, id, JSON.stringify({ [removed.id]: [removed.correct], [kept.id]: [kept.correct] })],
  )).status
  const source = await start()
  assert.equal(await submit(source), 'ok')
  assert.equal((await query('SELECT set_favorite($1,$2,true) AS ok', [owner, removed.id])).ok, true)
  const draft = await start()
  const reserved = await query('SELECT position FROM question_bank_positions WHERE question_id=$1', [removed.id])
  assert.ok(reserved.position > 0)
  await pool.query("UPDATE questions SET status='quarantined' WHERE id=$1", [removed.id])
  assert.equal(await query('SELECT 1 FROM active_bank_questions WHERE id=$1', [removed.id]), undefined)
  assert.equal(await query('SELECT 1 FROM favorites WHERE user_id=$1 AND question_id=$2', [owner, removed.id]), undefined)
  assert.equal(await query('SELECT 1 FROM question_progress WHERE user_id=$1 AND question_id=$2', [owner, removed.id]), undefined)
  assert.equal(await submit(draft), 'ok')
  assert.equal((await query('SELECT score FROM exam_sessions WHERE id=$1', [draft])).score, 2)
  assert.equal((await query('SELECT count(*)::int AS total FROM attempts WHERE user_id=$1 AND question_id=$2', [owner, removed.id])).total, 1)
  assert.deepEqual(await query('SELECT position FROM question_bank_positions WHERE question_id=$1', [removed.id]), reserved)
  assert.equal((await query('SELECT exam_snapshot($1,$2) AS exam', [owner, source])).exam.items.length, 2)
  const replay = await query('SELECT exam_id, outcome FROM replay_exam($1,$2)', [owner, source])
  assert.equal(replay.outcome, 'ok')
  const snapshot = (await query('SELECT exam_snapshot($1,$2) AS exam', [owner, replay.exam_id])).exam
  assert.deepEqual(snapshot.items.map(({ id }) => id), [kept.id])
})

test('follow-up starts at 20 actual answers and permanently skips previously emailed accounts after migration 033', async () => {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const [question] = questions
    const addAnswers = (userId, count) => client.query(`
      INSERT INTO attempts (user_id, event_id, question_id, selection, correct, mode)
        SELECT $1, gen_random_uuid(), $2, ARRAY[$3::uuid], true, 'practice'
        FROM generate_series(1, $4)
    `, [userId, question.id, question.correct, count])

    await client.query(`
      TRUNCATE neon_auth."user", signup_followup_deliveries;
      ALTER TABLE neon_auth."user" ADD COLUMN IF NOT EXISTS "updatedAt" timestamptz NOT NULL DEFAULT now();
      INSERT INTO neon_auth."user" (id, email, "emailVerified", "createdAt", "updatedAt") VALUES
        ('threshold-old', 'below@example.test', true, now() - interval '3 days', now() - interval '3 days'),
        ('threshold-exact', 'exact@example.test', true, now() - interval '1 hour', now() - interval '1 hour'),
        ('threshold-over', 'over@example.test', true, now(), now()),
        ('threshold-sent', 'sent@example.test', true, now() - interval '3 days', now() - interval '3 days'),
        ('dec24-already-sent', 'dec24-sent@example.test', true, TIMESTAMPTZ '2026-12-18 09:00:00+08', TIMESTAMPTZ '2026-12-18 09:00:00+08'),
        ('threshold-unverified', 'unverified@example.test', false, now() - interval '3 days', now() - interval '3 days');
      INSERT INTO signup_followup_deliveries (user_id, state, attempts, verified_at, retry_at) VALUES
        ('threshold-old', 'retryable', 1, now() - interval '3 days', now() - interval '1 hour'),
        ('threshold-sent', 'sent', 1, now() - interval '3 days', NULL),
        ('dec24-already-sent', 'sent', 1, TIMESTAMPTZ '2026-12-18 09:00:00+08', NULL);
      INSERT INTO profiles (user_id) SELECT id FROM neon_auth."user";
    `)
    await addAnswers('threshold-old', 19)
    await addAnswers('threshold-exact', 20)
    await addAnswers('threshold-over', 21)
    await addAnswers('threshold-sent', 25)
    // Pre-existing account that already received the Dec 24 email later crosses 20 answers: must NEVER be re-sent.
    await addAnswers('dec24-already-sent', 25)
    await client.query(`
      INSERT INTO attempts (user_id, event_id, question_id, selection, correct, mode)
      VALUES ('threshold-old', gen_random_uuid(), $1, '{}', false, 'exam')
    `, [question.id])

    const claim = async () => (await client.query('SELECT * FROM claim_signup_followup(true)')).rows
    assert.deepEqual(await claim(), [{ user_id: 'threshold-exact', email: 'exact@example.test', attempts: 1 }])
    assert.deepEqual(await claim(), [{ user_id: 'threshold-over', email: 'over@example.test', attempts: 1 }])
    assert.deepEqual(await claim(), [])

    const { rows } = await client.query('SELECT user_id, state, attempts FROM signup_followup_deliveries ORDER BY user_id')
    assert.deepEqual(rows, [
      { user_id: 'dec24-already-sent', state: 'sent', attempts: 1 },
      { user_id: 'threshold-exact', state: 'sending', attempts: 1 },
      { user_id: 'threshold-old', state: 'retryable', attempts: 1 },
      { user_id: 'threshold-over', state: 'sending', attempts: 1 },
      { user_id: 'threshold-sent', state: 'sent', attempts: 1 },
    ])

    // Explicit p_enqueue=false skips enrolling newly verified users until enqueue_signup_followups() runs.
    await client.query(`
      INSERT INTO neon_auth."user" (id, email, "emailVerified", "createdAt", "updatedAt")
      VALUES ('threshold-late', 'late@example.test', true, now(), now());
      INSERT INTO profiles (user_id) VALUES ('threshold-late');
    `)
    await addAnswers('threshold-late', 20)
    assert.deepEqual((await client.query('SELECT * FROM claim_signup_followup(false)')).rows, [])
    await client.query('SELECT enqueue_signup_followups()')
    assert.deepEqual((await client.query('SELECT * FROM claim_signup_followup(false)')).rows, [
      { user_id: 'threshold-late', email: 'late@example.test', attempts: 1 },
    ])
    await client.query("UPDATE signup_followup_deliveries SET state = 'sent' WHERE user_id = 'threshold-late'")
    await addAnswers('threshold-late', 15)
    assert.deepEqual(await claim(), [])
  } finally {
    await client.query('ROLLBACK')
    client.release()
  }
})

test('migration 030 reconciles historical unanswered exam items and migration 038 keeps new unanswered exam items out of the wrong book', async () => {
  const [untouched, removed, practiced] = questions
  const progress = async (owner, { id }) => (await pool.query(
    'SELECT attempt_count, is_wrong, updated_at FROM question_progress WHERE user_id=$1 AND question_id=$2',
    [owner, id],
  )).rows[0]

  // Historical reconciliation from migration 030 on rows created under migration 010 remains untouched by 038.
  const omittedUntouched = await progress('omitted-exam-fixture', untouched)
  assert.deepEqual({ attempt_count: omittedUntouched.attempt_count, is_wrong: omittedUntouched.is_wrong }, { attempt_count: 0, is_wrong: true })
  const omittedRemoved = await progress('omitted-exam-fixture', removed)
  assert.deepEqual({ attempt_count: omittedRemoved.attempt_count, is_wrong: omittedRemoved.is_wrong }, { attempt_count: 1, is_wrong: false })
  const omittedPracticed = await progress('omitted-exam-fixture', practiced)
  assert.deepEqual({ attempt_count: omittedPracticed.attempt_count, is_wrong: omittedPracticed.is_wrong }, { attempt_count: 1, is_wrong: true })
  const historicalSkipped = await progress('new-wrong-rules', practiced)
  assert.deepEqual({ attempt_count: historicalSkipped.attempt_count, is_wrong: historicalSkipped.is_wrong }, { attempt_count: 0, is_wrong: true })
  const historicalFirst = await progress('new-wrong-rules', untouched)
  assert.deepEqual({ attempt_count: historicalFirst.attempt_count, is_wrong: historicalFirst.is_wrong }, { attempt_count: 5, is_wrong: true })

  // Fresh user testing unanswered exam rules after migration 038.
  const owner = 'empty-exam-rules'
  const [freshEmpty, freshAnsweredWrong, priorPracticed, priorWrong] = questions.slice(6, 10)
  const practice = ({ id }, option) => pool.query('SELECT record_practice_batch($1, $2) AS results', [
    owner, JSON.stringify([{ eventId: randomUUID(), questionId: id, optionIds: [option] }]),
  ])

  // Prior practiced question answered twice (both correct, not in wrong book); priorWrong answered wrong once.
  await practice(priorPracticed, priorPracticed.correct)
  await practice(priorPracticed, priorPracticed.correct)
  await practice(priorWrong, priorWrong.wrong)
  const priorBefore = await progress(owner, priorPracticed)
  assert.deepEqual({ attempt_count: priorBefore.attempt_count, is_wrong: priorBefore.is_wrong }, { attempt_count: 2, is_wrong: false })
  const priorWrongBefore = await progress(owner, priorWrong)
  assert.deepEqual({ attempt_count: priorWrongBefore.attempt_count, is_wrong: priorWrongBefore.is_wrong }, { attempt_count: 1, is_wrong: true })

  // Start and submit an exam where only freshAnsweredWrong has an option selected; the other three are empty.
  const paper = [freshEmpty.id, freshAnsweredWrong.id, priorPracticed.id, priorWrong.id]
  const { rows: [{ id: examId }] } = await pool.query('SELECT start_exam($1, $2) AS id', [owner, paper])
  const submitSql = 'SELECT update_exam($1, $2, 0, 0, ARRAY[]::uuid[], $3, true) AS status'
  const submitAnswers = JSON.stringify({ [freshAnsweredWrong.id]: [freshAnsweredWrong.wrong] })
  assert.equal((await pool.query(submitSql, [owner, examId, submitAnswers])).rows[0].status, 'ok')
  // Idempotent retry does not alter counts or status.
  assert.equal((await pool.query(submitSql, [owner, examId, submitAnswers])).rows[0].status, 'ok')

  // Unanswered exam items never create a question_progress row or add/remove wrong-book status.
  assert.equal(await progress(owner, freshEmpty), undefined)

  const answeredWrongRow = await progress(owner, freshAnsweredWrong)
  assert.deepEqual({ attempt_count: answeredWrongRow.attempt_count, is_wrong: answeredWrongRow.is_wrong }, { attempt_count: 1, is_wrong: true })

  const priorAfter = await progress(owner, priorPracticed)
  assert.deepEqual({ attempt_count: priorAfter.attempt_count, is_wrong: priorAfter.is_wrong }, { attempt_count: 2, is_wrong: false })
  assert.equal(priorAfter.updated_at.getTime(), priorBefore.updated_at.getTime())

  const priorWrongAfter = await progress(owner, priorWrong)
  assert.deepEqual({ attempt_count: priorWrongAfter.attempt_count, is_wrong: priorWrongAfter.is_wrong }, { attempt_count: 1, is_wrong: true })
  assert.equal(priorWrongAfter.updated_at.getTime(), priorWrongBefore.updated_at.getTime())

  // Verify active-bank stats (question_progress) and leaderboard attempt totals (attempts with non-empty selection).
  const { rows: [summary] } = await pool.query(`
    SELECT
      count(*) FILTER (WHERE attempt_count > 0)::int AS practiced_questions,
      count(*) FILTER (WHERE is_wrong)::int AS wrong_questions,
      (SELECT count(*)::int FROM attempts WHERE user_id = $1 AND cardinality(selection) > 0) AS leaderboard_attempts
    FROM question_progress WHERE user_id = $1
  `, [owner])
  assert.deepEqual(summary, { practiced_questions: 3, wrong_questions: 2, leaderboard_attempts: 4 })

  // A user who ONLY submits an all-empty exam has 0 leaderboard attempts, 0 practiced questions, and 0 wrong questions.
  const blankOwner = 'all-empty-exam-only'
  const { rows: [{ id: blankExamId }] } = await pool.query('SELECT start_exam($1, $2) AS id', [blankOwner, [freshEmpty.id, freshAnsweredWrong.id]])
  assert.equal((await pool.query("SELECT update_exam($1, $2, 0, 0, ARRAY[]::uuid[], '{}'::jsonb, true) AS status", [blankOwner, blankExamId])).rows[0].status, 'ok')
  const { rows: [blankSummary] } = await pool.query(`
    SELECT
      count(*) FILTER (WHERE attempt_count > 0)::int AS practiced_questions,
      count(*) FILTER (WHERE is_wrong)::int AS wrong_questions,
      (SELECT count(*)::int FROM attempts WHERE user_id = $1 AND cardinality(selection) > 0) AS leaderboard_attempts,
      (SELECT count(*)::int FROM attempts WHERE user_id = $1 AND mode = 'exam') AS exam_attempt_rows
    FROM question_progress WHERE user_id = $1
  `, [blankOwner])
  assert.deepEqual(blankSummary, { practiced_questions: 0, wrong_questions: 0, leaderboard_attempts: 0, exam_attempt_rows: 2 })
})

test('migration 031 tracks per-question correct_count accurately across practice, exam answers, and unanswered exam items', async () => {
  const [untouched, , practiced] = questions
  const readRow = async (owner, { id }) => (await pool.query(
    'SELECT attempt_count, correct_count, is_wrong FROM question_progress WHERE user_id = $1 AND question_id = $2',
    [owner, id],
  )).rows[0]

  // Historical backfill check from earlier fixtures.
  assert.deepEqual(await readRow('omitted-exam-fixture', untouched), { attempt_count: 0, correct_count: 0, is_wrong: true })
  assert.deepEqual(await readRow('omitted-exam-fixture', practiced), { attempt_count: 1, correct_count: 1, is_wrong: true })
  assert.deepEqual(await readRow('new-wrong-rules', untouched), { attempt_count: 5, correct_count: 2, is_wrong: true })

  // Ongoing writes check: practice correct/wrong + exam correct/wrong/empty.
  const owner = 'correct-count-owner'
  const [q1, q2, q3] = questions.slice(10, 13)
  const practice = ({ id }, option) => pool.query('SELECT record_practice_batch($1, $2) AS results', [
    owner, JSON.stringify([{ eventId: randomUUID(), questionId: id, optionIds: [option] }]),
  ])
  await practice(q1, q1.correct)
  await practice(q1, q1.wrong)
  await practice(q2, q2.wrong)

  const { rows: [{ id: examId }] } = await pool.query('SELECT start_exam($1, $2) AS id', [owner, [q1.id, q2.id, q3.id]])
  assert.equal((await pool.query(
    'SELECT update_exam($1, $2, 0, 0, ARRAY[]::uuid[], $3, true) AS status',
    [owner, examId, JSON.stringify({ [q1.id]: [q1.correct], [q2.id]: [q2.wrong] })],
  )).rows[0].status, 'ok')

  assert.deepEqual(await readRow(owner, q1), { attempt_count: 3, correct_count: 2, is_wrong: true })
  assert.deepEqual(await readRow(owner, q2), { attempt_count: 2, correct_count: 0, is_wrong: true })
  assert.equal(await readRow(owner, q3), undefined)
  const { rows: [totals] } = await pool.query(`
    SELECT SUM(attempt_count)::int AS attempts, SUM(correct_count)::int AS correct
    FROM question_progress WHERE user_id = $1 AND attempt_count > 0
  `, [owner])
  assert.deepEqual(totals, { attempts: 5, correct: 2 })
})

test('migration 032 enforces normalized unique nicknames without stripping s and allows 156 default avatars', async () => {
  const { rows: [norm] } = await pool.query(`
    SELECT
      normalize_chat_nickname('  Osma s  ') AS ascii_s,
      normalize_chat_nickname('ＡＢｃ' || chr(8203) || ' １２３') AS nfkc_zw
  `)
  assert.deepEqual(norm, { ascii_s: 'osmas', nfkc_zw: 'abc123' })

  await pool.query("INSERT INTO profiles (user_id) VALUES ('nick-u1'), ('nick-u2') ON CONFLICT DO NOTHING")
  await pool.query(
    "INSERT INTO chat_profiles (user_id, nickname, nickname_revision, default_avatar) VALUES ('nick-u1', '稳如泰山的小橘猫', 0, 155)",
  )
  await assert.rejects(
    pool.query("INSERT INTO chat_profiles (user_id, nickname, nickname_revision, default_avatar) VALUES ('nick-u2', '  稳如 泰山的 小橘猫 ', 0, 84)"),
    { code: '23505' },
  )
  await assert.rejects(
    pool.query("INSERT INTO chat_profiles (user_id, nickname, nickname_revision, default_avatar) VALUES ('nick-u2', '测试头像越界', 0, 156)"),
    { code: '23514' },
  )
  await pool.query("UPDATE chat_profiles SET nickname = 'Osma s' WHERE user_id = 'nick-u1'")
  await assert.rejects(
    pool.query("INSERT INTO chat_profiles (user_id, nickname, nickname_revision, default_avatar) VALUES ('nick-u2', 'Ｏｓｍａｓ', 0, 120)"),
    { code: '23505' },
  )
  await pool.query(
    "INSERT INTO chat_messages (user_id, client_id, nickname, avatar, body) VALUES ('nick-u1', gen_random_uuid(), 'Osma s', 155, '新头像测试')",
  )
  await assert.rejects(
    pool.query("INSERT INTO chat_messages (user_id, client_id, nickname, avatar, body) VALUES ('nick-u1', gen_random_uuid(), 'Osma s', 156, '越界测试')"),
    { code: '23514' },
  )
})

test('migration 034 retries SMTP rejections past 6 attempts, prioritizes fresh users, and yields to recent OTP rejections', async () => {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const [question] = questions
    const addAnswers = (userId, count) => client.query(`
      INSERT INTO attempts (user_id, event_id, question_id, selection, correct, mode)
        SELECT $1, gen_random_uuid(), $2, ARRAY[$3::uuid], true, 'practice'
        FROM generate_series(1, $4)
    `, [userId, question.id, question.correct, count])

    await client.query(`
      TRUNCATE neon_auth."user", signup_followup_deliveries, auth_otp_deliveries;
      ALTER TABLE neon_auth."user" ADD COLUMN IF NOT EXISTS "updatedAt" timestamptz NOT NULL DEFAULT now();
      INSERT INTO neon_auth."user" (id, email, "emailVerified", "createdAt", "updatedAt") VALUES
        ('retry-many', 'many@example.test', true, now() - interval '2 days', now() - interval '2 days'),
        ('retry-fresh', 'fresh@example.test', true, now() - interval '1 hour', now() - interval '1 hour'),
        ('retry-sent', 'sent@example.test', true, now() - interval '2 days', now() - interval '2 days');
      INSERT INTO profiles (user_id) SELECT id FROM neon_auth."user";
      INSERT INTO signup_followup_deliveries (user_id, state, attempts, failure, verified_at, retry_at) VALUES
        ('retry-many', 'retryable', 8, 'smtp_rejection', now() - interval '2 days', now() - interval '10 minutes'),
        ('retry-sent', 'sent', 1, NULL, now() - interval '2 days', NULL);
    `)
    await addAnswers('retry-many', 20)
    await addAnswers('retry-fresh', 20)
    await addAnswers('retry-sent', 25)

    // OTP rejection within the last 5 minutes makes follow-up yield to protect verification mails.
    await client.query(`
      INSERT INTO auth_otp_deliveries (event_id, state, attempts, failure, expires_at, updated_at)
      VALUES (gen_random_uuid(), 'retryable', 10, 'smtp_rejection', now() + interval '5 minutes', now() - interval '1 minute')
    `)
    assert.deepEqual((await client.query('SELECT * FROM claim_signup_followup(true)')).rows, [])

    // Once the OTP rejection is older than 5 minutes, fresh user is claimed ahead of retrying user,
    // and retrying user continues past the former 6-attempt ceiling.
    await client.query("UPDATE auth_otp_deliveries SET updated_at = now() - interval '6 minutes'")
    assert.deepEqual((await client.query('SELECT * FROM claim_signup_followup(false)')).rows, [
      { user_id: 'retry-fresh', email: 'fresh@example.test', attempts: 1 },
    ])
    assert.deepEqual((await client.query('SELECT * FROM claim_signup_followup(false)')).rows, [
      { user_id: 'retry-many', email: 'many@example.test', attempts: 9 },
    ])
    assert.deepEqual((await client.query('SELECT * FROM claim_signup_followup(false)')).rows, [])
  } finally {
    await client.query('ROLLBACK')
    client.release()
  }
})

test('leaderboard attempts aggregation preserves retired question history while study stats exclude retired items', async () => {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const owner = 'retired-leaderboard-owner'
    const [retiredQ, activeQ, blankExamQ] = questions.slice(13, 16)
    const practice = ({ id }, option) => client.query('SELECT record_practice_batch($1, $2) AS results', [
      owner, JSON.stringify([{ eventId: randomUUID(), questionId: id, optionIds: [option] }]),
    ])

    await practice(retiredQ, retiredQ.wrong)
    await practice(retiredQ, retiredQ.correct)
    await practice(activeQ, activeQ.correct)
    await client.query('SELECT set_favorite($1, $2, true)', [owner, retiredQ.id])
    await client.query('SELECT set_favorite($1, $2, true)', [owner, activeQ.id])

    const { rows: [{ id: examId }] } = await client.query('SELECT start_exam($1, $2) AS id', [owner, [retiredQ.id, blankExamQ.id]])
    assert.equal((await client.query(
      'SELECT update_exam($1, $2, 0, 0, ARRAY[]::uuid[], $3, true) AS status',
      [owner, examId, JSON.stringify({ [retiredQ.id]: [retiredQ.correct] })],
    )).rows[0].status, 'ok')

    // Retire retiredQ: active stats must drop retiredQ, while leaderboard totals from attempts keep its 3 non-empty answers.
    await client.query("UPDATE questions SET status = 'quarantined' WHERE id = $1", [retiredQ.id])

    const { rows: [homeStats] } = await client.query(`
      SELECT
        count(*) FILTER (WHERE p.attempt_count > 0)::int AS attempted,
        count(*) FILTER (WHERE p.is_wrong)::int AS wrong,
        (SELECT count(*)::int FROM favorites f JOIN active_bank_questions aq ON aq.id = f.question_id WHERE f.user_id = $1) AS favorites
      FROM question_progress p
      JOIN active_bank_questions q ON q.id = p.question_id
      WHERE p.user_id = $1
    `, [owner])
    assert.deepEqual(homeStats, { attempted: 1, wrong: 0, favorites: 1 })

    const { rows: [leaderboardTotals] } = await client.query(`
      SELECT
        COUNT(*)::int AS attempts,
        COUNT(*) FILTER (WHERE correct)::int AS correct
      FROM attempts
      WHERE user_id = $1 AND cardinality(selection) > 0
    `, [owner])
    assert.deepEqual(leaderboardTotals, { attempts: 4, correct: 3 })
  } finally {
    await client.query('ROLLBACK')
    client.release()
  }
})

test('migration 035 adds mention_all, chat_message_mentions, announcements, and seeds an initial AI announcement without PDF', async () => {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query("INSERT INTO profiles (user_id) VALUES ('m35-sender'), ('m35-target') ON CONFLICT DO NOTHING")
    const { rows: [sent] } = await client.query(
      "SELECT id, mention_all FROM send_chat_message('m35-sender', gen_random_uuid(), '@同学 测试提醒', '测试者', 0::smallint)",
    )
    assert.ok(sent.id)
    assert.equal(sent.mention_all, false)
    await client.query('INSERT INTO chat_message_mentions (message_id, mentioned_user_id) VALUES ($1, $2)', [sent.id, 'm35-target'])
    await client.query('UPDATE chat_messages SET mention_all = true WHERE id = $1', [sent.id])
    const { rows: [ann] } = await client.query('SELECT id, title, body, published_by_ai FROM chat_announcements ORDER BY id DESC LIMIT 1')
    assert.ok(ann)
    assert.equal(ann.published_by_ai, true)
    assert.match(ann.body, /\*\*第 54 期\*\*/)
    assert.doesNotMatch(ann.title + ann.body, /PDF/i)
    await client.query(
      'INSERT INTO chat_announcement_reads (user_id, last_read_announcement_id) VALUES ($1, $2)',
      ['m35-target', ann.id],
    )

    // Migration 037: feedback_submissions & feedback_images persistence.
    const { rows: [fb] } = await client.query(`
      INSERT INTO feedback_submissions (user_id, user_email, nickname, rating, message, mail_status)
      VALUES ('m35-sender', 'sender@example.test', '测试者', '夯', '很好用', 'sent')
      RETURNING id, mail_status
    `)
    assert.ok(fb.id)
    assert.equal(fb.mail_status, 'sent')
    const { rows: [img] } = await client.query(`
      INSERT INTO feedback_images (submission_id, position, filename, content_type, image)
      VALUES ($1, 0, 'feedback-1.jpg', 'image/jpeg', '\\xffd8ff'::bytea)
      RETURNING id
    `, [fb.id])
    assert.ok(img.id)
  } finally {
    await client.query('ROLLBACK')
    client.release()
  }
})

test('migration 038 enters any non-empty wrong answer into the wrong book while keeping empty and correct answers non-destructive', async () => {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const owner = 'm38-wrong-book-rules'
    const [
      qRedoWrong,
      qDismissPractice,
      qDismissExam,
      qExamWrong,
      qExamBlank,
      qKeepWrongOnBlank,
      qKeepWrongOnRight,
      qBlankPractice,
    ] = questions.slice(16, 24)

    const practice = ({ id }, optionIds) => client.query(
      'SELECT record_practice_batch($1, $2) AS results',
      [owner, JSON.stringify([{ eventId: randomUUID(), questionId: id, optionIds }])],
    )
    const dismiss = ({ id }) => client.query(
      'UPDATE question_progress SET is_wrong = false, correct_streak = 0, updated_at = now() WHERE user_id = $1 AND question_id = $2',
      [owner, id],
    )
    const readRow = async ({ id }) => (await client.query(
      'SELECT attempt_count, correct_count, is_wrong FROM question_progress WHERE user_id = $1 AND question_id = $2',
      [owner, id],
    )).rows[0]
    const submitExam = async (paper, answers) => {
      const { rows: [{ id: examId }] } = await client.query('SELECT start_exam($1, $2) AS id', [owner, paper.map(({ id }) => id)])
      assert.equal((await client.query(
        'SELECT update_exam($1, $2, 0, 0, ARRAY[]::uuid[], $3, true) AS status',
        [owner, examId, JSON.stringify(answers)],
      )).rows[0].status, 'ok')
      return (await client.query('SELECT score FROM exam_sessions WHERE id = $1', [examId])).rows[0].score
    }

    // 1) Normal practice: first attempt right -> redo wrong MUST add to wrong book; subsequent correct does NOT auto-remove.
    await practice(qRedoWrong, [qRedoWrong.correct])
    assert.deepEqual(await readRow(qRedoWrong), { attempt_count: 1, correct_count: 1, is_wrong: false })
    await practice(qRedoWrong, [qRedoWrong.wrong])
    assert.deepEqual(await readRow(qRedoWrong), { attempt_count: 2, correct_count: 1, is_wrong: true })
    await practice(qRedoWrong, [qRedoWrong.correct])
    assert.deepEqual(await readRow(qRedoWrong), { attempt_count: 3, correct_count: 2, is_wrong: true })

    // 2) Empty practice submission is rejected and never adds/re-adds or clears wrong-book status.
    const emptyUntouched = (await practice(qBlankPractice, [])).rows[0].results[0]
    assert.equal(emptyUntouched.status, 'invalid_options')
    assert.equal(await readRow(qBlankPractice), undefined)
    const emptyOnWrong = (await practice(qRedoWrong, [])).rows[0].results[0]
    assert.equal(emptyOnWrong.status, 'invalid_options')
    assert.deepEqual(await readRow(qRedoWrong), { attempt_count: 3, correct_count: 2, is_wrong: true })

    // 3) Manual dismiss -> practice correct keeps it out; practice empty keeps it out; practice wrong re-adds it.
    await practice(qDismissPractice, [qDismissPractice.wrong])
    assert.deepEqual(await readRow(qDismissPractice), { attempt_count: 1, correct_count: 0, is_wrong: true })
    await dismiss(qDismissPractice)
    assert.deepEqual(await readRow(qDismissPractice), { attempt_count: 1, correct_count: 0, is_wrong: false })
    await practice(qDismissPractice, [qDismissPractice.correct])
    assert.deepEqual(await readRow(qDismissPractice), { attempt_count: 2, correct_count: 1, is_wrong: false })
    assert.equal((await practice(qDismissPractice, [])).rows[0].results[0].status, 'invalid_options')
    assert.deepEqual(await readRow(qDismissPractice), { attempt_count: 2, correct_count: 1, is_wrong: false })
    await practice(qDismissPractice, [qDismissPractice.wrong])
    assert.deepEqual(await readRow(qDismissPractice), { attempt_count: 3, correct_count: 1, is_wrong: true })

    // 4) Manual dismiss -> exam empty does NOT re-add; exam non-empty wrong DOES re-add.
    await practice(qDismissExam, [qDismissExam.wrong])
    await dismiss(qDismissExam)
    assert.deepEqual(await readRow(qDismissExam), { attempt_count: 1, correct_count: 0, is_wrong: false })
    assert.equal(await submitExam([qDismissExam], {}), 0)
    assert.deepEqual(await readRow(qDismissExam), { attempt_count: 1, correct_count: 0, is_wrong: false })
    assert.equal(await submitExam([qDismissExam], { [qDismissExam.id]: [qDismissExam.wrong] }), 0)
    assert.deepEqual(await readRow(qDismissExam), { attempt_count: 2, correct_count: 0, is_wrong: true })

    // 5) Mock exam: non-empty wrong adds; blank untouched does not add; blank or correct on existing wrong never auto-removes.
    await practice(qKeepWrongOnBlank, [qKeepWrongOnBlank.wrong])
    await practice(qKeepWrongOnRight, [qKeepWrongOnRight.wrong])
    const examScore = await submitExam(
      [qExamWrong, qExamBlank, qKeepWrongOnBlank, qKeepWrongOnRight],
      {
        [qExamWrong.id]: [qExamWrong.wrong],
        [qKeepWrongOnRight.id]: [qKeepWrongOnRight.correct],
      },
    )
    assert.equal(examScore, 1)
    assert.deepEqual(await readRow(qExamWrong), { attempt_count: 1, correct_count: 0, is_wrong: true })
    assert.equal(await readRow(qExamBlank), undefined)
    assert.deepEqual(await readRow(qKeepWrongOnBlank), { attempt_count: 1, correct_count: 0, is_wrong: true })
    assert.deepEqual(await readRow(qKeepWrongOnRight), { attempt_count: 2, correct_count: 1, is_wrong: true })

    // 6) Library `status = 'wrong'` query matches all active wrong questions (including redo-wrong & re-added) and excludes blank items.
    const { rows: libraryWrong } = await client.query(`
      SELECT q.id
      FROM active_bank_questions q
      LEFT JOIN question_progress p ON p.user_id = $1 AND p.question_id = q.id
      WHERE p.is_wrong
    `, [owner])
    assert.deepEqual(
      new Set(libraryWrong.map(({ id }) => id)),
      new Set([qRedoWrong.id, qDismissPractice.id, qDismissExam.id, qExamWrong.id, qKeepWrongOnBlank.id, qKeepWrongOnRight.id]),
    )

    // 7) Pre-existing historical wrong row (attempt_count = 0, is_wrong = true from pre-038 data) stays intact and is not cleared by blank/correct.
    const [historicalUntouched] = questions
    const { rows: [{ id: histExamId }] } = await client.query('SELECT start_exam($1, $2) AS id', ['omitted-exam-fixture', [historicalUntouched.id]])
    assert.equal((await client.query(
      "SELECT update_exam($1, $2, 0, 0, ARRAY[]::uuid[], '{}'::jsonb, true) AS status",
      ['omitted-exam-fixture', histExamId],
    )).rows[0].status, 'ok')
    const { rows: [histAfterBlank] } = await client.query(
      'SELECT attempt_count, correct_count, is_wrong FROM question_progress WHERE user_id = $1 AND question_id = $2',
      ['omitted-exam-fixture', historicalUntouched.id],
    )
    assert.deepEqual(histAfterBlank, { attempt_count: 0, correct_count: 0, is_wrong: true })

    // 8) Migration 039 temporary vector PDF downloads store chunks, enforce cascade deletion, and index TTL cleanup.
    const pdfToken = 'a'.repeat(32)
    await client.query(
      `INSERT INTO pdf_downloads (token, user_id, filename, byte_size, chunk_count, ready, expires_at)
       VALUES ($1, $2, $3, 12, 2, true, now() + interval '15 minutes')`,
      [pdfToken, owner, '错题集.pdf'],
    )
    await client.query(
      `INSERT INTO pdf_download_chunks (token, chunk_index, byte_offset, byte_size, data_base64)
       VALUES ($1, 0, 0, 8, $2), ($1, 1, 8, 4, $3)`,
      [pdfToken, Buffer.from('%PDF-1.4').toString('base64'), Buffer.from('%%EOF').toString('base64')],
    )
    const { rows: rangeChunks } = await client.query(
      `SELECT chunk_index FROM pdf_download_chunks
       WHERE token = $1 AND byte_offset <= $3 AND (byte_offset + byte_size) > $2
       ORDER BY chunk_index ASC`,
      [pdfToken, 6, 10],
    )
    assert.deepEqual(rangeChunks.map((row) => row.chunk_index), [0, 1])
    await client.query('DELETE FROM pdf_downloads WHERE token = $1', [pdfToken])
    const { rows: [{ remaining }] } = await client.query(
      'SELECT count(*)::int AS remaining FROM pdf_download_chunks WHERE token = $1',
      [pdfToken],
    )
    assert.equal(remaining, 0)
  } finally {
    await client.query('ROLLBACK')
    client.release()
  }
})

test('migration 046 shuffles exam options per session and replay while preserving snapshots and keeping wrong/favorites unshuffled', async () => {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const owner = 'm46-option-shuffle'
    const paper = questions.slice(24, 30)
    const paperIds = paper.map(({ id }) => id)
    const bankOrderByQ = new Map()
    for (const q of paper) {
      const { rows } = await client.query(
        'SELECT id::text AS id FROM question_options WHERE question_id = $1 ORDER BY position',
        [q.id],
      )
      bankOrderByQ.set(q.id, rows.map((row) => row.id))
    }

    const startAndRead = async () => {
      const { rows: [{ id }] } = await client.query('SELECT start_exam($1, $2) AS id', [owner, paperIds])
      const { rows: [{ exam }] } = await client.query('SELECT exam_snapshot($1, $2) AS exam', [owner, id])
      return exam
    }

    const firstDraft = await startAndRead()
    const firstDraftOrder = new Map()
    for (const item of firstDraft.items) {
      const ids = item.options.map((o) => o.id)
      const bankIds = bankOrderByQ.get(item.id)
      assert.deepEqual([...ids].sort(), [...bankIds].sort())
      assert.notDeepEqual(ids, bankIds, `exam item ${item.id} options should differ from bank order`)
      firstDraftOrder.set(item.id, ids)
    }

    // Submit with first question answered wrong, second answered right, rest unanswered.
    const answers = {
      [paper[0].id]: [paper[0].wrong],
      [paper[1].id]: [paper[1].correct],
    }
    assert.equal((await client.query(
      'SELECT update_exam($1, $2, 0, 0, ARRAY[]::uuid[], $3, true) AS status',
      [owner, firstDraft.id, JSON.stringify(answers)],
    )).rows[0].status, 'ok')

    // Submitted snapshot & repeated reads keep the exact same shuffled option order as the draft.
    for (let readPass = 0; readPass < 2; readPass++) {
      const { rows: [{ exam: submitted }] } = await client.query('SELECT exam_snapshot($1, $2) AS exam', [owner, firstDraft.id])
      assert.equal(submitted.score, 1)
      assert.equal(submitted.correctness[paper[0].id], false)
      assert.equal(submitted.correctness[paper[1].id], true)
      for (const item of submitted.items) {
        assert.deepEqual(item.options.map((o) => o.id), firstDraftOrder.get(item.id))
        assert.ok(item.options.every((o) => typeof o.rationale === 'string' && o.rationale.length > 0))
      }
    }

    // Replaying the submitted paper generates a fresh shuffled option order distinct from both source exam and bank order,
    // without mutating the original submitted exam snapshot.
    const { rows: [replayRow] } = await client.query('SELECT exam_id, outcome FROM replay_exam($1, $2)', [owner, firstDraft.id])
    assert.equal(replayRow.outcome, 'ok')
    const { rows: [{ exam: replayed }] } = await client.query('SELECT exam_snapshot($1, $2) AS exam', [owner, replayRow.exam_id])
    for (const item of replayed.items) {
      const ids = item.options.map((o) => o.id)
      const bankIds = bankOrderByQ.get(item.id)
      const sourceIds = firstDraftOrder.get(item.id)
      assert.deepEqual([...ids].sort(), [...bankIds].sort())
      assert.notDeepEqual(ids, sourceIds, `replayed item ${item.id} should re-shuffle away from source exam order`)
      assert.notDeepEqual(ids, bankIds, `replayed item ${item.id} should also differ from bank order`)
    }
    assert.equal((await client.query(
      'SELECT update_exam($1, $2, 0, 0, ARRAY[]::uuid[], $3, true) AS status',
      [owner, replayRow.exam_id, JSON.stringify({ [paper[1].id]: [paper[1].correct] })],
    )).rows[0].status, 'ok')
    const { rows: [{ exam: replayedSubmitted }] } = await client.query('SELECT exam_snapshot($1, $2) AS exam', [owner, replayRow.exam_id])
    for (const item of replayedSubmitted.items) {
      const draftItem = replayed.items.find((entry) => entry.id === item.id)
      assert.deepEqual(item.options.map((o) => o.id), draftItem.options.map((o) => o.id))
    }
    // Original submitted exam remains completely untouched after replay.
    const { rows: [{ exam: originalAgain }] } = await client.query('SELECT exam_snapshot($1, $2) AS exam', [owner, firstDraft.id])
    for (const item of originalAgain.items) {
      assert.deepEqual(item.options.map((o) => o.id), firstDraftOrder.get(item.id))
    }

    // Starting a brand-new exam also shuffles every item away from bank order.
    const secondExam = await startAndRead()
    for (const item of secondExam.items) {
      assert.notDeepEqual(item.options.map((o) => o.id), bankOrderByQ.get(item.id))
    }

    // Wrong book and favorites always read question_options in canonical bank order (never shuffled).
    await client.query('SELECT set_favorite($1, $2, true)', [owner, paper[0].id])
    for (const kind of ['wrong', 'favorite']) {
      const { rows } = await client.query(`
        SELECT q.id::text AS id,
          (SELECT array_agg(o.id::text ORDER BY o.position) FROM question_options o WHERE o.question_id = q.id) AS opts
        FROM active_bank_questions q
        LEFT JOIN question_progress p ON p.user_id = $1 AND p.question_id = q.id
        LEFT JOIN favorites f ON f.user_id = $1 AND f.question_id = q.id
        WHERE CASE $2 WHEN 'wrong' THEN p.is_wrong ELSE f.question_id IS NOT NULL END
      `, [owner, kind])
      assert.equal(rows.length, 1)
      assert.equal(rows[0].id, paper[0].id)
      assert.deepEqual(rows[0].opts, bankOrderByQ.get(paper[0].id))
    }
  } finally {
    await client.query('ROLLBACK')
    client.release()
  }
})
