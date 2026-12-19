import { randomInt } from 'node:crypto'

export const EXAM_FOCUS_TOPIC_IDS = [
  't01', // 习近平新时代中国特色社会主义思想
  't06', // 中国共产党历史
  't07', // 中国共产党章程
  't08', // 中国共产党纪律处分条例
  't02', // 党的二十大精神
  't03', // 党的二十届五中全会精神
  't04', // 树立和践行正确政绩观学习教育
  't10', // 发展党员程序与重庆大学工作要求
] as const

const focusTopicSet = new Set<string>(EXAM_FOCUS_TOPIC_IDS)

export type ExamCandidate = { id: string; topic: string; facts: string[]; emotionOnly: boolean }

export function examGroupQuotas(questionCount: number) {
  const otherTarget = Math.floor(questionCount / 10)
  return { focusTarget: questionCount - otherTarget, otherTarget }
}

function shuffle<T>(list: T[], nextInt: (max: number) => number): void {
  for (let index = list.length - 1; index > 0; index--) {
    const other = nextInt(index + 1)
    ;[list[index], list[other]] = [list[other], list[index]]
  }
}

function buildTopicQueues(candidates: ExamCandidate[], nextInt: (max: number) => number) {
  const queueByTopic = new Map<string, ExamCandidate[]>()
  for (const candidate of candidates) {
    const queue = queueByTopic.get(candidate.topic)
    if (queue) queue.push(candidate)
    else queueByTopic.set(candidate.topic, [candidate])
  }
  const queues = [...queueByTopic.values()]
  for (const queue of queues) shuffle(queue, nextInt)
  shuffle(queues, nextInt)
  return queues
}

export function selectExamCandidates(
  candidates: ExamCandidate[],
  questionCount: number,
  nextInt: (max: number) => number = randomInt,
) {
  const focusCandidates: ExamCandidate[] = []
  const otherCandidates: ExamCandidate[] = []
  for (const candidate of candidates) {
    if (focusTopicSet.has(candidate.topic)) focusCandidates.push(candidate)
    else otherCandidates.push(candidate)
  }
  const focusQueues = buildTopicQueues(focusCandidates, nextInt)
  const otherQueues = buildTopicQueues(otherCandidates, nextInt)
  const { focusTarget, otherTarget } = examGroupQuotas(questionCount)
  const selected: string[] = []
  const selectedFacts = new Set<string>()
  const cueLimit = Math.floor(questionCount / 10)
  let cueCount = 0

  function drawFrom(queues: ExamCandidate[][], targetCount: number) {
    while (selected.length < targetCount && queues.some((queue) => queue.length)) {
      for (const queue of queues) {
        while (queue.length) {
          const candidate = queue.pop()!
          if (candidate.facts.some((fact) => selectedFacts.has(fact)) || (candidate.emotionOnly && cueCount >= cueLimit)) continue
          selected.push(candidate.id)
          for (const fact of candidate.facts) selectedFacts.add(fact)
          if (candidate.emotionOnly) cueCount++
          break
        }
        if (selected.length === targetCount) break
      }
    }
  }

  drawFrom(focusQueues, focusTarget)
  const focusPicked = selected.length
  drawFrom(otherQueues, Math.min(questionCount, focusPicked + otherTarget))
  if (selected.length < questionCount) drawFrom(focusQueues, questionCount)
  if (selected.length < questionCount) drawFrom(otherQueues, questionCount)
  shuffle(selected, nextInt)
  return selected
}
