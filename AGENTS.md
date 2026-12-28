# AGENTS.md — AI 编程助手协作与交接总手册

> 本文档面向所有接入本仓库的 AI 编程助手（Codex、Antigravity、Claude Code、Cursor 等）与人类协作者。开始改动前请先阅读本文档，再按任务类型查阅 [docs/INDEX.md](docs/INDEX.md) 中对应的专项手册。

## 1. 项目速览

- **项目名称**：`cqu-rudang`（重庆大学入党积极分子结业考试复习题库）
- **正式站**：<https://cqu.xiaoweihua.cn/>（GitHub 仓库 `Will-hxw/cqu-rudang`，推送 `main` 后由 EdgeOne Pages / Makers 自动构建部署）
- **技术栈**：Next.js `16.4.6`（App Router + Turbopack）· React `19.2.9` · TypeScript `5.9` · UnoCSS `66`（零 `globals.css`，全令牌驱动）· PostgreSQL 16（Neon 新加坡）· Neon Auth · `pdfkit`（服务端真矢量中文 PDF 引擎 + 思源宋体/黑体子集）· DeepSeek API（群聊/私信 AI 助手）· QQ SMTP / Tencent SES
- **Node 版本**：`24.5.0`（见 `.nvmrc` 与 `edgeone.json`；最低要求 `>=22.18.0`）
- **唯一站长/管理员邮箱**：`xiaoweihuacqu@gmail.com`（代码内通过 `isSiteAuthor(user)` 校验，仅接受已验证邮箱）

## 2. 文档库导航（先查文档再动手）

| 任务场景 | 必读文档 |
| --- | --- |
| 总目录与历史文档索引 | [docs/INDEX.md](docs/INDEX.md) |
| 产品定位、需求设计、功能规格与业务红线 | [docs/PRODUCT_AND_REQUIREMENTS.md](docs/PRODUCT_AND_REQUIREMENTS.md) |
| 前端架构、页面切换保活、UI/UX 令牌与交互规范 | [docs/FRONTEND_AND_UX.md](docs/FRONTEND_AND_UX.md) |
| 后端服务、全部 API 清单、认证、AI 引擎与邮件系统 | [docs/BACKEND_AND_API.md](docs/BACKEND_AND_API.md) |
| 数据库表结构、46 份迁移、开发库/生产库安全连接 | [docs/DATABASE_AND_ENVIRONMENTS.md](docs/DATABASE_AND_ENVIRONMENTS.md) |
| 题库结构、审核与下架规则、CDN 分片同步 | [docs/CONTENT_PIPELINE.md](docs/CONTENT_PIPELINE.md) |
| 本地开发、CI/CD、Makers 部署与上线验收流程 | [docs/DEPLOYMENT_AND_OPS.md](docs/DEPLOYMENT_AND_OPS.md) |

## 3. 核心目录地图

```text
src/
  app/
    (auth)/         # /login, /account 登录注册与账号管理页
    (study)/        # /, /exam, /questions, /wrong, /favorites 五大学习页（共享 StudyShell）
    api/            # 全部 18 个 REST / PDF / Webhook / Internal API Route Handlers
    share/          # /share 二维码分享页
  components/       # 通用原子 UI（ui/badge, button, collapse, drawer, input, option-card, progress-bar, stat-tile）
  config/           # site.ts（配置中心）、messages.ts（文案中心）、theme.ts（视觉令牌与动效）
  features/
    auth/           # 登录流、会话缓存、OTP Webhook、QQ SMTP/SES、新用户跟进邮件
    chat/           # 公共聊天区、作者私信、@ 跳转提醒、AI 公告栏（Markdown 列表+加粗）、头像裁剪上传、未读轮询
    study/          # 刷题（含独立背题模式）、模考（选项洗牌）、总题库/错题集/收藏夹、矢量 PDF 导出、高价值易混辨析、错误自愈、排行榜、意见反馈、偏好与离线队列
  server/           # 服务端数据库查询、矢量 PDF 引擎与领域逻辑（严禁在客户端引入）
assets/pdf-fonts/   # 服务端真矢量中文 PDF 字体子集（NotoSerifSC-Regular/SemiBold + NotoSansSC-Bold，随 /api/me/pdf-download 打包）
public/sw.js        # Service Worker（静态资源/题库分片离线缓存；显式放行 /api/* 避免拦截 PDF 下载）
content/            # 题库唯一数据源（topics.json, questions.json, question-order.json）
db/migrations/      # PostgreSQL 顺序迁移脚本（001 ~ 046）
scripts/            # database/migrate.mjs 与 content/release.mjs, sync.mjs
functions/          # Neon Scheduled Function（signup-followup 定时触发器）
tests/              # tests/unit/*.test.mjs（61 个单元测试）与 tests/integration/database.test.mjs（PG16 集成测试）
docs/               # 完整文档库与历史实录
```

## 4. 常用命令（验证门禁）

```bash
npm run lint              # ESLint 校验（含 React 19 hooks 严格规则）
npm run typecheck         # next typegen && tsc --noEmit
npm test                  # 全部单元测试（node --test tests/unit/*.test.mjs）
npm run test:integration  # PostgreSQL 16 集成测试（需 TEST_DATABASE_URL）
npm run content:validate  # 题库结构、审校与质量门禁校验
npm run build             # 生成 CDN 题库分片 + Next.js 生产构建
npm run db:migrate        # 执行未应用的数据库迁移（需 DATABASE_URL_UNPOOLED）
```

> **提交前必须全部通过**：`TZ=UTC` 下 `npm run lint`、`npm run typecheck`、`npm test`、`npm run content:validate`、`REQUIRE_COMPLETE_BANK=1 npm run build`。推送 `main` 后 GitHub Actions CI（`.github/workflows/ci.yml`）会在 UTC 环境下自动拉起 PostgreSQL 16 容器跑完 `npm run test:integration`。

## 5. 不可触碰的工程与业务红线

1. **绝不泄露凭据**：严禁把 `.env.local`、连接串、API Key、SMTP 授权码、Cookie 密钥或用户真实邮箱写入 Git、日志或聊天回复。
2. **绝不修改已上线的数据库迁移文件**：`scripts/database/migrate.mjs` 会校验 `schema_migrations.sha256`。所有表结构或种子数据调整必须新增编号递增的 `db/migrations/0XX_*.sql`，且保证向后兼容（先扩列/建表，再上线新代码）。
3. **绝不原地篡改已发布题目内容或 UUID**：`content/questions.json` 中已发布题目的 `content_revision` 被数据库触发器锁定；修改或更正题目必须下架旧题（`state: "withdrawn"`）并用新 UUID 新增题目，否则同步会被拒绝或误触发 `forget_retired_question()` 清空用户记录。
4. **UnoCSS 静态扫描器红线**：在 `.tsx` 中组合类名时，**严禁**将工具类/shortcut 直接紧贴模板字符串插值（例如 `` `collapse-inner${extra}` `` 会导致 UnoCSS 提取成 `collapse-inner$` 从而丢失整条 CSS 规则！）。务必使用空格分隔或数组拼接：`['collapse-inner', extra].filter(Boolean).join(' ')`。
5. **AI 助教「Claude 大小姐」业务红线**（详阅 [docs/PRODUCT_AND_REQUIREMENTS.md](docs/PRODUCT_AND_REQUIREMENTS.md)）：
   - 严禁提及或推荐站外 PDF；涉及导出背题时仅介绍本站总题库/错题集/收藏夹内置的「下载 PDF」功能；
   - **严禁**说「往期参考」「这并非真题」「不保证考到原题」「官方没公布，以学校/学院通知为准」；
   - 统一口径：本次是**第 54 期**结业考试（2026 年 12 月 27 日 15:00–16:30），闭卷机读卡，只考单选+多选（多选漏选/错选不给分），卷面总分 60% 过线，无名额限制；
   - 不主动推荐模拟考试，也不说模拟考试没用；
   - 党纪处分轻重划分：**轻处分** = 警告、严重警告；**重处分** = 撤销党内职务、留党察看、开除党籍。
6. **生产库操作铁律**：
   - 开发库项目 ID：`sweet-dew-41013944`（`cqu-exam-question-bank-dev`）
   - 生产库项目 ID：`raspy-mud-91046199`（`cqu-exam-question-bank-prod`）
   - 任何写操作或迁移必须**先在开发库验证**，再上生产库；只读排查一律仅用 `SELECT` 并对邮箱脱敏。
7. **真矢量 PDF 下载链路红线**：
   - **严禁回退为 Canvas/图片光栅化 PDF**，必须维持 `src/server/pdf-vector.ts`（`pdfkit` + 嵌入式思源宋体/黑体子集）真矢量文字输出；
   - **严禁**通过 `POST` 表单直接吐 `application/pdf` 流（夸克/微信跳转外置浏览器/安卓下载器均会用无 Cookie `GET` 重拉并报 `405`），必须经 `POST /api/me/pdf-download` 落库后返回无 Cookie 的 `GET`/`HEAD`/`Range 206` 临时链接 `/api/public/pdf/[token]/[filename]`；
   - `Content-Disposition` 仅发送 `filename*=UTF-8''...`（**严禁**加英文 `filename="cqu-study-handout.pdf"` 占位名，否则安卓 `URLUtil`/夸克会覆盖中文文件名）；
   - `public/sw.js` 必须继续在 `request.mode === 'navigate'` 之前放行 `/api/`；
   - 移动端下载就绪弹窗保持极简三按钮：标题固定「**PDF 已生成**」（严禁括号题量页数与说明段），三按钮固定为「转发到微信 / QQ / 其他应用」「保存到手机」「关闭」，且全站统一使用「**下载 PDF**」（禁用「打印」字样）。

## 6. Windows 开发环境常见坑位与 Codex 交接基线

- **Git 目录归属提示**：若遇到 `dubious ownership`，使用 `git -c safe.directory=D:/Desktop/cqu-rudang <cmd>`。
- **PowerShell 5.1 语法**：不支持 `&&` / `||`，请用 `;` 与 `$LASTEXITCODE` 判断。
- **CI 时区一致性**：GitHub Actions 运行在 `UTC`，所有涉及日期/倒计时的格式化必须显式指定 `timeZone: 'Asia/Shanghai'`，本地跑测试建议附加 `$env:TZ='UTC'`。
- **Neon 5432 端口超时**：部分网络环境下直连 `pg.Client`（TCP 5432）会中断，可使用 `@neondatabase/serverless` 的 `Client`（走 443 WebSocket）直接传入 `scripts/database/migrate.mjs` 的 `migrate(client)`，详见 [docs/DATABASE_AND_ENVIRONMENTS.md](docs/DATABASE_AND_ENVIRONMENTS.md)。
- **当前线上已验证基线（2026-12-28 交接状态）**：
  - **题库**：15 个专题、**1,264 道就绪题**（单选 1,042 / 多选 222；重点 8 专题 854 题 + 拓展 7 专题 410 题，含「重庆大学校史」40 题及精选新增 182 题）+ 555 道历史已下架题；全库真矢量 PDF 字库 0 缺字；
  - **核心体验与容错**：模拟考试每场与原卷重考均在数据库层随机洗牌选项（已交卷快照恒定不变），错题集与收藏夹保持题库原序；刷题页支持独立「背题模式」（专题/错题/收藏统一展示题号进度条，不计入已做与排行榜）；刷题渲染期 `setTrail` 已改为安全异步对齐，`next/dynamic` 与 `(study)/error.tsx` 已具备 `ChunkLoadError` 自动刷新自愈与诊断码展示；
  - **数据库**：开发库（`sweet-dew-41013944`）与生产库（`raspy-mud-91046199`）均已 100% 对齐至 **`046_shuffle_exam_options.sql`** 及全部 1,264 道就绪题（`content_release` 一致）；
  - **自动化测试**：61 个单元测试 + PostgreSQL 16 全量集成测试（含 `046` 模考选项洗牌与错题/收藏保序）均在 GitHub Actions CI 全绿。
