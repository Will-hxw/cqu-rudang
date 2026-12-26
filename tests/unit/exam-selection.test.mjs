import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readCatalog, validateCatalog } from '../../scripts/content/catalog.mjs'
import { EXAM_FOCUS_TOPIC_IDS, examGroupQuotas, selectExamCandidates } from '../../src/server/exam-selection.ts'

test('topics.json places the 8 focus topics first while preserving relative order inside both groups', async () => {
  const catalog = await readCatalog()
  assert.deepEqual(catalog.topics.map((topic) => topic.id), [
    't01', 't06', 't07', 't08', 't02', 't03', 't04', 't10',
    't13', 't14', 't05', 't11', 't09', 't12', 't15',
  ])
  assert.deepEqual(catalog.topics.slice(0, 8).map((topic) => topic.id), [...EXAM_FOCUS_TOPIC_IDS])
})

test('examGroupQuotas allocates 90% focus and 10% remaining with floor rounding', () => {
  assert.deepEqual(examGroupQuotas(1), { focusTarget: 1, otherTarget: 0 })
  assert.deepEqual(examGroupQuotas(5), { focusTarget: 5, otherTarget: 0 })
  assert.deepEqual(examGroupQuotas(9), { focusTarget: 9, otherTarget: 0 })
  assert.deepEqual(examGroupQuotas(10), { focusTarget: 9, otherTarget: 1 })
  assert.deepEqual(examGroupQuotas(15), { focusTarget: 14, otherTarget: 1 })
  assert.deepEqual(examGroupQuotas(20), { focusTarget: 18, otherTarget: 2 })
  assert.deepEqual(examGroupQuotas(25), { focusTarget: 23, otherTarget: 2 })
  assert.deepEqual(examGroupQuotas(50), { focusTarget: 45, otherTarget: 5 })
  assert.deepEqual(examGroupQuotas(80), { focusTarget: 72, otherTarget: 8 })
  assert.deepEqual(examGroupQuotas(100), { focusTarget: 90, otherTarget: 10 })
})

test('selectExamCandidates draws 90/10 on the real question bank without duplicate knowledge points', async () => {
  const catalog = await readCatalog()
  validateCatalog(catalog)
  const focusSet = new Set(EXAM_FOCUS_TOPIC_IDS)
  const candidates = catalog.questions
    .filter((question) => question.state === 'ready')
    .map((question) => ({
      id: question.id,
      topic: question.topicId,
      facts: [question.knowledgePointId, ...question.relatedKnowledgePointIds],
      emotionOnly: question.emotionOnly,
    }))
  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]))

  for (const count of [1, 5, 10, 15, 20, 33, 50, 80, 100]) {
    const picked = selectExamCandidates(candidates, count)
    assert.equal(picked.length, count)
    const { focusTarget, otherTarget } = examGroupQuotas(count)
    let focusCount = 0
    let otherCount = 0
    const seenFacts = new Set()
    for (const id of picked) {
      const candidate = byId.get(id)
      assert.ok(candidate)
      if (focusSet.has(candidate.topic)) focusCount++
      else otherCount++
      for (const fact of candidate.facts) {
        assert.equal(seenFacts.has(fact), false, `duplicate fact ${fact} for count=${count}`)
        seenFacts.add(fact)
      }
    }
    assert.equal(focusCount, focusTarget, `focus count mismatch for count=${count}`)
    assert.equal(otherCount, otherTarget, `other count mismatch for count=${count}`)
  }
})

test('selectExamCandidates backfills gracefully when one pool is sparse and honors shared facts and emotion limits', () => {
  const sparseFocus = Array.from({ length: 10 }, (_, index) => ({
    id: `f-${index}`,
    topic: 't01',
    facts: [`fact-f-${index}`],
    emotionOnly: index < 5,
  }))
  const plentifulOther = Array.from({ length: 20 }, (_, index) => ({
    id: `o-${index}`,
    topic: 't14',
    facts: [index === 0 ? 'fact-f-0' : `fact-o-${index}`],
    emotionOnly: false,
  }))
  const candidates = [...sparseFocus, ...plentifulOther]
  const picked = selectExamCandidates(candidates, 20, (max) => max - 1)
  assert.equal(picked.length, 20)
  const byId = new Map(candidates.map((item) => [item.id, item]))
  const emotionCount = picked.filter((id) => byId.get(id).emotionOnly).length
  assert.ok(emotionCount <= 2)
  const seenFacts = new Set()
  for (const id of picked) {
    for (const fact of byId.get(id).facts) {
      assert.equal(seenFacts.has(fact), false)
      seenFacts.add(fact)
    }
  }
})
