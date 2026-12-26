ALTER TABLE chat_messages
  ADD COLUMN IF NOT EXISTS mention_all boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS chat_messages_mention_all
  ON chat_messages (id DESC) WHERE mention_all;

CREATE TABLE IF NOT EXISTS chat_message_mentions (
  message_id bigint NOT NULL REFERENCES chat_messages (id) ON DELETE CASCADE,
  mentioned_user_id text NOT NULL REFERENCES profiles (user_id) ON DELETE CASCADE,
  PRIMARY KEY (message_id, mentioned_user_id)
);

CREATE INDEX IF NOT EXISTS chat_message_mentions_by_user
  ON chat_message_mentions (mentioned_user_id, message_id DESC);

CREATE TABLE IF NOT EXISTS chat_announcements (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 80),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 2000),
  published_by_ai boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS chat_announcement_reads (
  user_id text PRIMARY KEY REFERENCES profiles (user_id) ON DELETE CASCADE,
  last_read_announcement_id bigint NOT NULL DEFAULT 0 CHECK (last_read_announcement_id >= 0)
);

INSERT INTO chat_announcements (title, body, published_by_ai)
SELECT
  '第 54 期结业考试备考与站点更新公告',
  E'一、考试时间、考场必备与规则\n本次为第 54 期结业考试，时间为 2026 年 12 月 27 日（周日）下午 15:00–16:30（90 分钟，多数同学 40 多分钟即可答完），闭卷涂机读卡，只考单选题和多选题（多选漏选/错选均不给分），约 100 多道题；按卷面总分达到 60% 即通过，无通过率名额限制。\n\n考场必备：个人有效证件（身份证、学生证或工作证）、2B 铅笔、黑色签字笔（建议备橡皮）。机读卡学号处填涂考号：超过 12 位写全学号、只涂前 12 位；不足 12 位用 0 补齐；字母用数字 9 代替；无学号/工号涂身份证前 12 位。\n\n题目由学校党委老师出题，按经验约 30%–40% 为往年考过，其余为老师今年新出。本站题库偏难、细节扣得细，平时刷到 50% 左右正确率（或二刷达到 50%）基本就能稳过，初期不到 50% 很正常，放宽心。\n\n二、最后冲刺策略（推荐集中 1 天过完）\n重点专题共 8 个：中国共产党章程、中国共产党纪律处分条例、中国共产党历史、习近平新时代中国特色社会主义思想、党的二十大精神、党的二十届五中全会精神、树立和践行正确政绩观学习教育、发展党员程序与重庆大学工作要求。\n\n冲刺优先级：第一梯队死磕「党章、党纪、党史」；第二梯队攻「习思想、二十大、二十届五中全会」；「政绩观」和「发展党员程序」也会考，其中发展党员流程很好记，刷几遍错题很快拿稳。\n\n刷题避坑：不推荐直接死记选项字母！建议在「刷题」页开启「只刷未做」快速过题；只刷错题请直接在「刷题」页把模式从「专题」切为「错题」模式（错题做对不会自动减少，确认掌握后点击「移出错题集」即可）；想直接过题背答案可直接进「总题库」。\n\n三、站点更新与预告\n已更新：聊天区 @ 提醒与定位跳转、左上角群公告栏；总题库/错题集/收藏夹默认直接显示答案，且答案与解析完全独立开关；全站题目新增个人「正确/已做」次数显示（如 1/1、0/10，一眼分辨错题有没有二刷）；解析精简为直击要害的一段话。\n\n预告：稍后会补充重庆大学校史、校训相关内容。有任何建议或问题欢迎在群里反馈，本鱼会转告站长！',
  true
WHERE NOT EXISTS (SELECT 1 FROM chat_announcements);
