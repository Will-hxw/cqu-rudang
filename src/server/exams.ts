import 'server-only'
import type { ExamHistory } from '@/features/study/exam'
import { DEFAULT_EXAM_QUESTIONS, isExamQuestionCount, MAX_EXAM_QUESTIONS, MIN_EXAM_QUESTIONS } from '@/features/study/exam-size'
import { query } from './db'
import { type ExamCandidate, selectExamCandidates } from './exam-selection'
import { HttpError, uuid } from './http'
import { optionIds } from './learning'

const summaryFields = `
  s.id, s.status, s.started_at AS "startedAt", s.submitted_at AS "submittedAt",
  s.revision, s.position, s.score, s.question_count AS total
`

export async function examHistory(user: string, before: string | null = null): Promise<ExamHistory> {
  const pageSize = 30
  const rows = await query<ExamHistory['exams'][number]>(`
    SELECT ${summaryFields} FROM exam_sessions s WHERE s.user_id = $1
      AND ($2::uuid IS NULL OR (s.status = 'submitted' AND (s.started_at, s.id) < (
        SELECT a.started_at, a.id FROM exam_sessions a
        WHERE a.user_id = $1 AND a.id = $2 AND a.status = 'submitted'
      )))
    ORDER BY (status = 'draft') DESC, started_at DESC, id DESC LIMIT $3
  `, [user, before, pageSize + 1])
  const exams = rows.slice(0, pageSize)
  return { exams, nextCursor: rows.length > pageSize ? exams[pageSize - 1].id : null }
}

export async function examDetails(user: string, id: string) {
  const [{ exam }] = await query<{ exam: unknown }>(`
    SELECT exam_snapshot($1, $2) AS exam
  `, [user, id])
  if (!exam) throw new HttpError(404, '未找到试卷。')
  return { exam }
}

export async function createExam(user: string, questionCount: unknown = DEFAULT_EXAM_QUESTIONS) {
  if (!isExamQuestionCount(questionCount)) {
    throw new HttpError(400, `考试题数须为 ${MIN_EXAM_QUESTIONS} 至 ${MAX_EXAM_QUESTIONS} 的整数。`)
  }
  const [{ exam, candidates }] = await query<{ exam: unknown; candidates: ExamCandidate[] | null }>(`
    WITH draft AS (
      SELECT id FROM exam_sessions WHERE user_id = $1 AND status = 'draft'
    )
    SELECT (SELECT exam_snapshot($1, id) FROM draft) AS exam,
      CASE WHEN NOT EXISTS (SELECT FROM draft) THEN (
        SELECT COALESCE(jsonb_agg(candidate), '[]'::jsonb)
        FROM (
          SELECT q.id, q.topic_id AS topic, q.emotion_only AS "emotionOnly",
            ARRAY[q.knowledge_point_id] || ARRAY(
              SELECT k.knowledge_point_id FROM question_knowledge_points k WHERE k.question_id = q.id
            ) AS facts
          FROM questions q JOIN topics t ON t.id = q.topic_id AND t.active
          WHERE q.status = 'published'
            AND (q.type = 'single' OR
              (SELECT count(*) FROM question_options o WHERE o.question_id = q.id)
                > (SELECT count(*) FROM question_answers a WHERE a.question_id = q.id))
        ) candidate
      ) END AS candidates
  `, [user])
  if (exam) return { exam, reusedDraft: true }
  const selected = selectExamCandidates(candidates ?? [], questionCount)
  if (selected.length !== questionCount) throw new HttpError(409, `满足组卷要求的已审核题目尚不足 ${questionCount} 道，请减少题数后重试。`)
  const [{ exam: started }] = await query<{ exam: unknown }>('SELECT start_exam_snapshot($1, $2) AS exam', [user, selected])
  if (!started) throw new HttpError(409, '题库刚刚更新，请重新开始考试。')
  return { exam: started }
}

export async function replayExam(user: string, source: string) {
  const [row] = await query<{ id: string | null; outcome: string }>(
    'SELECT exam_id AS id, outcome FROM replay_exam($1, $2)', [user, source],
  )
  if (row.outcome === 'draft') throw new HttpError(409, '你有一份未交卷的试卷，请先继续完成。')
  if (row.outcome === 'retired') throw new HttpError(409, '原卷题目已全部下架，请从考试入口重新组卷。')
  if (!row.id) throw new HttpError(404, '未找到可重考的试卷。')
  return examDetails(user, row.id)
}

export async function saveExam(user: string, id: string, body: Record<string, unknown>, submit: boolean, acknowledgeOnly = false) {
  const { position, revision, answers, marked } = body
  if (typeof position !== 'number' || !Number.isInteger(position) || position < 0 || position >= MAX_EXAM_QUESTIONS
    || typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0 || revision >= 2147483647
    || !answers || typeof answers !== 'object' || Array.isArray(answers)
    || !Array.isArray(marked) || marked.length > MAX_EXAM_QUESTIONS || Object.keys(answers).length > MAX_EXAM_QUESTIONS) {
    throw new HttpError(400, '试卷草稿格式有误。')
  }
  const normalized: Record<string, string[]> = {}
  for (const [key, value] of Object.entries(answers)) {
    const questionId = uuid(key)
    if (Object.hasOwn(normalized, questionId)) throw new HttpError(400, '试卷草稿格式有误。')
    normalized[questionId] = optionIds(value)
  }
  const marks = [...new Set(marked.map(uuid))]
  const [row] = await query<{ status: string }>(
    'SELECT update_exam($1, $2, $3, $4, $5, $6, $7) AS status',
    [user, id, revision, position, marks, JSON.stringify(normalized), submit],
  )
  switch (row.status) {
    case 'ok': return acknowledgeOnly && !submit ? { revision: revision + 1 } : examDetails(user, id)
    case 'missing': throw new HttpError(404, '未找到试卷。')
    case 'invalid_position': throw new HttpError(400, '题号超出这份试卷的范围。')
    case 'invalid': throw new HttpError(400, '作答含有不属于这份试卷的题目或选项。')
    default: throw new HttpError(409, '试卷已在其他设备更新，请刷新后继续。')
  }
}
