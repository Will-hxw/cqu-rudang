ALTER TABLE signup_followup_deliveries
  ADD COLUMN wave smallint NOT NULL DEFAULT 1 CHECK (wave IN (1, 2));

DROP FUNCTION IF EXISTS enqueue_signup_followups();
DROP FUNCTION IF EXISTS claim_signup_followup(boolean);

-- One-time all-user broadcast at 2026-12-24 12:00 CST (UTC+8):
-- 1. All verified accounts registered before the cutoff (whether already sent or still < 20 answers)
--    are promoted once to wave = 2 and delivered regardless of answer count.
-- 2. Once delivered in wave = 2, those accounts stay terminal ('sent') and are not emailed again at 20 answers.
-- 3. Accounts registered at or after the cutoff remain in wave = 1 and follow the 20-answer threshold.
CREATE FUNCTION enqueue_signup_followups(p_now timestamptz DEFAULT statement_timestamp())
RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_cutoff constant timestamptz := TIMESTAMPTZ '2026-12-24 12:00:00+08';
BEGIN
  PERFORM record_signup_followup_verifications(NULL::text);

  IF p_now >= v_cutoff THEN
    UPDATE signup_followup_deliveries d
      SET wave = 2,
          state = 'waiting',
          attempts = 0,
          failure = NULL,
          retry_at = NULL,
          updated_at = p_now
      FROM neon_auth."user" u
      WHERE u.id::text = d.user_id
        AND u."emailVerified"
        AND d.wave = 1
        AND d.state <> 'sending'
        AND u."createdAt" < v_cutoff
        AND (
          d.verified_at < v_cutoff
          OR p_now < v_cutoff + interval '1 hour'
        );
  END IF;
END;
$$;

CREATE FUNCTION claim_signup_followup(
  p_enqueue boolean DEFAULT true,
  p_now timestamptz DEFAULT statement_timestamp()
)
RETURNS TABLE (user_id text, email text, attempts smallint, wave smallint)
LANGUAGE plpgsql AS $$
BEGIN
  IF p_enqueue THEN
    PERFORM enqueue_signup_followups(p_now);
  END IF;

  RETURN QUERY
  WITH candidate AS (
    SELECT u.id::text AS user_id, u.email::text AS email
    FROM signup_followup_deliveries d
    JOIN neon_auth."user" u ON u.id::text = d.user_id
    WHERE u."emailVerified"
      AND (d.state = 'waiting' OR (
        d.state = 'retryable' AND d.attempts < 6 AND d.retry_at <= p_now
      ))
      AND (
        d.wave = 2
        OR EXISTS (
          SELECT 1 FROM attempts a
          WHERE a.user_id = d.user_id AND cardinality(a.selection) > 0
          LIMIT 1 OFFSET 19
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM signup_followup_deliveries paused
        WHERE paused.failure = 'smtp_auth'
          AND paused.updated_at > p_now - interval '1 hour'
      )
    ORDER BY (d.wave = 2) DESC, d.verified_at, d.user_id
    LIMIT 1
    FOR UPDATE OF d SKIP LOCKED
  ), claimed AS (
    UPDATE signup_followup_deliveries d
      SET state = 'sending', attempts = d.attempts + 1, failure = NULL,
        retry_at = NULL, updated_at = p_now
      FROM candidate c WHERE d.user_id = c.user_id
        AND (d.state = 'waiting' OR (
          d.state = 'retryable' AND d.attempts < 6 AND d.retry_at <= p_now
        ))
      RETURNING d.user_id, d.attempts, d.wave
  )
  SELECT c.user_id, c.email, d.attempts, d.wave FROM claimed d JOIN candidate c ON c.user_id = d.user_id;
END;
$$;
