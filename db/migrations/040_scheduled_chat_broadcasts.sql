CREATE TABLE IF NOT EXISTS scheduled_chat_broadcasts (
  key text PRIMARY KEY CHECK (length(btrim(key)) BETWEEN 1 AND 64),
  scheduled_at timestamptz NOT NULL,
  expires_at timestamptz,
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 500),
  mention_all boolean NOT NULL DEFAULT false,
  announcement_title text CHECK (announcement_title IS NULL OR length(btrim(announcement_title)) BETWEEN 1 AND 80),
  announcement_body text CHECK (announcement_body IS NULL OR length(btrim(announcement_body)) BETWEEN 1 AND 2000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'cancelled')),
  chat_message_id bigint REFERENCES chat_messages (id) ON DELETE SET NULL,
  announcement_id bigint REFERENCES chat_announcements (id) ON DELETE SET NULL,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS scheduled_chat_broadcasts_due
  ON scheduled_chat_broadcasts (scheduled_at ASC)
  WHERE status = 'pending';

INSERT INTO scheduled_chat_broadcasts (
  key, scheduled_at, expires_at, body, mention_all, announcement_title, announcement_body
)
VALUES
  (
    '2026-12-27-noon-checkin',
    TIMESTAMPTZ '2026-12-27 12:00:00+08',
    TIMESTAMPTZ '2026-12-28 23:59:59+08',
    E'午安呀各位冲刺中的同学 ✨ 刷了一上午题，记得先好好吃顿午饭、稍微歇口气，下午进考场才更有状态哦～\n\n本小姐顺嘴跟大家唠一句：如果觉得本站真的帮到了你，欢迎顺手分享给身边一起备考的同学，大家一起稳稳过关 💛\n\n要是愿意支持网站继续走下去，也欢迎点进页面底部的「友情赞助」投喂一点小能量——每一份赞助都将全部用于后续同学使用过程中的服务器和运维费用 🌿\n\n我就在群里守着大家，祝午后状态拉满、稳稳拿下！🎀',
    false,
    NULL,
    NULL
  ),
  (
    '2026-12-27-post-exam-letter',
    TIMESTAMPTZ '2026-12-27 15:00:00+08',
    TIMESTAMPTZ '2026-12-28 23:59:59+08',
    E'@全体成员 致各位同学 ✉️\n\n第 54 期结业考试辛苦啦，衷心祝愿每一位认真准备的同学都顺利通过！🎉\n\n如果本站帮到了你，欢迎分享给身边更多同学；也诚挚感谢大家的友情赞助，每一份赞助都将全部用于后续同学使用过程中的服务器和运维费用 💛\n\n接下来，网站将启动「速通 80 分计划」🚀——同步推进核心公共课与专业课，聚焦那些难找历年卷子的课程。我们会通过同学互援、考后回忆及多途径汇集重点题型与原卷；为避免侵权，也计划向「学解」购买授权，期待大家多多支持 ✨\n\n愿诸事顺遂，常来相见 🌿\n\n—— 2023 计算机学院，Hua Xiao Wei',
    true,
    '致第 54 期同学的一封信 · 速通 80 分计划',
    E'致各位同学 ✉️\n\n第 54 期结业考试辛苦啦，衷心祝愿每一位认真准备的同学都**顺利通过**！🎉\n\n如果本站帮到了你，欢迎分享给身边更多同学；也诚挚感谢大家的**友情赞助**，每一份赞助都将**全部用于后续同学使用过程中的服务器和运维费用** 💛\n\n接下来，网站将启动**「速通 80 分计划」**🚀：\n- 同步推进**核心公共课与专业课**，聚焦那些难找历年卷子的课程\n- 通过**同学互援、考后回忆及多途径**汇集重点题型与原卷\n- 为避免侵权，计划向**「学解」**购买授权，期待大家多多支持 ✨\n\n愿诸事顺遂，常来相见 🌿\n\n—— 2023 计算机学院，Hua Xiao Wei'
  )
ON CONFLICT (key) DO NOTHING;
