import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import {
  scheduledChatBroadcastSeeds,
  scheduledNoonCheckinBroadcast,
  scheduledPostExamLetterBroadcast,
} from '../../src/features/chat/scheduled-broadcasts.ts'
import { detectAvatarImageType } from '../../src/features/chat/avatar-validation.ts'
import { broadcastImage, parseAnnouncementBlocks } from '../../src/features/chat/announcement-format.ts'
import {
  adjectives,
  allCharacterVariants,
  avatarsPerCharacter,
  characterGroups,
  isReservedNickname,
  normalizeNicknameKey,
  totalDefaultAvatars,
} from '../../src/features/chat/profile-defaults.ts'
import { createUuid, findLastItem, hasOwnKey, lastItem, withTimeoutSignal } from '../../src/browser-compat.ts'
import { requestJson } from '../../src/features/study/api.ts'
import { feedbackMail } from '../../src/features/auth/feedback-template.ts'
import { detectFeedbackImageType } from '../../src/features/study/feedback.ts'
import {
  buildExamTimeContext,
  chatAiIdentityName,
  chatAiKnowledgeBase,
  chatAiPersona,
  collapseDuplicateLeadingMention,
  formatAnnouncementBody,
  formatChatAiReply,
  initialAiAnnouncementBody,
  initialAiAnnouncementTitle,
  isLowSignalProactiveChat,
  prefixMentionOnce,
} from '../../src/server/chat-ai-knowledge.ts'
import { canJumpInPracticeMode, practiceRecitePreference } from '../../src/features/study/practice-recite.ts'
import {
  chunkReloadCooldownMs,
  chunkReloadStorageKey,
  clearPracticeHistoryKeys,
  formatErrorDiagnostic,
  isChunkLoadError,
  practiceHistoryKeyPrefix,
  shouldAutoReloadForError,
} from '../../src/features/study/error-recovery.ts'
import { buildPracticeTrail, initialUndonePosition, stepUndonePosition, supportsUndoneMode, weightedNextPool } from '../../src/features/study/practice-undone.ts'
import {
  computeAccuracyPercent,
  displayLeaderboardRank,
  formatAccuracyPercent,
  leaderboardAccuracyMinAttempts,
  leaderboardTopLimit,
  rankLeaderboardRows,
} from '../../src/features/study/leaderboard-rank.ts'
import { messages } from '../../src/config/messages.ts'
import { typographyTheme } from '../../src/config/theme.ts'
import { focusTopicIds, interleaveFocus, isFocusTopic, randomSlotIsFocus } from '../../src/features/study/practice-random.ts'
import { readLibraryView, validLibraryEdits } from '../../src/features/study/library-view.ts'
import { buildStudyHandoutCss, buildStudyHandoutFilename, buildStudyHandoutInnerHtml, detectPrintEnvironment, groupQuestionsByTopicOrder } from '../../src/features/study/pdf-handout.ts'
import { generateStudyHandoutVectorPdf } from '../../src/server/pdf-vector.ts'
import { buildPdfContentDisposition, buildPdfDownloadUrl, hasPdfEof, hasPdfMagic, parseByteRange, sanitizePdfFilename } from '../../src/server/pdf-range.ts'
import { cleanExplanationText, pickValuableDistractors } from '../../src/features/study/explanation-distractors.ts'
import { addPracticeBookmark, findPracticeBookmark, practiceHistoryLimit, restorePracticeHistory } from '../../src/features/study/practice-history.ts'
import {
  isValidWinterNoticePreferenceKey,
  nextWinterNoticeBoundaryMs,
  parseLocalSeenWaves,
  parseWinterNoticePreview,
  resolveActiveWinterNoticeWave,
  resolveAdjustedNowMs,
  resolveClockOffsetMs,
  resolveManualWinterNoticeWave,
  shouldShowWinterNotice,
  winterNoticeMorningStartMs,
  winterNoticePostExamStartMs,
  winterNoticePreferenceKey,
} from '../../src/features/study/winter-notice-schedule.ts'

test('rolling practice history keeps 50 bookmarks and preserves skipped entries for unfiltered backtracking', () => {
  let history = restorePracticeHistory(null, { position: 0 })
  for (let position = 1; position <= 70; position++) {
    history = addPracticeBookmark(history, { position }, 'next')
  }
  assert.equal(history.entries.length, practiceHistoryLimit)
  assert.equal(history.entries[0].position, 21)
  assert.equal(history.entries[history.cursor].position, 70)
  const filtered = findPracticeBookmark(history, 'previous', ({ position }) => position < 67)
  assert.equal(history.entries[filtered].position, 66)
  const afterToggle = findPracticeBookmark({ ...history, cursor: filtered }, 'next', () => true)
  assert.equal(history.entries[afterToggle].position, 67)
  const restored = restorePracticeHistory(JSON.parse(JSON.stringify(history)), { position: 70 })
  assert.deepEqual(restored, history)
  const changedOnAnotherDevice = restorePracticeHistory({ ...history, cursor: filtered }, { position: 14 })
  assert.equal(changedOnAnotherDevice.entries.at(-2).position, 70)
  assert.equal(changedOnAnotherDevice.entries[changedOnAnotherDevice.cursor].position, 14)
  const jump = addPracticeBookmark({ ...history, cursor: filtered }, { position: 14 }, 'jump')
  assert.equal(jump.entries[jump.cursor - 1].position, 66)
  assert.equal(jump.entries.at(-1).position, 14)
  assert.ok(jump.entries.length <= practiceHistoryLimit)
})

test('unattempted navigation keeps original positions and follows the seeded random order', () => {
  const remaining = [{ id: 'a', position: 1 }, { id: 'd', position: 4 }, { id: 'g', position: 7 }]
  assert.equal(initialUndonePosition(remaining, 2), 4)
  assert.equal(stepUndonePosition(remaining, { id: 'z', position: 9 }, 'next'), 1)
  assert.equal(stepUndonePosition(remaining, { id: 'f', position: 6 }, 'previous'), 4)
  assert.equal(initialUndonePosition(remaining, null, 'c'), 4)
  assert.equal(stepUndonePosition(remaining, { id: 'f', position: 6 }, 'next', 'c'), 7)
  assert.equal(stepUndonePosition(remaining, { id: 'g', position: 7 }, 'next', 'c'), 1)
  assert.equal(stepUndonePosition(remaining, { id: 'd', position: 4 }, 'previous', 'c'), null)
})

test('focus-weighted random draws about 90% from the focus topics on both server batches and only-undone steps', () => {
  assert.deepEqual([...focusTopicIds], ['t01', 't06', 't07', 't08', 't02', 't03', 't04', 't10'])
  assert.equal(isFocusTopic('t10'), true)
  assert.equal(isFocusTopic('t14'), false)
  assert.equal(isFocusTopic('t15'), false)
  // Exactly one non-focus slot in every block of ten.
  for (let s = 0; s < 200; s++) {
    const seed = createUuid()
    const block = Array.from({ length: 10 }, (_, slot) => randomSlotIsFocus(seed, slot))
    assert.equal(block.filter((focus) => !focus).length, 1)
    assert.equal(randomSlotIsFocus(seed, 3), randomSlotIsFocus(seed, 3))
  }
  // Server-side interleaving of the two seeded pools.
  let focusPicked = 0
  let picked = 0
  for (let s = 0; s < 400; s++) {
    const seed = createUuid()
    const focus = Array.from({ length: 40 }, (_, index) => `f${index}`)
    const other = Array.from({ length: 40 }, (_, index) => `o${index}`)
    const page = interleaveFocus(focus, other, seed, 15)
    assert.equal(page.length, 15)
    assert.equal(new Set(page).size, 15)
    assert.deepEqual(interleaveFocus(focus, other, seed, 15), page)
    focusPicked += page.filter((id) => id.startsWith('f')).length
    picked += page.length
  }
  const share = focusPicked / picked
  assert.ok(share > 0.88 && share < 0.92, `focus share ${share}`)
  // Pools that run dry fall back to the other pool without duplicates.
  assert.deepEqual(interleaveFocus(['f0'], ['o0', 'o1', 'o2'], 'seed', 15).sort(), ['f0', 'o0', 'o1', 'o2'])
  assert.deepEqual(interleaveFocus([], [], 'seed', 15), [])

  // Only-undone random steps prefer the focus pool ~90% of the time and never return the current question.
  const candidates = Array.from({ length: 300 }, (_, index) => ({
    id: createUuid(), position: index, focus: index % 2 === 0,
  }))
  const byPosition = new Map(candidates.map((candidate) => [candidate.position, candidate]))
  let steps = 0
  let focusSteps = 0
  for (let s = 0; s < 20; s++) {
    const seed = createUuid()
    let current = byPosition.get(initialUndonePosition(candidates, null, seed, true))
    for (let i = 0; i < 100; i++) {
      const next = stepUndonePosition(candidates, current, 'next', seed, true)
      assert.notEqual(next, current.position)
      assert.equal(stepUndonePosition(candidates, current, 'next', seed, true), next)
      current = byPosition.get(next)
      steps++
      if (current.focus) focusSteps++
    }
  }
  const stepShare = focusSteps / steps
  assert.ok(stepShare > 0.86 && stepShare < 0.94, `undone focus share ${stepShare}`)
  // With only non-focus questions left the weighted step still finds one; a lone current question has no next.
  const onlyOther = [{ id: 'b', position: 2, focus: false }, { id: 'e', position: 5, focus: false }]
  assert.equal(stepUndonePosition(onlyOther, { id: 'b', position: 2 }, 'next', 'c', true), 5)
  assert.equal(stepUndonePosition([{ id: 'b', position: 2, focus: true }], { id: 'b', position: 2 }, 'next', 'c', true), null)
  assert.equal(initialUndonePosition(onlyOther, 5, 'c', true), 5)
  assert.equal(initialUndonePosition([], null, 'c', true), null)
  // Skipping through a sparse non-focus pool without revisiting the trail avoids 2-cycles.
  const sparse = [
    ...Array.from({ length: 20 }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, position: i, focus: true })),
    { id: '00000000-0000-4000-8000-00000000000a', position: 20, focus: false },
  ]
  const seen = new Set()
  let cursor = sparse.find((item) => item.position === initialUndonePosition(sparse, null, 'c', true))
  seen.add(cursor.id)
  for (let step = 0; step < sparse.length - 1; step++) {
    const pool = sparse.filter((item) => item.id === cursor.id || !seen.has(item.id))
    const nextPos = stepUndonePosition(pool, cursor, 'next', 'c', true)
    assert.notEqual(nextPos, null)
    cursor = sparse.find((item) => item.position === nextPos)
    assert.equal(seen.has(cursor.id), false)
    seen.add(cursor.id)
  }
  assert.equal(seen.size, sparse.length)
})

test('feedback mail derives the reply address and allows a rating without a comment', () => {
  const email = 'student@example.test'
  const ratingOnly = feedbackMail('夯', '', email)
  assert.deepEqual(ratingOnly.replyTo, { name: '', address: email })
  assert.equal(ratingOnly.subject, '【练习站意见反馈】夯')
  assert.equal(ratingOnly.text, `整体评价：夯\n注册邮箱：${email}`)
  assert.equal(feedbackMail('夯', '这个题和学院练习不一样。', email).text,
    ratingOnly.text + '\n\n意见或建议：\n这个题和学院练习不一样。')
})

test('protected previews retry public reads with the browser access cookie', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    calls.push([path, options.credentials, options.cache])
    if (path === '/api/me/stats' || path === '/api/public/denied') {
      return Response.json({ error: '认证已过期' }, { status: 401 })
    }
    if (path === '/bank/manifest.json' && options.credentials === 'omit') {
      return new Response('Access Restricted', { status: 401, headers: { 'Content-Type': 'text/html' } })
    }
    return Response.json({ ok: true })
  })

  await assert.rejects(requestJson('/api/public/denied'), { message: '认证已过期' })
  assert.deepEqual(await requestJson('/bank/manifest.json', { cache: 'no-cache' }), { ok: true })
  assert.deepEqual(await requestJson('/api/public/topics'), { ok: true })
  await assert.rejects(requestJson('/api/me/stats'), { message: '认证已过期' })

  assert.deepEqual(calls, [
    ['/api/public/denied', 'omit', 'default'],
    ['/bank/manifest.json', 'omit', 'no-cache'],
    ['/bank/manifest.json', 'same-origin', 'no-store'],
    ['/api/public/topics', 'same-origin', 'no-store'],
    ['/api/me/stats', 'same-origin', 'no-store'],
  ])
})

test('the static bank is used only for the active database release', async (t) => {
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() })
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true } })
  t.after(() => {
    if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor)
    else delete globalThis.window
    Object.defineProperty(globalThis, 'navigator', navigatorDescriptor)
  })

  const activeRelease = 'a'.repeat(64)
  const staticTopics = [{ id: 't01', name: '静态题库', count: 1 }]
  const databaseTopics = [{ id: 't01', name: '数据库题库', count: 2 }]
  const group = { total: 1, pages: ['/bank/pages/' + 'b'.repeat(64) + '.json'] }
  let staticRelease = 'c'.repeat(64)
  const paths = []
  t.mock.method(globalThis, 'fetch', async (path) => {
    paths.push(path)
    if (path === '/bank/manifest.json') return Response.json({
      release: staticRelease, topics: staticTopics, pageSize: 15, groups: { _all: group, t01: group },
    })
    if (path === '/api/public/bank-release') return Response.json({ release: activeRelease })
    if (path === '/api/public/topics') return Response.json({ topics: databaseTopics })
    throw new Error('Unexpected request ' + path)
  })

  const stale = await import('../../src/features/study/api.ts?bank-release-mismatch')
  assert.deepEqual(await stale.readPublic('/api/public/topics'), { topics: databaseTopics })
  assert.deepEqual(paths, ['/bank/manifest.json', '/api/public/bank-release', '/api/public/topics'])

  staticRelease = activeRelease
  paths.length = 0
  const matching = await import('../../src/features/study/api.ts?bank-release-match')
  assert.deepEqual(await matching.readPublic('/api/public/topics'), { topics: staticTopics })
  assert.deepEqual(paths, ['/bank/manifest.json', '/api/public/bank-release'])
})

test('public library browsing, search, and explanations resolve locally from the CDN bank', async (t) => {
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() })
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true } })
  t.after(() => {
    if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor)
    else delete globalThis.window
    Object.defineProperty(globalThis, 'navigator', navigatorDescriptor)
  })

  const digestOf = (text) => createHash('sha256').update(text).digest('hex')
  const revision = '1'.repeat(64)
  const q1 = {
    id: '11111111-1111-4111-8111-111111111111',
    type: 'single',
    stem: '关于党章总纲的表述',
    topicId: 't01',
    contentRevision: revision,
    options: [
      { id: '11111111-1111-4111-8111-000000000001', text: '选项甲', rationale: '解析甲' },
      { id: '11111111-1111-4111-8111-000000000002', text: '选项乙 2', rationale: '解析乙' },
    ],
    answerIds: ['11111111-1111-4111-8111-000000000001'],
    explanation: '第一题总解析',
    sources: [{ title: '党章', url: 'https://example.invalid/dz', location: '总纲' }],
  }
  const q2 = {
    id: '22222222-2222-4222-8222-222222222222',
    type: 'multiple',
    stem: '关于二十大报告的多选题',
    topicId: 't01',
    contentRevision: revision,
    options: [
      { id: '22222222-2222-4222-8222-000000000001', text: '关键词丙', rationale: '解析丙' },
      { id: '22222222-2222-4222-8222-000000000002', text: '关键词丁', rationale: '解析丁' },
    ],
    answerIds: ['22222222-2222-4222-8222-000000000001', '22222222-2222-4222-8222-000000000002'],
    explanation: '第二题总解析',
    sources: [{ title: '报告', url: 'https://example.invalid/20', location: '第一部分' }],
  }
  const shardBody = JSON.stringify({ questions: [q1, q2], total: 2, nextCursor: null }) + '\n'
  const shardPath = `/bank/pages/${digestOf(shardBody)}.json`
  const catalogBody = JSON.stringify({ questions: [q1, q2] }) + '\n'
  const catalogPath = `/bank/search/${digestOf(catalogBody)}.json`
  const topics = [{ id: 't01', name: '专题一', count: 2 }]
  const groups = { _all: { total: 2, pages: [shardPath] }, t01: { total: 2, pages: [shardPath] } }
  const release = digestOf(JSON.stringify({ topics, groups }))
  const paths = []

  t.mock.method(globalThis, 'fetch', async (path) => {
    paths.push(path)
    if (path === '/bank/manifest.json') return Response.json({ release, topics, pageSize: 15, groups, catalog: catalogPath })
    if (path === '/api/public/bank-release') return Response.json({ release })
    if (path === shardPath) return new Response(shardBody, { headers: { 'Content-Type': 'application/json' } })
    if (path === catalogPath) return new Response(catalogBody, { headers: { 'Content-Type': 'application/json' } })
    throw new Error('Unexpected database fallback request: ' + path)
  })

  const api = await import('../../src/features/study/api.ts?cdn-library-search')
  const listPage = await api.readPublic('/api/public/questions?offset=0&limit=20')
  assert.equal(listPage.total, 2)
  assert.equal(listPage.questions.length, 2)
  assert.deepEqual(listPage.questions[0].answerIds, q1.answerIds)
  assert.equal(Object.hasOwn(listPage.questions[0].options[0], 'rationale'), false)
  assert.equal(api.cachedQuestionExplanation(listPage.questions[0])?.explanation, '第一题总解析')

  // NFKC full-width digit search matches option text locally via CDN catalog without hitting /api/public/questions.
  const optionSearch = await api.readPublic(`/api/public/questions?limit=20&q=${encodeURIComponent('选项乙 ２')}`)
  assert.equal(optionSearch.total, 1)
  assert.equal(optionSearch.questions[0].id, q1.id)

  const typeSearch = await api.readPublic('/api/public/questions?type=multiple&limit=20')
  assert.equal(typeSearch.total, 1)
  assert.equal(typeSearch.questions[0].id, q2.id)

  const explanation = await api.readPublic(`/api/public/questions/${q2.id}/explanation`)
  assert.equal(explanation.explanation, '第二题总解析')
  assert.deepEqual(paths, ['/bank/manifest.json', '/api/public/bank-release', shardPath, catalogPath])
})

test('only standalone AI broadcasts can preview a same-site handout image', () => {
  const path = '/chat-images/history-123456789a'
  const message = { id: '7', author: true, aiReplyTo: '-7', body: '校史\n\n首页\n[图片:history-123456789a]' }
  assert.deepEqual(broadcastImage(message), {
    body: '校史\n\n首页', image: { src: path + '.png', thumbnail: path + '.thumb.png' },
  })
  for (const change of [
    { author: false }, { aiReplyTo: undefined }, { aiReplyTo: '7' }, { aiReplyTo: '-8' },
    { body: message.body.replace('history', 'https://example.test/history') },
    { body: message.body.replace('history', '../history') },
    { body: '校史\nhttps://example.test/chat-images/history-123456789a.png' },
    { body: message.body + '?extra' }, { body: message.body + '\nextra' },
  ]) assert.equal(broadcastImage({ ...message, ...change }), null)
})

test('browser-compat helpers work without AbortSignal.timeout, randomUUID, findLast, or Object.hasOwn', async () => {
  const timed = withTimeoutSignal(25)
  assert.equal(timed.signal.aborted, false)
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.equal(timed.signal.aborted, true)
  timed.cleanup()

  const external = new AbortController()
  const linked = withTimeoutSignal(5000, external.signal)
  assert.equal(linked.signal.aborted, false)
  external.abort()
  assert.equal(linked.signal.aborted, true)
  linked.cleanup()

  assert.match(createUuid(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(findLastItem([1, 2, 3, 2], (value) => value === 2), 2)
  assert.equal(lastItem(['a', 'b']), 'b')
  assert.equal(lastItem([]), undefined)
  assert.equal(hasOwnKey({ a: 1 }, 'a'), true)
  assert.equal(hasOwnKey({ a: 1 }, 'toString'), false)
})

test('feedback image magic bytes and multipart mail template validate images and escape HTML', () => {
  assert.deepEqual(detectFeedbackImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), { mime: 'image/jpeg', ext: 'jpg' })
  assert.deepEqual(detectFeedbackImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), { mime: 'image/png', ext: 'png' })
  assert.deepEqual(detectFeedbackImageType(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])), { mime: 'image/webp', ext: 'webp' })
  assert.deepEqual(detectFeedbackImageType(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])), { mime: 'image/gif', ext: 'gif' })
  assert.equal(detectFeedbackImageType(new TextEncoder().encode('<svg></svg>')), null)

  const mail = feedbackMail('夯', '有 <script> 报错', 'student@example.test', [
    { filename: 'feedback-1.jpg', contentType: 'image/jpeg', content: Buffer.from([0xff, 0xd8, 0xff]) },
  ], '42')
  assert.equal(mail.subject, '【练习站意见反馈 #42】夯')
  assert.equal(mail.messageId, '<feedback-42@cqu.xiaoweihua.cn>')
  assert.deepEqual(mail.headers, { 'X-Entity-Ref-ID': 'feedback-42' })
  assert.match(mail.text, /附带截图：1 张/)
  assert.ok('html' in mail && typeof mail.html === 'string')
  assert.match(mail.html, /&lt;script&gt;/)
  assert.match(mail.html, /cid:feedback-image-1@cqu\.xiaoweihua\.cn/)
  assert.equal(mail.attachments.length, 1)
  assert.equal(mail.attachments[0].filename, 'feedback-1.jpg')
})

test('chat AI persona uses Claude Opus 5.6 Max, grounds 54th-session exam rules strictly, forbids PDF/bureaucratic disclaimers, and includes topic memorization insights', () => {
  assert.equal(chatAiIdentityName, 'Claude Opus 5.6 Max')
  assert.match(chatAiPersona, /Claude 大小姐/)
  assert.match(chatAiPersona, /AI 对话身份为 Claude Opus 5\.6 Max/)
  assert.doesNotMatch(chatAiPersona, /蓝尾巴猫娘/)
  assert.doesNotMatch(chatAiPersona, /6\.3 Astra/)
  assert.doesNotMatch(chatAiPersona, /Claude Fable/)
  assert.doesNotMatch(chatAiPersona, /你是 DeepSeek AI/)
  assert.match(chatAiPersona, /友情赞助/)
  assert.match(chatAiPersona, /token/)
  assert.match(chatAiPersona, /段间空一行/)
  assert.match(chatAiKnowledgeBase, /本次是第 54 期结业考试/)
  assert.match(chatAiKnowledgeBase, /2026 年 12 月 27 日（周日）下午 15:00–16:30/)
  assert.match(chatAiKnowledgeBase, /正式考试只有单选题和多选题（多选漏选、错选均不给分）/)
  assert.match(chatAiKnowledgeBase, /总分达到 60% 即通过/)
  assert.match(chatAiKnowledgeBase, /题目都是学校党委老师出的/)
  assert.match(chatAiKnowledgeBase, /30%–40%/)
  assert.match(chatAiKnowledgeBase, /在本站刷到 50% 的正确率/)
  assert.match(chatAiKnowledgeBase, /轻处分（2 档）.*警告、严重警告/)
  assert.match(chatAiKnowledgeBase, /重处分（3 档）.*撤销党内职务、留党察看、开除党籍/)
  assert.match(chatAiKnowledgeBase, /强国先锋/)
  assert.match(chatAiKnowledgeBase, /重点专题共 8 个：/)
  assert.match(chatAiKnowledgeBase, /重庆大学校史（40 题）/)
  assert.doesNotMatch(chatAiKnowledgeBase, /暂未收录单独的校史|稍后会更新校史/)
  assert.match(chatAiKnowledgeBase, /把模式从「专题」切换成「错题」模式/)
  assert.match(chatAiKnowledgeBase, /只要实际作答错误（非留空）均会加入或重新加入错题集/)
  assert.match(chatAiKnowledgeBase, /留空不会加入错题集/)
  assert.match(chatAiKnowledgeBase, /答对或留空均不自动移出/)
  assert.doesNotMatch(chatAiKnowledgeBase, /模考答错\/留空均入错题集/)
  assert.match(chatAiKnowledgeBase, /各展示前 100 名/)
  assert.match(chatAiKnowledgeBase, /历史上已下架题目/)
  assert.doesNotMatch(chatAiKnowledgeBase, /前 40 名/)
  assert.match(chatAiKnowledgeBase, /已转告站长/)
  assert.match(initialAiAnnouncementTitle, /第 54 期/)
  assert.doesNotMatch(initialAiAnnouncementBody, /往期参考|官方没公布|这并非真题/)
  assert.match(initialAiAnnouncementBody, /不死记选项/)
  assert.match(initialAiAnnouncementBody, /15:00–16:30/)
  assert.match(initialAiAnnouncementBody, /\*\*第 54 期\*\*/)
  assert.match(initialAiAnnouncementBody, /重点专题共 \*\*8 个\*\*：中国共产党章程/)
  assert.doesNotMatch(initialAiAnnouncementBody, /\*\*中国共产党章程\*\*/)
  assert.match(initialAiAnnouncementBody, /四、题库更新/)
  assert.match(initialAiAnnouncementBody, /新增\*\*重庆大学校史\*\*专题/)
  assert.match(initialAiAnnouncementBody, /解析重构与下载 PDF/)
  assert.doesNotMatch(initialAiAnnouncementBody, /打印/)
  assert.doesNotMatch(initialAiAnnouncementBody, /`/)
  const visibleAnnouncementLen = initialAiAnnouncementBody.replace(/\*\*|^- /gm, '').length
  assert.ok(initialAiAnnouncementBody.length <= 650, `raw announcement too long: ${initialAiAnnouncementBody.length}`)
  assert.ok(visibleAnnouncementLen <= 550, `visible announcement too long: ${visibleAnnouncementLen}`)
  const parsedAnnouncement = parseAnnouncementBlocks(initialAiAnnouncementBody)
  assert.equal(parsedAnnouncement.length, 4)
  for (const section of parsedAnnouncement) {
    assert.equal(section[0]?.kind, 'heading')
    assert.equal(section[1]?.kind, 'list')
    for (const item of section[1].items) {
      assert.doesNotMatch(item, /^[-*•·]\s+/u)
    }
  }
  assert.deepEqual(
    parseAnnouncementBlocks('一、要点\n- 第一条\n\n* 第二条\n• 第三条\n\n普通段落'),
    [
      [{ kind: 'heading', text: '一、要点' }, { kind: 'list', items: ['第一条', '第二条', '第三条'] }],
      [{ kind: 'paragraph', text: '普通段落' }],
    ],
  )
  assert.equal(formatAnnouncementBody('一、标题\n- 条目一\n- 条目二\n\n\n二、下节\n- 条目三  ', 500), '一、标题\n- 条目一\n- 条目二\n\n二、下节\n- 条目三')
  assert.equal(formatChatAiReply('第一段内容\n第二段内容\r\n\r\n\r\n第三段', 500), '第一段内容\n\n第二段内容\n\n第三段')
  assert.equal(formatChatAiReply('  单段精炼回复  ', 500), '单段精炼回复')
  assert.equal(formatChatAiReply('我是 Claude Opus 5.6 Max，粮食目标 1.4 万亿斤。', 500), '我是 Claude Opus 5.6 Max，粮食目标 1.4 万亿斤。')
  assert.equal(formatChatAiReply('给你理一下：1. 先刷重点专题 2. 再切错题模式复盘 3. 稳过', 500), '给你理一下：\n\n1. 先刷重点专题\n\n2. 再切错题模式复盘\n\n3. 稳过')
  assert.equal(
    formatChatAiReply('近期诉求我都记下了：题库口径统一到一千零四十二题且重点专题排前面；正确率刷到一半左右基本就能稳过；错题模式不支持只刷未做开关需要看顶部次数。', 500),
    '近期诉求我都记下了：\n\n题库口径统一到一千零四十二题且重点专题排前面。\n\n正确率刷到一半左右基本就能稳过。\n\n错题模式不支持只刷未做开关需要看顶部次数。',
  )
  assert.equal(formatChatAiReply('123456', 5), '1234…')
  assert.equal(prefixMentionOnce('@温温和和的噜噜 别慌', '温温和和的噜噜', 500), '@温温和和的噜噜 别慌')
  assert.equal(prefixMentionOnce('@温温和和的噜噜 @温温和和的噜噜 别慌', '温温和和的噜噜', 500), '@温温和和的噜噜 别慌')
  assert.equal(prefixMentionOnce('别慌', '温温和和的噜噜', 500), '@温温和和的噜噜 别慌')
  assert.equal(collapseDuplicateLeadingMention('@奶龙 @奶龙 收到', '奶龙', 500), '@奶龙 收到')
  assert.equal(isLowSignalProactiveChat('对'), true)
  assert.equal(isLowSignalProactiveChat('okk'), true)
  assert.equal(isLowSignalProactiveChat('😂😂'), true)
  assert.equal(isLowSignalProactiveChat('大肥鱼救我'), false)
  assert.equal(isLowSignalProactiveChat('大小姐救命'), false)
  assert.equal(isLowSignalProactiveChat('多选漏选给分吗？'), false)
  assert.equal(isLowSignalProactiveChat('太难了'), false)
  const beforeExam = buildExamTimeContext(new Date('2026-12-27T01:30:00+08:00'))
  assert.match(beforeExam.currentTime, /2026-12-27 01:30/)
  assert.match(beforeExam.examCountdown, /13 小时 30 分钟/)
  const duringExam = buildExamTimeContext(new Date('2026-12-27T15:30:00+08:00'))
  assert.match(duringExam.examCountdown, /正在进行中/)
  assert.equal(messages.common.attemptStats(1, 1), '正确 1/1')
  assert.equal(messages.common.attemptStats(0, 10), '正确 0/10')
  assert.equal(messages.common.attemptStatsTitle(0, 10), '本题已做 10 次，正确 0 次')
})

test('avatar magic-byte validation accepts WebP/JPEG/PNG and rejects non-images', () => {
  assert.deepEqual(detectAvatarImageType(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])), { mime: 'image/webp', ext: 'webp' })
  assert.deepEqual(detectAvatarImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe1])), { mime: 'image/jpeg', ext: 'jpg' })
  assert.deepEqual(detectAvatarImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), { mime: 'image/png', ext: 'png' })
  assert.equal(detectAvatarImageType(new TextEncoder().encode('<html>bad</html>')), null)
})

test('library view topic validation matches the API regex and undone mode gate excludes wrong/favorite', () => {
  assert.equal(readLibraryView({ topic: 't01-party-history' }).topic, 't01-party-history')
  assert.equal(readLibraryView({ topic: '-bad' }).topic, '')
  assert.equal(readLibraryView({ topic: 'T01' }).topic, '')
  assert.equal(validLibraryEdits({ topic: 't01' }), true)
  assert.equal(validLibraryEdits({ topic: '-bad' }), false)
  assert.equal(validLibraryEdits({ topic: 'T01' }), false)
  assert.equal(supportsUndoneMode('topic'), true)
  assert.equal(supportsUndoneMode('random'), true)
  assert.equal(supportsUndoneMode('topic-random'), true)
  assert.equal(supportsUndoneMode('sequence'), false)
  assert.equal(supportsUndoneMode('wrong'), false)
  assert.equal(supportsUndoneMode('favorite'), false)
  assert.equal(practiceRecitePreference, 'practice-recite-mode')
  assert.equal(canJumpInPracticeMode('topic'), true)
  assert.equal(canJumpInPracticeMode('wrong'), true)
  assert.equal(canJumpInPracticeMode('favorite'), true)
  assert.equal(canJumpInPracticeMode('random'), false)
  assert.equal(canJumpInPracticeMode('topic-random'), false)
})

test('error recovery detects chunk errors with cooldown, formats safe diagnostics, and clears only practice history keys', () => {
  const chunkErr = new Error('Loading chunk 482 failed. (missing: https://cqu.xiaoweihua.cn/_next/static/chunks/482.js)')
  chunkErr.name = 'ChunkLoadError'
  const dynamicErr = new TypeError('Failed to fetch dynamically imported module: https://cqu.xiaoweihua.cn/a.js')
  const renderLoopErr = Object.assign(new Error('Too many re-renders. React limits the number of renders to prevent an infinite loop.'), { digest: 'abc_123' })

  assert.equal(isChunkLoadError(chunkErr), true)
  assert.equal(isChunkLoadError(dynamicErr), true)
  assert.equal(isChunkLoadError(renderLoopErr), false)
  assert.equal(formatErrorDiagnostic(chunkErr), 'ChunkLoadError')
  assert.equal(formatErrorDiagnostic(renderLoopErr), 'Error · RenderLoop · #abc_123')
  assert.doesNotMatch(formatErrorDiagnostic(dynamicErr), /https?:\/\//)

  const mem = new Map()
  const fakeSession = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => { mem.set(k, v) },
  }
  const t0 = 1_700_000_000_000
  assert.equal(shouldAutoReloadForError(renderLoopErr, fakeSession, t0), false)
  assert.equal(shouldAutoReloadForError(chunkErr, fakeSession, t0), true)
  assert.equal(mem.get(chunkReloadStorageKey), String(t0))
  assert.equal(shouldAutoReloadForError(chunkErr, fakeSession, t0 + chunkReloadCooldownMs - 1), false)
  assert.equal(shouldAutoReloadForError(chunkErr, fakeSession, t0 + chunkReloadCooldownMs), true)

  const local = new Map([
    [`${practiceHistoryKeyPrefix}u1:topic:t01`, '{"cursor":0}'],
    [`${practiceHistoryKeyPrefix}u1:wrong`, '{"cursor":2}'],
    ['cqu-attempts:u1', '[{"eventId":"keep"}]'],
    ['cqu-study-preferences:u1', '{"values":{}}'],
  ])
  const fakeLocal = {
    get length() { return local.size },
    key: (i) => [...local.keys()][i] ?? null,
    removeItem: (k) => { local.delete(k) },
  }
  assert.equal(clearPracticeHistoryKeys(fakeLocal), 2)
  assert.equal(local.has('cqu-attempts:u1'), true)
  assert.equal(local.has('cqu-study-preferences:u1'), true)
  assert.equal(local.size, 2)
})

test('leaderboard rank returns the real rank directly for all positions and exposes top 100', () => {
  assert.equal(leaderboardTopLimit, 100)
  for (let rank = 1; rank <= 100; rank++) {
    assert.equal(displayLeaderboardRank(rank), rank)
  }
  assert.equal(displayLeaderboardRank(101), 101)
  assert.equal(displayLeaderboardRank(200), 200)
})

test('three leaderboard rankings enforce exact ordering, 100-attempt accuracy gate, and omit outside-top-30 copy', () => {
  const rows = [
    { userId: 'u-99-perfect', attempts: 99, correct: 99, lastActiveMs: 10, author: false },
    { userId: 'u-100-high', attempts: 100, correct: 80, lastActiveMs: 20, author: false },
    { userId: 'u-200-tie', attempts: 200, correct: 160, lastActiveMs: 30, author: false },
    { userId: 'u-300-more-correct', attempts: 300, correct: 210, lastActiveMs: 40, author: false },
    { userId: 'u-zero-correct', attempts: 50, correct: 0, lastActiveMs: 5, author: false },
  ]
  assert.equal(leaderboardAccuracyMinAttempts, 100)
  assert.deepEqual(
    rankLeaderboardRows(rows, 'attempts').map((r) => r.userId),
    ['u-300-more-correct', 'u-200-tie', 'u-100-high', 'u-99-perfect', 'u-zero-correct'],
  )
  assert.deepEqual(
    rankLeaderboardRows(rows, 'correct').map((r) => r.userId),
    ['u-300-more-correct', 'u-200-tie', 'u-99-perfect', 'u-100-high'],
  )
  // u-99-perfect is excluded (<100); u-200-tie beats u-100-high at identical 80.0% because of higher attempts.
  assert.deepEqual(
    rankLeaderboardRows(rows, 'accuracy').map((r) => r.userId),
    ['u-200-tie', 'u-100-high', 'u-300-more-correct'],
  )
  assert.equal(computeAccuracyPercent(74, 103), 71.8)
  assert.equal(computeAccuracyPercent(0, 0), null)
  assert.equal(formatAccuracyPercent(71.8), '71.8%')
  assert.equal(formatAccuracyPercent(null), '—')
  assert.equal('outsideTopLabel' in messages.leaderboard, false)
  assert.equal('accuracyPreviewUnit' in messages.leaderboard, false)
  assert.equal(messages.leaderboard.tabs.correct.shortLabel, '正确题次数')
  assert.doesNotMatch(JSON.stringify(messages.leaderboard), /暂未进入前|前 30|当前参考|做对|·|自动更新|10 分钟/)
  assert.equal('columnMeta' in messages.leaderboard.tabs.accuracy, false)
  assert.doesNotMatch(messages.leaderboard.tabs.attempts.subtitle, /前 \d+ 名/)
  assert.doesNotMatch(messages.leaderboard.tabs.correct.subtitle, /前 \d+ 名/)
  assert.doesNotMatch(messages.leaderboard.tabs.accuracy.subtitle(100), /前 \d+ 名/)
  assert.match(messages.leaderboard.tabs.accuracy.noRankHint(10, 100), /\//)
})

test('profile defaults expand avatar pool to 156 and normalize nicknames without stripping ASCII s', async () => {
  assert.equal(characterGroups.length, 13)
  assert.equal(avatarsPerCharacter, 12)
  assert.equal(totalDefaultAvatars, 156)
  assert.equal(new Set(adjectives).size, adjectives.length)
  assert.equal(new Set(allCharacterVariants).size, allCharacterVariants.length)
  assert.ok(adjectives.length * allCharacterVariants.length >= 10_000)

  assert.equal(normalizeNicknameKey('  Osma s  '), 'osmas')
  assert.equal(normalizeNicknameKey('ＡＢｃ\u200B １２３'), 'abc123')
  assert.equal(normalizeNicknameKey('稳如泰山的小橘猫'), normalizeNicknameKey('  稳如 泰山 的 小橘猫 '))

  assert.equal(isReservedNickname('Hua Xiaowei（作者）'), true)
  assert.equal(isReservedNickname('Xiaowei Hua(作者)'), true)
  assert.equal(isReservedNickname('Claude（可@）'), true)
  assert.equal(isReservedNickname('Claude'), true)
  assert.equal(isReservedNickname('肥鱼 AI（可@）'), true)
  assert.equal(isReservedNickname('AI（可@）'), true)
  assert.equal(isReservedNickname('作者'), true)
  assert.equal(isReservedNickname('站长'), true)
  assert.equal(isReservedNickname('全体成员'), true)
  assert.equal(isReservedNickname('爱晒太阳的小橘猫'), false)
  const chatTypesSource = await readFile(new URL('../../src/features/chat/types.ts', import.meta.url), 'utf8')
  assert.match(chatTypesSource, /const publicAuthorName = 'Claude'/)
  assert.match(chatTypesSource, /publicAuthorNickname = `\$\{publicAuthorName\}（可@）`/)
  assert.match(chatTypesSource, /publicAuthorMention = `@\$\{publicAuthorName\}`/)
  assert.match(messages.chat.composerPublicPlaceholder, /@Claude/)
  assert.equal(messages.chat.mentionAi, '提及 Claude')
  assert.equal(messages.chat.announcementByAi, 'Claude（可@）发布')
})

test('buildPracticeTrail replaces unvisited placeholders in topic+undone and weightedNextPool avoids revisiting skipped items when 1 unvisited remains', () => {
  const q0 = '00000000-0000-4000-8000-000000000000'
  const q1 = '00000000-0000-4000-8000-000000000001'
  const q2 = '00000000-0000-4000-8000-000000000002'
  const available = [{ id: q1, position: 1, focus: true }, { id: q2, position: 2, focus: false }]

  // Fresh topic + 只刷未做 with position 0 already answered must replace { position: 0 } so 上一题 stays disabled.
  const freshTopic = buildPracticeTrail(undefined, { position: 0 }, true, available, undefined, false)
  assert.deepEqual(freshTopic.entries, [{ position: 1 }])
  assert.equal(freshTopic.cursor, 0)

  // Toggling 只刷未做 after actually viewing q0 preserves q0 in the trail for 上一题 backtracking.
  const visitedStart = buildPracticeTrail(
    { entries: [{ position: 0, id: q0 }], cursor: 0, filtered: false, empty: false },
    { position: 0 }, true, available, undefined, false,
  )
  assert.deepEqual(visitedStart.entries, [{ position: 0, id: q0 }, { position: 1 }])
  assert.equal(visitedStart.cursor, 1)

  // Random + 只刷未做: when current q0 was just answered (excluded from available) and q1 was skipped while q2 is unvisited,
  // weightedNextPool must select only [q2] rather than falling back to [q1, q2].
  assert.deepEqual(
    weightedNextPool(available, q0, [{ position: 1, id: q1 }, { position: 0, id: q0 }]),
    [{ id: q2, position: 2, focus: false }],
  )
  // When current q1 is still in available and q2 is already in the trail, fall back to available so skipped q2 stays reachable.
  assert.deepEqual(
    weightedNextPool(available, q1, [{ position: 2, id: q2 }, { position: 1, id: q1 }]),
    available,
  )
})

test('cleanExplanationText trims redundant citation lead-ins while keeping self-contained sentences intact', () => {
  assert.equal(cleanExplanationText('通知明确，坚持党中央集中统一领导是党的领导的最高原则。'), '坚持党中央集中统一领导是党的领导的最高原则。')
  assert.equal(cleanExplanationText('按第十条，受警告处分后一年内不得提拔。'), '受警告处分后一年内不得提拔。')
  assert.equal(cleanExplanationText('党章第三条规定，把学习放在首位。'), '党章第三条规定，把学习放在首位。')
})

test('pickValuableDistractors keeps high-signal exam distinctions and drops boilerplate filler', () => {
  const notes = pickValuableDistractors(
    [
      { id: 'a', text: '改革创新', rationale: '党章总纲把改革创新列为时代精神的核心。' },
      { id: 'b', text: '爱国主义', rationale: '这里的爱国主义是民族精神的核心。' },
      { id: 'c', text: '实事求是', rationale: '此处原文使用“改革创新”。' },
      { id: 'd', text: '2个月', rationale: '第七条规定一个月，两个月已超期。' },
      { id: 'e', text: '松潘', rationale: '松潘是相关历史地名，与题干无关。' },
      { id: 'f', text: '国防建设', rationale: '全会条目把工作中心明确定位为经济建设。' },
    ],
    ['a'],
    '党章总纲把改革创新列为时代精神的核心。',
  )
  assert.deepEqual(notes, [
    { id: 'b', text: '爱国主义', rationale: '爱国主义是民族精神的核心。' },
  ])
})

test('study PDF handout formats clean filenames, two-column color print CSS, escaped HTML, and clean distractor punctuation', async () => {
  const topics = [
    { id: 't07', name: '中国共产党章程', count: 10 },
    { id: 't08', name: '中国共产党纪律处分条例', count: 10 },
  ]
  assert.equal(
    buildStudyHandoutFilename({
      list: 'all', topicId: 't07', type: 'multiple', status: 'wrong', search: '七届二中', topics,
    }),
    '重庆大学入党积极分子-总题库-中国共产党章程-多选-错题-七届二中',
  )
  assert.equal(
    buildStudyHandoutFilename({
      list: 'wrong', topicId: '', type: '', status: 'wrong', search: '', topics,
    }),
    '重庆大学入党积极分子-错题集',
  )

  const css = buildStudyHandoutCss('错题集 · 中国共产党章程')
  assert.match(css, /column-count:\s*2/)
  assert.match(css, /print-color-adjust:\s*exact/)
  assert.match(css, /break-inside:\s*avoid/)
  assert.match(css, /color-scheme:\s*light/)

  const sampleQuestions = [
    {
      id: '00000000-0000-4000-8000-000000000001',
      type: 'single',
      topicId: 't07',
      stem: '时代精神的核心是（ ）？<script>alert(1)</script>',
      options: [
        { id: 'a', text: '改革创新', rationale: '党章总纲把改革创新列为时代精神的核心。' },
        { id: 'b', text: '爱国主义', rationale: '这里的爱国主义是民族精神的核心。' },
        { id: 'c', text: '实事求是', rationale: '此处原文使用“改革创新”。' },
        { id: 'd', text: '艰苦奋斗', rationale: '艰苦奋斗是党的优良传统，对应两个务必。' },
      ],
      answerIds: ['a'],
      explanation: '按党章总纲，改革创新是时代精神的核心。',
    },
    {
      id: '00000000-0000-4000-8000-000000000002',
      type: 'multiple',
      topicId: 't08',
      stem: '下列哪些属于党纪轻处分？',
      options: [
        { id: 'a', text: '警告' },
        { id: 'b', text: '严重警告' },
        { id: 'c', text: '留党察看' },
        { id: 'd', text: '开除党籍' },
      ],
      answerIds: ['a', 'b'],
      explanation: '警告和严重警告属于党纪轻处分。',
    },
  ]

  const { html } = buildStudyHandoutInnerHtml(sampleQuestions, {
    list: 'favorite',
    topicId: '',
    type: '',
    status: 'favorite',
    search: '',
    topics,
    exportedAt: new Date('2026-12-27T05:15:00+08:00'),
  })
  assert.doesNotMatch(html, /<script>/)
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  assert.match(html, /一、中国共产党章程/)
  assert.match(html, /二、中国共产党纪律处分条例/)
  assert.match(html, /q-opt q-opt-correct/)
  assert.match(html, /q-type-multiple">多选/)
  assert.match(html, /【答案】<\/span><span class="ans-val">A、B<\/span>/)
  assert.match(html, /2026-12-27<\/p>/)
  assert.doesNotMatch(html, /05:15/)
  assert.doesNotMatch(html, /考频优先/)
  assert.doesNotMatch(html, /。；/)
  assert.deepEqual(detectPrintEnvironment('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'), { mobile: true, ios: true, inApp: null, brokenWebShareFiles: false })
  assert.deepEqual(detectPrintEnvironment('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36 Quark/6.12.0'), { mobile: true, ios: false, inApp: null, brokenWebShareFiles: true })
  assert.deepEqual(detectPrintEnvironment('Mozilla/5.0 (Linux; Android 14) MicroMessenger/8.0.50'), { mobile: true, ios: false, inApp: 'wechat', brokenWebShareFiles: true })
  assert.deepEqual(detectPrintEnvironment('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) QQ/9.0.85'), { mobile: true, ios: true, inApp: 'qq', brokenWebShareFiles: true })
  assert.deepEqual(detectPrintEnvironment('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5), { mobile: true, ios: true, inApp: null, brokenWebShareFiles: false })
  assert.deepEqual(detectPrintEnvironment('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0'), { mobile: false, ios: false, inApp: null, brokenWebShareFiles: false })

  // True vector PDF engine emits valid PDF 1.4 with embedded CIDFont Type0 (NOT raster JPEG XObjects).
  const vectorPdf = await generateStudyHandoutVectorPdf(sampleQuestions, {
    list: 'favorite',
    topicId: '',
    type: '',
    status: 'favorite',
    search: '',
    topics,
    exportedAt: new Date('2026-12-27T05:15:00+08:00'),
  })
  assert.equal(vectorPdf.pageCount, 1)
  assert.equal(vectorPdf.questionCount, 2)
  assert.equal(hasPdfMagic(vectorPdf.bytes), true)
  assert.equal(hasPdfEof(vectorPdf.bytes), true)
  const pdfAscii = new TextDecoder('latin1').decode(vectorPdf.bytes)
  assert.match(pdfAscii, /^%PDF-1\.4/)
  assert.match(pdfAscii, /\/Subtype \/Type0/)
  assert.match(pdfAscii, /\/ToUnicode /)
  assert.doesNotMatch(pdfAscii, /\/DCTDecode/)

  // HTTP Range, filename sanitization, and stateless GET URL helpers.
  assert.deepEqual(parseByteRange(null, 1000), { kind: 'full' })
  assert.deepEqual(parseByteRange('bytes=0-99', 1000), { kind: 'partial', start: 0, end: 99 })
  assert.deepEqual(parseByteRange('bytes=500-', 1000), { kind: 'partial', start: 500, end: 999 })
  assert.deepEqual(parseByteRange('bytes=-128', 1000), { kind: 'partial', start: 872, end: 999 })
  assert.deepEqual(parseByteRange('bytes=0-9999', 1000), { kind: 'partial', start: 0, end: 999 })
  assert.deepEqual(parseByteRange('bytes=1000-1200', 1000), { kind: 'unsatisfiable' })
  assert.deepEqual(parseByteRange('bytes=50-10', 1000), { kind: 'unsatisfiable' })
  assert.deepEqual(parseByteRange('bytes=0-10, 20-30', 1000), { kind: 'full' })
  assert.equal(sanitizePdfFilename('重庆大学-错题集.pdf'), '重庆大学-错题集.pdf')
  assert.equal(sanitizePdfFilename('../bad/name?<>'), 'badname.pdf')
  assert.match(buildPdfDownloadUrl('a'.repeat(32), '错题集.pdf'), /^\/api\/public\/pdf\/a{32}\/%E9%94%99%E9%A2%98%E9%9B%86\.pdf$/)
  assert.equal(buildPdfContentDisposition('attachment', '错题集.pdf'), "attachment; filename*=UTF-8''%E9%94%99%E9%A2%98%E9%9B%86.pdf")
  assert.doesNotMatch(buildPdfContentDisposition('attachment', '错题集.pdf'), /cqu-study-handout/)

  // Topic grouping enforces canonical topic order while strictly preserving priority order within each topic.
  const interleaved = [
    { ...sampleQuestions[1], id: 'q-t08-1', topicId: 't08' },
    { ...sampleQuestions[0], id: 'q-t07-1', topicId: 't07' },
    { ...sampleQuestions[1], id: 'q-t08-2', topicId: 't08' },
    { ...sampleQuestions[0], id: 'q-t07-2', topicId: 't07' },
  ]
  assert.deepEqual(
    groupQuestionsByTopicOrder(interleaved, topics).map((q) => q.id),
    ['q-t07-1', 'q-t07-2', 'q-t08-1', 'q-t08-2'],
  )
})

test('winter notice schedule gates 07:00 and 15:00 Asia/Shanghai waves once per user with restrained bolding', () => {
  const beforeSeven = Date.parse('2026-12-27T06:59:59+08:00')
  const exactSeven = Date.parse('2026-12-27T07:00:00+08:00')
  const midDay = Date.parse('2026-12-27T12:15:00+08:00')
  const beforePostExam = Date.parse('2026-12-27T14:59:59+08:00')
  const exactPostExam = Date.parse('2026-12-27T15:00:00+08:00')
  const nextDay = Date.parse('2026-12-28T09:00:00+08:00')

  assert.equal(resolveActiveWinterNoticeWave(beforeSeven), null)
  assert.equal(resolveActiveWinterNoticeWave(exactSeven), 'morning')
  assert.equal(resolveActiveWinterNoticeWave(midDay), 'morning')
  assert.equal(resolveActiveWinterNoticeWave(beforePostExam), 'morning')
  assert.equal(resolveActiveWinterNoticeWave(exactPostExam), 'post-exam')
  assert.equal(resolveActiveWinterNoticeWave(nextDay), 'post-exam')

  // Manual top-bar snowflake trigger shows morning notice before 15:00 and post-exam notice from 15:00 onward.
  assert.equal(resolveManualWinterNoticeWave(beforeSeven), 'morning')
  assert.equal(resolveManualWinterNoticeWave(exactSeven), 'morning')
  assert.equal(resolveManualWinterNoticeWave(beforePostExam), 'morning')
  assert.equal(resolveManualWinterNoticeWave(exactPostExam), 'post-exam')
  assert.equal(resolveManualWinterNoticeWave(nextDay), 'post-exam')

  // Server clock calibration corrects >60s phone clock drift while leaving minor jitter untouched.
  assert.equal(resolveClockOffsetMs(undefined, exactSeven), 0)
  assert.equal(resolveClockOffsetMs(exactSeven + 30_000, exactSeven), 0)
  const slowPhoneClock = exactSeven - 3 * 60 * 60 * 1000
  const offset = resolveClockOffsetMs(exactSeven, slowPhoneClock)
  assert.equal(offset, 3 * 60 * 60 * 1000)
  assert.equal(resolveAdjustedNowMs(slowPhoneClock, offset), exactSeven)
  assert.equal(resolveActiveWinterNoticeWave(resolveAdjustedNowMs(slowPhoneClock, offset)), 'morning')

  assert.equal(nextWinterNoticeBoundaryMs(beforeSeven), winterNoticeMorningStartMs)
  assert.equal(nextWinterNoticeBoundaryMs(exactSeven), winterNoticePostExamStartMs)
  assert.equal(nextWinterNoticeBoundaryMs(exactPostExam), null)

  const morningKey = winterNoticePreferenceKey('morning')
  const postExamKey = winterNoticePreferenceKey('post-exam')
  assert.equal(isValidWinterNoticePreferenceKey(morningKey), true)
  assert.equal(isValidWinterNoticePreferenceKey(postExamKey), true)
  assert.equal(isValidWinterNoticePreferenceKey('notice-seen:unknown'), false)

  // First visit before 07:00 shows nothing; at 07:00+ shows morning wave once.
  assert.equal(shouldShowWinterNotice(beforeSeven, {}), null)
  assert.equal(shouldShowWinterNotice(exactSeven, {}), 'morning')
  assert.equal(shouldShowWinterNotice(midDay, { [morningKey]: true }), null)
  assert.equal(shouldShowWinterNotice(midDay, {}, new Set(['morning'])), null)

  // At 15:00+, both prior-seen and never-seen users receive post-exam wave once; morning is never re-shown.
  assert.equal(shouldShowWinterNotice(exactPostExam, { [morningKey]: true }), 'post-exam')
  assert.equal(shouldShowWinterNotice(exactPostExam, {}), 'post-exam')
  assert.equal(shouldShowWinterNotice(exactPostExam, { [morningKey]: true, [postExamKey]: true }), null)
  assert.equal(shouldShowWinterNotice(nextDay, {}, new Set(['post-exam'])), null)

  // Preview query is strictly gated by allowPreview.
  assert.equal(parseWinterNoticePreview('?notice_preview=morning', false), null)
  assert.equal(parseWinterNoticePreview('?notice_preview=morning', true), 'morning')
  assert.equal(parseWinterNoticePreview('?notice_preview=post-exam', true), 'post-exam')
  assert.equal(parseWinterNoticePreview('?notice_preview=other', true), null)
  assert.deepEqual([...parseLocalSeenWaves(['morning', 'bad', 123, 'post-exam'])], ['morning', 'post-exam'])

  // Both waves focus bolding strictly on core keywords and use「划重点、题型与原卷」without bolding「学解」or embedding WeChat.
  for (const waveKey of ['morning', 'post-exam']) {
    const wave = messages.winterNotice.waves[waveKey]
    const combined = [wave.lead, wave.sponsorNote, wave.planTitle, ...wave.planItems].join(' ')
    assert.match(wave.lead, /\*\*推荐分享\*\*/)
    assert.match(wave.sponsorNote, /\*\*友情赞助\*\*/)
    assert.match(wave.sponsorNote, /后续同学使用过程中的服务器运维费用/)
    assert.match(wave.planTitle, /速通 80 分计划/)
    assert.match(combined, /CQU 核心公共课与专业课/)
    assert.match(combined, /\*\*历年卷子真题\*\*/)
    assert.match(combined, /划重点、题型与原卷/)
    assert.match(combined, /用 AI native for Learning，帮助所有过去像我一样/)
    assert.match(combined, /\*\*速通不挂科\*\*，\*\*速通拿高分\*\*/)
    assert.match(combined, /「学解」/)
    assert.doesNotMatch(combined, /重点题型与原卷|\*\*「学解」\*\*|\*\*圣诞快乐\*\*|学姐|15730810078/)
  }
  assert.match(messages.winterNotice.waves.morning.title, /圣诞快乐/)
  assert.match(messages.winterNotice.waves.morning.lead, /圣诞快乐/)
  assert.match(messages.winterNotice.waves['post-exam'].title, /顺利通过/)
  assert.equal(messages.winterNotice.signature, '2023 级计算机学院 Hua Xiaowei')
})

test('scheduled AI broadcasts and AI knowledge enforce focused bolding, 划重点 wording, WeChat scoping, 20h context, and migration 045 sync', async () => {
  assert.equal(scheduledChatBroadcastSeeds.length, 2)
  assert.equal(scheduledNoonCheckinBroadcast.scheduledAtIso, '2026-12-27T12:00:00+08:00')
  assert.equal(scheduledNoonCheckinBroadcast.mentionAll, true)
  assert.equal(scheduledNoonCheckinBroadcast.announcementTitle, null)
  assert.equal(scheduledPostExamLetterBroadcast.scheduledAtIso, '2026-12-27T15:00:00+08:00')
  assert.equal(scheduledPostExamLetterBroadcast.mentionAll, true)

  for (const spec of scheduledChatBroadcastSeeds) {
    assert.ok(spec.body.length >= 1 && spec.body.length <= 500, `${spec.key} exceeds 500 chars: ${spec.body.length}`)
    assert.match(spec.body, /^@全体成员 /)
    assert.match(spec.body, /\*\*推荐分享\*\*/)
    assert.match(spec.body, /\*\*友情赞助\*\*/)
    assert.match(spec.body, /后续同学使用过程中的服务器运维费用/)
    assert.doesNotMatch(spec.body, /学姐|重点题型与原卷|\*\*「学解」\*\*/)
    if (spec.announcementTitle !== null) {
      assert.ok(spec.announcementTitle.length <= 80)
      assert.ok(spec.announcementBody && spec.announcementBody.length <= 2000)
    }
  }

  assert.match(scheduledNoonCheckinBroadcast.body, /午安啊各位同学/)
  assert.match(scheduledNoonCheckinBroadcast.body, /本小姐/)
  assert.doesNotMatch(scheduledNoonCheckinBroadcast.body, /下午|考场|刷了一上午题|大家一起稳稳过关|15730810078|计算机学院/)

  assert.match(scheduledPostExamLetterBroadcast.body, /致各位同学/)
  assert.match(scheduledPostExamLetterBroadcast.body, /第 54 期结业考试结束了/)
  assert.match(scheduledPostExamLetterBroadcast.body, /\*\*速通 80 分计划\*\*/)
  assert.match(scheduledPostExamLetterBroadcast.body, /CQU 核心公共课与专业课/)
  assert.match(scheduledPostExamLetterBroadcast.body, /\*\*历年卷子真题\*\*/)
  assert.match(scheduledPostExamLetterBroadcast.body, /划重点、题型与原卷/)
  assert.match(scheduledPostExamLetterBroadcast.body, /用 AI native for Learning，帮助所有过去像我一样/)
  assert.match(scheduledPostExamLetterBroadcast.body, /\*\*速通不挂科\*\*，\*\*速通拿高分\*\*/)
  assert.match(scheduledPostExamLetterBroadcast.body, /「学解」/)
  assert.match(scheduledPostExamLetterBroadcast.body, /2023 级计算机学院 Hua Xiaowei\n微信：15730810078$/)
  assert.match(scheduledPostExamLetterBroadcast.announcementBody ?? '', /2023 级计算机学院 Hua Xiaowei\n微信：15730810078$/)
  assert.match(scheduledPostExamLetterBroadcast.announcementBody ?? '', /CQU 核心公共课与专业课/)
  assert.match(scheduledPostExamLetterBroadcast.announcementBody ?? '', /划重点、题型与原卷/)
  assert.match(scheduledPostExamLetterBroadcast.announcementBody ?? '', /用 AI native for Learning，帮助所有过去像我一样/)
  assert.doesNotMatch(scheduledPostExamLetterBroadcast.announcementBody ?? '', /重点题型与原卷|\*\*「学解」\*\*/)

  assert.match(chatAiKnowledgeBase, /速通 80 分计划/)
  assert.match(chatAiKnowledgeBase, /CQU 核心公共课与专业课/)
  assert.match(chatAiKnowledgeBase, /划重点、题型与原卷/)
  assert.match(chatAiKnowledgeBase, /用 AI native for Learning，帮助所有过去像我一样/)
  assert.match(chatAiKnowledgeBase, /「学解」/)
  assert.match(chatAiKnowledgeBase, /速通不挂科，速通拿高分/)
  assert.match(chatAiKnowledgeBase, /15730810078/)
  assert.match(chatAiPersona, /过去 20 小时/)

  const migrationSql = await readFile(new URL('../../db/migrations/045_add_ai_native_for_learning.sql', import.meta.url), 'utf8')
  assert.match(migrationSql, /2026-12-27-post-exam-letter/)
  assert.match(migrationSql, /\*\*推荐分享\*\*/)
  assert.match(migrationSql, /CQU 核心公共课与专业课/)
  assert.match(migrationSql, /\*\*历年卷子真题\*\*/)
  assert.match(migrationSql, /划重点、题型与原卷/)
  assert.match(migrationSql, /用 AI native for Learning，帮助所有过去像我一样/)
  assert.match(migrationSql, /\*\*速通不挂科\*\*，\*\*速通拿高分\*\*/)
  assert.match(migrationSql, /2023 级计算机学院 Hua Xiaowei\\n微信：15730810078/)
  assert.doesNotMatch(migrationSql, /学姐|重点题型与原卷|Hua Xiao Wei|\*\*「学解」\*\*/)

  assert.match(typographyTheme.fontFamily.sans, /^"Times New Roman"/)
  assert.match(typographyTheme.fontFamily.serif, /^"Times New Roman"/)
  const unoCss = await readFile(new URL('../../src/app/uno.css', import.meta.url), 'utf8')
  assert.match(unoCss, /\.editorial-title\s*\{\s*font-family:\s*"Times New Roman"/)
  assert.match(unoCss, /\.editorial-prose\s*\{\s*font-family:\s*"Times New Roman"/)
  assert.match(unoCss, /\.editorial-signature\s*\{\s*font-family:\s*"Times New Roman"/)
  assert.match(unoCss, /\.keyword-strong\s*\{[\s\S]*font-weight:\s*700/)
  assert.match(unoCss, /@media\s*\(pointer:\s*coarse\)[\s\S]*\.keyword-strong[\s\S]*font-weight:\s*800/)
})
