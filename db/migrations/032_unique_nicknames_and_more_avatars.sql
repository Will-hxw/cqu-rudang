-- Expand default avatar pool to 156 (13 character groups x 12) and enforce globally unique chat nicknames.
ALTER TABLE chat_messages
  DROP CONSTRAINT chat_messages_avatar_check,
  ADD CONSTRAINT chat_messages_avatar_check CHECK (avatar BETWEEN 0 AND 155);

ALTER TABLE chat_profiles
  ADD COLUMN IF NOT EXISTS default_avatar smallint CHECK (default_avatar IS NULL OR default_avatar BETWEEN 0 AND 155);

CREATE OR REPLACE FUNCTION normalize_chat_nickname(raw text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT lower(regexp_replace(normalize(raw, NFKC), E'[[:space:]\u00AD\u200B-\u200F\u2060\uFEFF]+', '', 'g'));
$$;

-- Defensive deduplication before adding the unique index in case any pre-existing rows collide under normalization.
WITH ranked AS (
  SELECT
    user_id,
    nickname,
    row_number() OVER (
      PARTITION BY normalize_chat_nickname(nickname)
      ORDER BY nickname_revision ASC, user_id ASC
    ) AS rn
  FROM chat_profiles
)
UPDATE chat_profiles p
SET nickname = left(r.nickname, 40) || '#' || left(md5(r.user_id), 4)
FROM ranked r
WHERE p.user_id = r.user_id AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS chat_profiles_nickname_unique
  ON chat_profiles (normalize_chat_nickname(nickname));
