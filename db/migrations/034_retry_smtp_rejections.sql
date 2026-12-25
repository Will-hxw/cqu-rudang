-- Allow QQ SMTP 5xx rejections to be retried with backoff until delivery succeeds
-- instead of being marked permanently failed, and prioritize fresh accounts ahead
-- of retrying accounts while yielding to recent OTP rejections.

ALTER TABLE auth_otp_deliveries
  DROP CONSTRAINT auth_otp_deliveries_attempts_check,
  ADD CONSTRAINT auth_otp_deliveries_attempts_check CHECK (attempts BETWEEN 1 AND 10);

ALTER TABLE signup_followup_deliveries
  DROP CONSTRAINT signup_followup_deliveries_attempts_check,
  ADD CONSTRAINT signup_followup_deliveries_attempts_check CHECK (attempts >= 0);

-- Re-queue any previously rejected follow-up deliveries so they retry automatically.
UPDATE signup_followup_deliveries
SET state = 'retryable',
    retry_at = statement_timestamp(),
    updated_at = statement_timestamp()
WHERE state = 'failed'
  AND failure = 'smtp_rejection';

CREATE OR REPLACE FUNCTION claim_signup_followup(p_enqueue boolean DEFAULT true)
RETURNS TABLE (user_id text, email text, attempts smallint)
LANGUAGE plpgsql AS $$
BEGIN
  IF p_enqueue THEN
    PERFORM enqueue_signup_followups();
  END IF;

  RETURN QUERY
  WITH candidate AS (
    SELECT u.id::text AS user_id, u.email::text AS email
    FROM signup_followup_deliveries d
    JOIN neon_auth."user" u ON u.id::text = d.user_id
    WHERE u."emailVerified"
      AND (d.state = 'waiting' OR (
        d.state = 'retryable' AND d.attempts < 32767 AND d.retry_at <= statement_timestamp()
      ))
      AND EXISTS (
        SELECT 1 FROM attempts a
        WHERE a.user_id = d.user_id AND cardinality(a.selection) > 0
        LIMIT 1 OFFSET 19
      )
      AND NOT EXISTS (
        SELECT 1 FROM signup_followup_deliveries paused
        WHERE paused.failure = 'smtp_auth'
          AND paused.updated_at > statement_timestamp() - interval '1 hour'
      )
      AND NOT EXISTS (
        SELECT 1 FROM auth_otp_deliveries otp
        WHERE otp.failure IN ('smtp_rejection', 'smtp_temporary_rejection', 'smtp_auth')
          AND otp.updated_at > statement_timestamp() - interval '5 minutes'
      )
    ORDER BY d.attempts ASC, COALESCE(d.retry_at, d.verified_at), d.user_id
    LIMIT 1
    FOR UPDATE OF d SKIP LOCKED
  ), claimed AS (
    UPDATE signup_followup_deliveries d
      SET state = 'sending', attempts = d.attempts + 1, failure = NULL,
        retry_at = NULL, updated_at = statement_timestamp()
      FROM candidate c WHERE d.user_id = c.user_id
        AND (d.state = 'waiting' OR (
          d.state = 'retryable' AND d.attempts < 32767 AND d.retry_at <= statement_timestamp()
        ))
      RETURNING d.user_id, d.attempts
  )
  SELECT c.user_id, c.email, d.attempts FROM claimed d JOIN candidate c ON c.user_id = d.user_id;
END;
$$;
