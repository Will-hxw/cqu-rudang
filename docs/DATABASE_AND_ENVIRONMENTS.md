# 数据库架构、迁移台账与开发/生产库安全连接手册

## 1. 数据库环境拓扑（Neon 新加坡 `aws-ap-southeast-1`）

本仓库严格隔离开发预览与线上生产数据库（PostgreSQL 16），**严禁将任何连接串或密钥提交至 Git**：

| 环境 | Neon 项目名 | Project ID | 用途与说明 |
| --- | --- | --- | --- |
| **开发 / 预览库** | `cqu-exam-question-bank-dev` | `sweet-dew-41013944` | 本地开发（`.env.local`）、Makers 预览、新迁移与 SQL 冒烟测试先行验证；默认分支名 `production`（Neon 自动命名） |
| **正式生产库** | `cqu-exam-question-bank-prod` | `raspy-mud-91046199` | 线上正式站 `https://cqu.xiaoweihua.cn` 唯一数据源，承载全部真实学生数据 |
| **CI 测试库** | GitHub Actions `postgres:16` 容器 | `127.0.0.1:5432` | 每次 Push / PR 从 `001` 到最新迁移完整演练并跑完 `tests/integration/database.test.mjs` |

> **驱动约定**：运行时应用使用 Pooled 连接串（`DATABASE_URL`）配 `@neondatabase/serverless`；数据库迁移与题库导入使用直连/非池化连接串（`DATABASE_URL_UNPOOLED` 或 `CONTENT_DATABASE_URL`）。

## 2. Public Schema 全景（37 张表 + 1 视图）

### 2.1 题库内容域（由 `scripts/content/sync.mjs` 管理）
- `topics`：15 个专题元数据（`id`, `name`, `scope_note`, `sort_order`, `active`）
- `sources`：权威官方出处目录（共产党员网、党章、法规、通知）
- `knowledge_points` & `question_knowledge_points`：知识点及其与题目关联（用于模考去重抽题）
- `questions`：主表（`id`, `topic_id`, `type`, `stem`, `status` [`draft`/`approved`/`published`/`quarantined`], `content_revision`）
- `question_options`：选项及 `rationale`
- `question_answers`：标准答案选项集合
- `question_explanations`：总解析正文
- `question_evidence`：题目与出处条目定位关联
- `question_reviews`：事实复审与考法复审双轮记录（发布触发器强制校验）
- `duplicate_reviews`：题干查重审阅记录
- `question_bank_positions`：全库与专题稳定顺序号（由 `content/question-order.json` 维护，下架不复用旧号）
- `content_release`：单行表，保存当前生效题库摘要 `digest`（与 `/bank/manifest.json` 校验一致）
- `active_bank_questions`（视图）：仅暴露已发布且所属专题激活的题目及 `bank_position`、`search_text`

### 2.2 用户学习与模考域
- `profiles`：应用层用户主表（`user_id` 对应 `neon_auth."user".id`）
- `study_preferences`：每用户 JSONB 学习偏好（主题、模式、专题、分页与筛选视图）
- `attempts`：所有作答流水（含 `event_id` 幂等键、`selection uuid[]`、`correct`、`mode`；**排行榜统计全部 `cardinality(selection) > 0` 记录，含已下架题**）
- `question_progress`：每用户每道活跃题的聚合进度（`attempt_count`, `correct_count`, `is_wrong`, `correct_streak`, `updated_at`）
- `favorites`：每用户收藏题集合
- `exam_sessions` & `exam_items`：模考场次（`status` [`draft`/`submitted`], `question_count`, `score`, `revision`, `replay_of`）与逐题快照（永久留存，不受后续题库下架影响）

### 2.3 聊天室、公告与作者私信域
- `chat_profiles`：全站唯一昵称（`normalize_chat_nickname(nickname)` 唯一索引）、`nickname_revision` 序列、`default_avatar`（0–155）
- `chat_avatars`：用户上传的自定义 WebP/PNG/JPEG 头像二进制（每用户一行）
- `chat_messages`：公屏聊天记录（`ai_reply_to` 唯一索引用于区分 AI 回复与防重，广播使用 `-id`；`mention_all boolean`）
- `chat_message_mentions`：公屏消息定向 `@` 映射表（`(message_id, mentioned_user_id)`）
- `chat_reads`：用户公屏已读最大消息 ID（`last_read_id`）
- `chat_announcements` & `chat_announcement_reads`：AI 发布的群公告表（标题 1–80 字，正文 1–2000 字支持 `**加粗**`）与每用户已读最大公告 ID
- `author_conversations` & `author_messages`：站长 1v1 私信会话及消息记录（含 `user_read_id` / `author_read_id` / `ai_reply_to`）
- `feedback_submissions` & `feedback_images`：全量意见反馈持久化存档（评分、正文、昵称、邮箱、邮件送达状态 `mail_status`/`mail_error` 及最多 3 张截图二进制），支持站长站内直查，彻底防止邮箱丢信/垃圾箱漏看
- `chat_ai_requests`：AI 触发防重与按分钟限流记录表

### 2.4 认证安全、邮件投递与迁移域
- `auth_rate_limits`：登录/验码/发码限流桶
- `auth_otp_deliveries`：Neon `send.otp` Webhook 中文验证码邮件投递与重试状态
- `signup_followup_deliveries` & `signup_followup_scheduler`：达到 20 次非空作答后的新用户跟进邮件投递与 2 小时定时调度状态
- `schema_migrations`：已执行迁移文件名与内容 `sha256` 校验表
- `pdf_downloads` & `pdf_download_chunks`：服务端真矢量 PDF 临时分片存储表（192 位随机令牌、15 分钟自动过期、支持无 Cookie `GET`/`HEAD`/`Range 206` 断点与多线程下载）

## 3. 核心 PL/pgSQL 存储过程与触发器

- **学习与模考**：`record_practice_batch()`、`set_favorite()`、`start_exam()`、`update_exam()`、`replay_exam()`、`exam_snapshot()`
- **下架联动触发器**：`forget_retired_question()` —— 当 `questions.status` 从 `published` 变更（如下架为 `quarantined`）时，自动清理该题在 `favorites` 与 `question_progress` 中的活跃状态，同时保留 `attempts`（排行榜）与已交卷 `exam_items` 快照。
- **聊天与 AI**：`send_chat_message()`（1 秒防刷 + `client_id` 幂等）、`claim_chat_ai_request()`（群聊/私信 AI 抢锁与按分钟限流）、`open_author_chat()`、`send_author_message()`、`normalize_chat_nickname()`（NFKC + 去空白与零宽字符 + 小写，保留 ASCII `s`）
- **跟进发信**：`enqueue_signup_followups()`、`claim_signup_followup()`（满 20 次有效非空作答、避让 5 分钟内 OTP 拒收、已发账号永不重发）

## 4. 迁移台账（`db/migrations/001` – `046`）

> **铁律**：已落库的历史迁移文件**绝不可修改任何一个字符**（`scripts/database/migrate.mjs` 会校验归一化换行后的 SHA-256，不一致直接报错回滚）。任何变更必须新增递增编号文件。

- `001`–`004`：题库基础 Schema、认证限流、学习进度/收藏、OTP 投递追踪
- `006`–`010`：模考系统、自定义题量、错题集手动移出与原卷重考、学习偏好、模考留空与错题一致性
- `011`–`017`：新用户跟进邮件、公屏聊天、昵称同步序列、模考快照函数、自定义头像、上线空窗补录、重考洗牌
- `018`–`023`：作者私信、公屏 `@AI` 与请求限流、公屏已读、作者联系人目录、题库稳定顺序号、AI 主动插话
- `024`–`030`：验证时钟与 20 题发信门槛、头像/私信扩展、积极主动插话限流、解耦入队、12.24 广播、**模考留空不计已练习与排行榜**
- `031`–`034`：每题 `correct_count` 统计、全站唯一昵称 + 156 默认头像、退役 12.24 广播、SMTP 5xx 退避重试
- `035`：`chat_messages.mention_all`、`chat_message_mentions`、`chat_announcements`、`chat_announcement_reads` 与首条 AI 公告
- `036`：更新首条 AI 公告为带 `**关键词**` 纯黑加粗与完整第 54 期考务规则版本
- `037`：新增 `feedback_submissions` 与 `feedback_images` 意见反馈持久化表与索引
- `038`：统一错题集规则——任何非空作答错误（含普通刷题首次答对后重做答错、手动移出后再次作答错误、模拟考试非空答错）均加入/重新加入错题集；留空（含模考留空）不触发加入或重新加入；答对或留空均不自动移出已有错题（不批量改动历史用户数据）
- `039`：新增 `pdf_downloads` 与 `pdf_download_chunks` 临时矢量 PDF 分片下载表（15 分钟 TTL、无 Cookie `GET`/`HEAD`/`Range` 交付，彻底解决移动端下载器与微信跳转外置浏览器的 405 与断点下载问题）
- `040`–`045`：新增 `scheduled_chat_broadcasts` 定时 AI 群广播/信件公告表及 2026-12-27 午安/考后致信文案迭代与加粗规范同步
- `046`：新增 `shuffle_option_order()` 并更新 `start_exam()` 与 `replay_exam()`，为每场模拟考试及原卷重考独立洗牌选项顺序，同时保留交卷快照与反复查看顺序恒定，错题集与收藏夹继续按题库原序展示

## 5. 开发库与生产库安全连接及迁移实操

### 5.1 本地前提：Neon CLI 认证
本机已安装 `neon` CLI，可通过 `neon projects list` 确认已登录并可见两个项目（`sweet-dew-41013944` 与 `raspy-mud-91046199`）。

### 5.2 标准迁移（TCP 5432 畅通时）
```bash
# 开发库（读取 .env.local 中的 DATABASE_URL_UNPOOLED）
npm run db:migrate
```

### 5.3 Windows / 受限网络稳定迁移方案（走 443 WebSocket，强烈推荐）
在部分 Windows 或代理网络下，直连 `pg.Client`（TCP 5432）会出现 `Connection terminated unexpectedly`。由于 `@neondatabase/serverless` 的 `Client` 走 HTTPS/443 WebSocket 且完整实现 `pg.Client` 接口，可直接传入 `scripts/database/migrate.mjs` 的 `migrate(client)`，**全程不向终端打印连接串**：

```javascript
// 临时放到 scratch 目录执行（切勿提交到仓库）：
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { migrate } from 'file:///d:/Desktop/cqu-rudang/scripts/database/migrate.mjs'

const require = createRequire('file:///d:/Desktop/cqu-rudang/package.json')
const { Client } = require('@neondatabase/serverless')

// 开发库: sweet-dew-41013944 | 生产库: raspy-mud-91046199
const projectId = process.argv[2]
const url = execFileSync(
  'powershell.exe',
  ['-NoProfile', '-Command', `neon connection-string --project-id ${projectId}`],
  { encoding: 'utf8' },
).trim()

const client = new Client({ connectionString: url })
await client.connect()
try {
  const applied = await migrate(client)
  console.log('Applied:', applied.length ? applied.join(', ') : 'Up to date')
} finally {
  await client.end()
}
```

### 5.4 只读排查生产库规范
- 使用 `neon(pooledUrl).query(sql, params)`（注意 `@neondatabase/serverless` 传普通字符串须调用 `sql.query(...)` 而非 `sql(...)`）。
- 只允许执行 `SELECT`；输出聊天记录或账号排查结果前务必对所有邮箱正则脱敏（`/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi` → `[邮箱已脱敏]`），严禁打印任何凭据。
- 执行任何新迁移前，务必**先在 `sweet-dew-41013944`（开发库）跑通并用 `BEGIN ... ROLLBACK` 做一次冒烟验证**，确认无误后再对 `raspy-mud-91046199`（生产库）执行。
