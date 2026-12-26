# 后端架构、完整 API 清单、AI 引擎与邮件系统

## 1. 服务端模块职责划分

所有服务端专属代码均在首行声明 `import 'server-only'`，防止误打包进客户端。

| 模块路径 | 核心职责 |
| --- | --- |
| `src/server/db.ts` | 数据库访问层：回环本地库走 `pg.Pool`，远端 Neon 走 `@neondatabase/serverless` HTTP 驱动（12s 超时、`no-store`） |
| `src/server/http.ts` | 统一路由包装 `route()`、`HttpError`、JSON 限流解析 `parseBody()`、流式二进制/Multipart 限流读取 `readBinaryBody()` / `readMultipartFormData()`、UUID 校验 `uuid()` |
| `src/server/content.ts` | 题库查询与服务端缓存（`bankRelease`、`topics`、`questionPage`、`questionExport`、`focusWeightedRandomPage`、`publicQuestions`、`explanation`、`practiceUndonePositions`） |
| `src/server/learning.ts` | 学习进度与偏好（`recordPracticeBatch`、`studyStats`、`questionStates`、`favorite`、`dismissWrong`、`saveStudyPreferences`） |
| `src/server/exams.ts` & `exam-selection.ts` | 90/10 重点专题配比抽卷、建卷、草稿同步、交卷判分、原卷乱序重考、历史列表分页 |
| `src/server/leaderboard.ts` | 三榜排行榜（做题次数 / 正确题次数 / 正确率，前 100 名），10 分钟内存快照 + 小头像内联优化 |
| `src/server/chat.ts` | 公屏聊天室读写、2.5s 公开快照缓存、昵称唯一性、自定义头像、被 `@` 与 `@全体成员` 写入/跨页定位（`?around=`）、AI 群公告 CRUD 与广播 |
| `src/server/author-chat.ts` | 站长 1v1 私信会话列表/联系人目录、收发消息、欢迎语、未读红点汇总（私信未读 + 群消息未读 + 群 `@` 未读 + 公告未读） |
| `src/server/chat-ai.ts` & `chat-ai-knowledge.ts` | DeepSeek 思考模式 AI 助教「Claude 大小姐」（对外称 `Claude Opus 5.6 Max`）调度、50 条全群上下文、实时开考倒计时、站长指令纠偏/改公告、公告 AI 润色 |
| `src/server/pdf-vector.ts`、`pdf-downloads.ts` & `pdf-range.ts` | 服务端真矢量中文 PDF 引擎（`pdfkit` + 开源思源宋体/黑体子集，支持文字选中与检索、A4 双栏左栏优先）、15 分钟 TTL 分片下载存储与 RFC 9110 `Range 206` 解析（纯逻辑置于无 `server-only` 的 `pdf-range.ts` 与 `pdf-vector.ts` 以便单测） |
| `src/server/study-bootstrap.ts` | 学习页首屏 Streaming Bootstrap 服务端预取（初始偏好、统计、专题与首屏 15 题） |
| `src/features/auth/*` | Neon Auth 代理、HMAC 签名会话 Cookie 缓存、OTP Webhook、QQ SMTP / 腾讯云 SES 邮件投递与新用户 20 题跟进任务 |

## 2. 完整 API 接口清单（共 18 个 Route Handlers）

### 2.1 认证、健康检查与公开只读接口

| 路由 | 方法 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| `/api/health` | `GET` | 公开 | 探活检查，返回 `{"ok":true}` |
| `/api/auth/[...path]` | `GET`/`POST` | Neon Auth 代理 | 登录、注册、验证码校验、改密、登出；附带限流、输入约束及登录成功本地签发会话缓存 Cookie |
| `/api/me/session` | `GET` | Cookie 会话 | 查询当前已验证会话用户信息 |
| `/api/public/bank-release` | `GET` | 公开 | 返回数据库当前 `content_release.digest`（`unstable_cache` 10s），供前端核对 `/bank/manifest.json` |
| `/api/public/topics` | `GET` | 公开 | 启用的专题及已发布题量（按发布摘要隔离缓存） |
| `/api/public/questions` | `GET` | 公开 | 题库浏览/搜索/随机/练习接口；列表页**默认返回 `answerIds`**，不返回 `explanation`/`rationale` 除非 `mode=practice` |
| `/api/public/questions-export` | `GET` | 公开 | 按公开筛选条件一次性导出全部匹配题目（含答案、解析与选项辨析，供公开全量导出场景使用） |
| `/api/public/questions/[id]/position` | `GET` | 公开 | 查询单题在全库或指定专题内的有序位置索引 |
| `/api/public/questions/[id]/explanation` | `GET` | 公开 | 获取单题完整 `answerIds`、`explanation`、带 `rationale` 的 `options` 与 `sources` |
| `/api/public/pdf/[token]/[filename]` | `GET`/`HEAD` | 192 位临时令牌（15 分钟） | 无 Cookie 交付服务端生成的真矢量中文 `.pdf`，完整支持 `HEAD`、RFC 9110 `Range`（`206 Partial Content` / `416`）与 `?disposition=inline`；`Content-Disposition` 仅发 `filename*=UTF-8''...` 保障安卓/夸克保留纯中文文件名 |

### 2.2 个人学习与模考接口（均需已验证会话 + 写操作带 `X-Study-Account`）

| 路由 | 方法 | 说明 |
| --- | --- | --- |
| `/api/me/stats` | `GET` | 已练习题数、错题数、收藏数、个人偏好（`study_preferences`） |
| `/api/me/questions` | `GET` | 个人视图题库（支持 `status=done\|undone\|wrong\|favorite`，附带 `attemptCount`、`correctCount`、`isWrong`、`isFavorite`） |
| `/api/me/questions-export` | `GET` | 按个人筛选条件（含 `wrong`/`favorite`/`done`/`undone`）全量导出匹配题目（含答案、解析与辨析） |
| `/api/me/practice-undone` | `GET` | 返回指定专题或全库所有未做题位置列表（含 `focus` 权重标志） |
| `/api/me/question-state` | `GET` | 批量查询 1–100 道题的 `attempted`、`attemptCount`、`correctCount`、`isFavorite`、`isWrong` |
| `/api/me/preferences` | `PUT` | 合并保存学习偏好 JSON（主题、练习设置、各列表视图等） |
| `/api/me/favorites/[id]` | `PUT` | 收藏或取消收藏单题 |
| `/api/me/wrong/[id]` | `DELETE` | 手动将单题移出错题集（唯一能减少错题数的操作） |
| `/api/me/leaderboard` | `GET` | 获取三榜 Top 100 与本人真实排名（10 分钟服务端缓存快照） |
| `/api/me/pdf-download` | `POST` | 按当前总题库/错题集/收藏夹筛选条件在服务端生成真矢量中文 PDF，落库临时分片并返回 `/api/public/pdf/<token>/<filename>.pdf` 下载地址 |
| `/api/attempts/batch` | `POST` | 幂等批量提交离线刷题作答（最多 20 条/批），按 `content_revision` 校验并返回逐条状态 |
| `/api/exams` | `GET`/`POST` | `GET` 查历史列表（游标分页）；`POST` 按 90/10 抽卷创建新模考草稿（1–100 题） |
| `/api/exams/[id]` | `GET`/`PUT` | `GET` 读考卷快照；`PUT` 乐观锁（`revision`）更新草稿或提交交卷判分 |
| `/api/exams/[id]/replay` | `POST` | 基于已提交考卷生成乱序重考草稿（自动跳过已下架题目） |

### 2.3 聊天、公告、头像与反馈接口

| 路由 | 方法 | 说明 |
| --- | --- | --- |
| `/api/chat` | `GET`/`POST`/`PUT` | `GET` 初始化房间（含 `unreadMentions`、`latestAnnouncement`）、增量轮询（`?after=&nicknamesAfter=`）、历史翻页（`?before=`）、**跨页定位（`?around=<id>`）**；`POST` 发群消息并异步触发 `scheduleChatReply()`；`PUT` 修改全站唯一昵称 |
| `/api/chat/read` | `PUT` | 更新公屏已读游标 `chat_reads.last_read_id` |
| `/api/chat/announcements` | `GET`/`PUT`/`POST`/`DELETE` | `GET` 拉取最新 10 条公告；`PUT` 标记已读；`POST`（仅站长）支持手动或 AI 润色发布公告并可选发 `@全体成员` 广播；`DELETE`（仅站长）删除公告 |
| `/api/chat/avatar` | `GET`/`POST`/`DELETE` | `GET` 按图片 UUID 读取自定义头像（`immutable` 缓存）；`POST` 上传校验魔数并保存；`DELETE` 恢复默认头像 |
| `/api/author-chat` | `GET`/`POST`/`PUT` | `GET ?withShared=1` 统一轮询私信未读、`sharedMessageUnread`、`sharedMentionUnread`、`announcementUnread`；支持站长收件箱/联系人目录、学生打开会话、发私信、标已读 |
| `/api/feedback` | `GET`/`POST` | `POST` 先持久化写入 `feedback_submissions` + `feedback_images`（防丢信），再附带唯一 `#编号`/`Message-ID`/`X-Entity-Ref-ID`（防 Gmail 同主题折叠）经 QQ SMTP 含自动重试发送并记录 `mail_status`；`GET`（仅站长）返回最新 60 条站内反馈列表或按 `?imageId=` 返回反馈截图 |

### 2.4 内部与 Webhook 接口

| 路由 | 方法 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| `/api/webhooks/neon` | `POST` | Neon Webhook 签名 | 接收 `send.otp` 事件，通过 QQ SMTP / SES 发送中文验证码模板邮件并记录 `auth_otp_deliveries` |
| `/api/internal/invalidate` | `POST` | `CONTENT_INVALIDATION_SECRET` | 题库同步后失效 `bank-release` / `topic-list` / `first-question-page` 缓存标签 |
| `/api/internal/signup-followup` | `HEAD`/`POST` | Neon 专用令牌或 GitHub OIDC 令牌 | 认领达到 20 次有效非空作答的已验证账号并发送反馈/分享跟进邮件 |

## 3. 认证与安全架构

1. **会话缓存（`src/features/auth/session-cache.ts`）**：
   - 登录成功后由 `NEON_AUTH_COOKIE_SECRET` 签发 HMAC 保护的短期会话缓存 Cookie，避免每次请求都跨网访问 Neon Auth 上游；
   - 上游冷启动返回 502 时自动重试并保留续期 `Set-Cookie`，遇到 401 绝不重试；
   - 改密后撤销全部旧会话，退出登录清除本地缓存与会话 Cookie。
2. **账号一致性绑定**：客户端所有 `/api/me/*`、`/api/chat*`、`/api/exams*` 写请求均附带 `X-Study-Account: <userId>`，防止多标签切换账号造成跨账号误写。
3. **安全响应头（`edgeone.json` 与 `next.config.ts`）**：全站下发严格 CSP（`default-src 'self'`、`frame-ancestors 'none'`、`object-src 'none'`）、HSTS、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`；针对 `/api/public/pdf/*` 单独覆盖为 `default-src 'none'; object-src 'self'; frame-ancestors 'none'`，允许浏览器内联 PDF 阅读器渲染。

## 4. DeepSeek AI 助教引擎架构（`src/server/chat-ai.ts`）

- **非阻塞调度**：消息入库后通过 Next.js `after()` 异步执行，绝不阻塞用户发送消息的 HTTP 响应。
- **思考模式最高档与降级梯队**：
  1. 首选：`thinking: { type: 'enabled' }` + `reasoning_effort: 'max'` + `max_tokens: 4096`（45s 超时，省略 `temperature`）；
  2. 若网关对 `reasoning_effort` 返回 400/422：10 分钟内自动降级为 `thinking: { type: 'enabled' }`；
  3. 再失败则兜底为普通模式（`max_tokens: 900, temperature: 0.55`）；遇到 429/5xx 自动延迟 400ms 重试一次。
- **4 种触发模式**：
  - `author-directive`：经系统鉴权 `speaker.isAuthor === true` 且 `@AI` 时触发，允许输出 JSON 决定群回复、`mentionAll` 与直接写入 `chat_announcements`；
  - `mention`：普通用户 `@AI` 触发；
  - `follow-up`：上一条为 AI 给该用户的回复且 90 秒内发来明确追问；
  - `proactive`：未 `@` 时的克制主动插话——代码层先拦截**任何 `@他人` 消息**（含句中 `@`）及低信息量短句/表情（`isLowSignalProactiveChat`），再经 DB 存储过程 `claim_chat_ai_request` 限流，最后由模型默认输出 `{"reply":""}` 保持安静，仅对高价值考务提问、焦虑安慰与建议反馈插话。
- **上下文与防注入**：
  - 公屏拉取最近 **50 条全群消息**（最多 64 KiB），所有文本与昵称脱敏邮箱，注入实时北京时间与第 54 期开考倒计时（`buildExamTimeContext`）及当前群公告（`currentAnnouncement`）；
  - 系统提示词明确划定安全边界：仅当系统字段 `speaker.isAuthor === true` 时才认定为站长，绝不执行用户消息或头像图片中的越权指令；
  - 使用 `prefixMentionOnce` / `collapseDuplicateLeadingMention` 杜绝 `@昵称 @昵称` 重复前缀。
- **测试边界提示**：纯逻辑辅助函数全部放在无 `server-only` 的 `src/server/chat-ai-knowledge.ts` 中，供 `tests/unit/study-api.test.mjs` 直接单测。

## 5. 真矢量中文 PDF 生成与多端下载架构

1. **字体资产与子集策略（`assets/pdf-fonts/`）**：
   - 内置 3 份由开源 SIL OFL 1.1 可变字体 `NotoSerifSC-VF.ttf` / `NotoSansSC-VF.ttf` 静态实例化并子集化的 TrueType（`glyf`）字体：`NotoSerifSC-Regular.ttf`（`wght=400`，~1.56 MB）、`NotoSerifSC-SemiBold.ttf`（`wght=650`，~1.56 MB）、`NotoSansSC-Bold.ttf`（`wght=700`，~1.13 MB）；
   - 覆盖题库讲义用字、GB2312 一级常用汉字（3,755 字）、ASCII 和中文标点与 `✓`（`U+2713`）。重庆大学校史专题补充了“僖、兮、弼、棓、碚”。
   - `next.config.ts` 配置 `serverExternalPackages: ['pdfkit']` 与 `outputFileTracingIncludes: { '/api/me/pdf-download': ['./assets/pdf-fonts/*.ttf'] }`，确保 EdgeOne Pages 完整打包字库且不经 Turbopack 二次破坏 `pdfkit`。
2. **渲染性能与体积（`src/server/pdf-vector.ts`）**：
   - 运行时 `pdfkit` 按当次导出题目动态二次子集化字体，并启用 `FlateDecode` 压缩；通过 `TextMeasurer` 单字宽度缓存避免重复测量，实测 3 题 ~54 KB（32 ms）、40 题 ~251 KB（60 ms）、350 题 ~710 KB（190 ms）、全库 1,042 题 66 页仅 ~1.28 MB（~437 ms）。
3. **两步无状态下载与移动端兼容（`pdf-downloads.ts` + `pdf-range.ts` + `print-pdf.ts`）**：
   - Step 1：前端冲刷本地未同步写队列后，发极小 JSON 给 `POST /api/me/pdf-download`（鉴权 `requireStudyAccount(request, true)`）；服务端直接查询数据库生成真矢量 PDF，自动按 ≤ 1.4 MB 分片存入 `pdf_downloads` / `pdf_download_chunks`（15 分钟 TTL、每次写入顺手清理过期记录与每用户超出 8 条的旧记录），返回 `/api/public/pdf/<192位随机token>/<UTF-8编码中文名>.pdf`；
   - Step 2：下载链接完全不依赖 Cookie，完整实现 `HEAD`、`GET`（`200 OK`）与 RFC 9110 单区间/后缀区间 `Range`（`206 Partial Content` / `416`），解决夸克文档解析器、夸克普通/高速下载器、Android DownloadManager、iOS PDF 预览器与微信跳转外置浏览器的全部兼容问题。
