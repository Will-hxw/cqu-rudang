-- Keep unanswered exam items in the wrong book without counting them as practiced attempts.
CREATE OR REPLACE FUNCTION update_exam(
  owner text, exam uuid, expected_revision integer, new_position integer,
  new_marked uuid[], new_answers jsonb, submit boolean
) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  session exam_sessions%ROWTYPE;
  item exam_items%ROWTYPE;
  picked uuid[];
  correct boolean;
  final_score integer := 0;
BEGIN
  PERFORM 1 FROM profiles WHERE user_id = owner FOR UPDATE;
  SELECT * INTO session FROM exam_sessions WHERE id = exam AND user_id = owner FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  IF session.status = 'submitted' THEN
    IF submit THEN RETURN 'ok'; END IF;
    RETURN 'submitted';
  END IF;
  IF session.revision <> expected_revision THEN RETURN 'stale'; END IF;
  IF new_position IS NULL OR new_position < 0 OR new_position >= session.question_count THEN
    RETURN 'invalid_position';
  END IF;
  IF EXISTS (
    SELECT 1 FROM (
      SELECT key::uuid AS id FROM jsonb_each(new_answers)
      UNION
      SELECT unnest(new_marked)
    ) AS changes
    WHERE NOT EXISTS (SELECT 1 FROM exam_items i WHERE i.exam_id = exam AND i.question_id = changes.id)
  ) THEN RETURN 'invalid'; END IF;

  FOR item IN SELECT * FROM exam_items i WHERE i.exam_id = exam ORDER BY i.position
  LOOP
    SELECT ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(COALESCE(new_answers->item.question_id::text, '[]')) ORDER BY value::uuid)
      INTO picked;
    IF (item.question->>'type' = 'single' AND cardinality(picked) > 1)
       OR (SELECT count(*) FROM jsonb_array_elements(item.question->'options') o
           WHERE (o->>'id')::uuid = ANY(picked)) <> cardinality(picked) THEN
      RETURN 'invalid';
    END IF;
  END LOOP;

  IF submit THEN
    FOR item IN SELECT * FROM exam_items i WHERE i.exam_id = exam ORDER BY i.position
    LOOP
      SELECT ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(COALESCE(new_answers->item.question_id::text, '[]')) ORDER BY value::uuid)
        INTO picked;
      correct := picked = item.answer_ids;
      IF correct THEN final_score := final_score + 1; END IF;
      -- Grade the original snapshot while keeping retired questions out of new activity.
      PERFORM 1 FROM questions q JOIN topics t ON t.id = q.topic_id
      WHERE q.id = item.question_id AND q.status = 'published' AND t.active FOR SHARE OF q;
      IF NOT FOUND THEN CONTINUE; END IF;
      INSERT INTO attempts (user_id, event_id, question_id, selection, correct, mode)
        VALUES (owner, gen_random_uuid(), item.question_id, picked, correct, 'exam');
      IF cardinality(picked) = 0 THEN
        INSERT INTO question_progress (user_id, question_id, attempt_count, correct_streak, is_wrong)
          VALUES (owner, item.question_id, 0, 0, true)
        ON CONFLICT (user_id, question_id) DO UPDATE SET
          correct_streak = 0,
          is_wrong = true,
          updated_at = CASE
            WHEN question_progress.attempt_count > 0 THEN question_progress.updated_at
            ELSE now()
          END;
      ELSE
        PERFORM count_answer(owner, item.question_id, correct, 'exam');
      END IF;
    END LOOP;
  END IF;
  UPDATE exam_sessions SET
    answers = new_answers, marked = new_marked, position = new_position, revision = revision + 1,
    status = CASE WHEN submit THEN 'submitted' ELSE 'draft' END,
    score = CASE WHEN submit THEN final_score ELSE NULL END,
    submitted_at = CASE WHEN submit THEN now() ELSE NULL END
  WHERE id = exam;
  RETURN 'ok';
END;
$$;

-- Reconcile existing progress rows so prior unanswered exam items no longer inflate attempt_count
-- or mark never-answered questions as practiced, while preserving wrong-book status.
WITH empty_exam_counts AS (
  SELECT user_id, question_id, count(*)::integer AS empty_count
  FROM attempts
  WHERE mode = 'exam' AND cardinality(selection) = 0
  GROUP BY user_id, question_id
),
real_last_active AS (
  SELECT user_id, question_id, max(created_at) AS last_real_at
  FROM attempts
  WHERE cardinality(selection) > 0
  GROUP BY user_id, question_id
)
UPDATE question_progress p
SET
  attempt_count = GREATEST(0, p.attempt_count - e.empty_count),
  updated_at = CASE
    WHEN GREATEST(0, p.attempt_count - e.empty_count) > 0 AND r.last_real_at IS NOT NULL
      THEN LEAST(p.updated_at, r.last_real_at)
    ELSE p.updated_at
  END
FROM empty_exam_counts e
LEFT JOIN real_last_active r ON r.user_id = e.user_id AND r.question_id = e.question_id
WHERE p.user_id = e.user_id AND p.question_id = e.question_id;
