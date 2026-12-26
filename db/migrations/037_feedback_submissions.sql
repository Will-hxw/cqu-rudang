CREATE TABLE IF NOT EXISTS feedback_submissions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL REFERENCES profiles (user_id) ON DELETE CASCADE,
  user_email text NOT NULL,
  nickname text NOT NULL DEFAULT '',
  rating text NOT NULL CHECK (rating IN ('夯', '顶级', '人上人', 'NPC', '拉完了')),
  message text NOT NULL DEFAULT '' CHECK (length(message) <= 1000),
  mail_status text NOT NULL DEFAULT 'pending' CHECK (mail_status IN ('pending', 'sent', 'failed')),
  mail_error text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS feedback_submissions_recent
  ON feedback_submissions (id DESC);

CREATE TABLE IF NOT EXISTS feedback_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id bigint NOT NULL REFERENCES feedback_submissions (id) ON DELETE CASCADE,
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 2),
  filename text NOT NULL,
  content_type text NOT NULL,
  image bytea NOT NULL,
  UNIQUE (submission_id, position)
);
