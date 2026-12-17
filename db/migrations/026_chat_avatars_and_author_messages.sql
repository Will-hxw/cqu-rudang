ALTER TABLE chat_messages
  DROP CONSTRAINT chat_messages_avatar_check,
  ADD CONSTRAINT chat_messages_avatar_check CHECK (avatar BETWEEN 0 AND 83);

ALTER TABLE chat_avatars
  DROP CONSTRAINT chat_avatars_image_check,
  ADD CONSTRAINT chat_avatars_image_check CHECK (octet_length(image) BETWEEN 12 AND 65536);

DO $$
BEGIN
  IF to_regclass('neon_auth."user"') IS NOT NULL THEN
    UPDATE chat_messages
    SET nickname = 'Xiaowei Hua（作者）'
    WHERE ai_reply_to IS NULL
      AND user_id IN (
        SELECT id::text FROM neon_auth."user"
        WHERE "emailVerified" AND email = 'xiaoweihuacqu@gmail.com'
      );

    UPDATE chat_messages
    SET nickname = 'AI（可@）'
    WHERE ai_reply_to IS NOT NULL
      AND user_id IN (
        SELECT id::text FROM neon_auth."user"
        WHERE "emailVerified" AND email = 'xiaoweihuacqu@gmail.com'
      );
  END IF;
END
$$;
