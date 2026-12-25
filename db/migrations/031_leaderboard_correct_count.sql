-- Track per-question correct counts on question_progress for correct-count and accuracy leaderboards.
ALTER TABLE question_progress
  ADD COLUMN correct_count integer NOT NULL DEFAULT 0 CHECK (correct_count >= 0 AND correct_count <= attempt_count);

CREATE OR REPLACE FUNCTION count_answer(owner text, item uuid, is_correct boolean, answer_mode text) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO question_progress (user_id, question_id, attempt_count, correct_count, correct_streak, is_wrong)
    VALUES (owner, item, 1, CASE WHEN is_correct THEN 1 ELSE 0 END, 0, NOT is_correct AND (
      answer_mode = 'exam' OR NOT EXISTS (
        SELECT 1 FROM attempts a WHERE a.user_id = owner AND a.question_id = item AND a.mode = 'practice'
        OFFSET 1
      )
    ))
  ON CONFLICT (user_id, question_id) DO UPDATE SET
    attempt_count = question_progress.attempt_count + 1,
    correct_count = question_progress.correct_count + CASE WHEN is_correct THEN 1 ELSE 0 END,
    correct_streak = 0,
    is_wrong = question_progress.is_wrong OR EXCLUDED.is_wrong,
    updated_at = now();
$$;

-- Backfill historical correct_count from non-empty answered attempts.
UPDATE question_progress p
SET correct_count = LEAST(p.attempt_count, c.correct_cnt)
FROM (
  SELECT user_id, question_id, count(*)::integer AS correct_cnt
  FROM attempts
  WHERE cardinality(selection) > 0 AND correct
  GROUP BY user_id, question_id
) c
WHERE p.user_id = c.user_id AND p.question_id = c.question_id;
