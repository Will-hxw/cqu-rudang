-- Any non-empty wrong answer (first practice, redo, post-dismissal, or exam) adds or re-adds
-- the question to the wrong book; correct answers never auto-remove existing wrong entries.
-- Unanswered exam items (cardinality(selection) = 0) still grade as 0 on the exam and record
-- the exam attempt, but do not add, re-add, or remove question_progress / wrong-book rows.
-- Existing historical question_progress rows are intentionally left untouched.
CREATE OR REPLACE FUNCTION count_answer(owner text, item uuid, is_correct boolean, answer_mode text) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO question_progress (user_id, question_id, attempt_count, correct_count, correct_streak, is_wrong)
    VALUES (owner, item, 1, CASE WHEN is_correct THEN 1 ELSE 0 END, 0, NOT is_correct)
  ON CONFLICT (user_id, question_id) DO UPDATE SET
    attempt_count = question_progress.attempt_count + 1,
    correct_count = question_progress.correct_count + CASE WHEN is_correct THEN 1 ELSE 0 END,
    correct_streak = 0,
    is_wrong = question_progress.is_wrong OR EXCLUDED.is_wrong,
    updated_at = now();
$$;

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
      IF cardinality(picked) > 0 THEN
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
