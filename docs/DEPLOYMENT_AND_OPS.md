# 本地开发、CI/CD、部署上线与线上运维手册

## 1. 环境矩阵

| 环境 | 访问入口 | 数据库与 Auth | 构建与触发方式 |
| --- | --- | --- | --- |
| **本地开发** | `http://localhost:3000/`（本地生产验收可用 `3308`） | `.env.local` → Neon 开发库 `sweet-dew-41013944` | `npm run dev` 或 `npm run build && npm run start` |
| **Makers 预览** | Makers 控制台预览域名 | Neon 开发库 + 开发 Auth（需将预览域名加入 Auth 可信域名） | GitHub PR / 预览分支触发 |
| **线上正式站** | <https://cqu.xiaoweihua.cn/> | Neon 生产库 `raspy-mud-91046199` + 生产 Auth | 推送 `origin main` 自动触发 EdgeOne Pages（Makers）构建与发布 |

## 2. 环境变量全景对照（见 `.env.example`）

| 变量名 | 作用域 | 必填 | 用途 |
| --- | --- | --- | --- |
| `DATABASE_URL` | 运行时（服务端） | 是 | Neon Pooled 连接串（`@neondatabase/serverless`） |
| `DATABASE_URL_UNPOOLED` | 迁移 / 题库同步 | 迁移必填 | Neon 非池化直连串（`scripts/database/migrate.mjs`、`sync.mjs`） |
| `CONTENT_DATABASE_URL` | 迁移 / 同步覆盖 | 否 | 若设置，优先于 `DATABASE_URL_UNPOOLED` |
| `NEON_AUTH_BASE_URL` | 运行时 | 是 | 对应环境的 Neon Auth 根地址 |
| `NEON_AUTH_COOKIE_SECRET` | 运行时 | 是 | 会话缓存 Cookie 与聊天 `authorKey` HMAC 签名密钥 |
| `NEXT_PUBLIC_SITE_URL` | 构建与运行时 | 是 | 正式站固定 `https://cqu.xiaoweihua.cn` |
| `CONTENT_INVALIDATION_SECRET` | 运行时 | 生产必填 | 鉴权 `POST /api/internal/invalidate` 缓存失效接口 |
| `REQUIRE_COMPLETE_BANK` | 构建/同步 | 生产设 `1` | 正式环境强制完整题库质量门禁 |
| `NEON_OTP_WEBHOOK_ENABLED` | 运行时 | 生产 `true` | 开启中文验证码邮件 Webhook 拦截 |
| `NEON_OTP_WEBHOOK_ENDPOINT_ID` | 运行时 | 开启时必填 | 校验 Neon Webhook 签名的 Endpoint ID |
| `QQ_SMTP_AUTH_CODE` | 运行时 | 生产必填 | `1176843521@qq.com`（`smtp.qq.com:465` TLS）SMTP 授权码 |
| `DEEPSEEK_API_KEY` | 运行时 | 生产必填 | AI 助教「Claude 大小姐」调用密钥（不配则静默关闭 AI 自动回复） |
| `DEEPSEEK_API_BASE_URL` | 运行时 | 否 | 默认 `https://api.deepseek.com/v1` |
| `DEEPSEEK_MODEL` | 运行时 | 否 | 默认 `deepseek-flash` |

> **注意**：Makers / EdgeOne Pages 环境变量变更不会热更新正在运行的旧实例，修改变量后必须重新部署 `main`。

## 3. CI/CD 与托管配置

### 3.1 GitHub Actions（`.github/workflows/`）
- **`ci.yml`**（Push `main` / PR 自动执行）：
  - 启动 `postgres:16` 服务容器，按 `.nvmrc`（Node `24.5.0`）依次执行：
    1. `npm ci`
    2. `npm run lint`
    3. `npm run typecheck`
    4. `npm test`（57 个单元测试，在 CI UTC 时区下执行）
    5. `npm run test:integration`（完整运行 `001`–`039` 迁移 + 数据库业务事务集成测试）
    6. `npm run content:validate`
    7. `npm run build`
- **`signup-followup.yml`**（手动触发）：使用 GitHub OIDC 令牌调用正式站 `POST /api/internal/signup-followup`；常规由 `functions/signup-followup` 下的 Neon Scheduled Trigger 每 2 小时自动执行。

### 3.2 EdgeOne Pages / Makers（`edgeone.json` 与 `next.config.ts`）
- `nodeVersion`: `24.5.0`，`installCommand`: `npm ci --include=dev`，`buildCommand`: `npm run build`，`outputDirectory`: `.next`。
- `next.config.ts` 关键打包配置：`serverExternalPackages: ['pdfkit']` 与 `outputFileTracingIncludes`（包含 `/api/me/pdf-download` 所需的 `./assets/pdf-fonts/*.ttf`，以及邮件/聊天图片资源）。
- 缓存与安全头策略：
  - `/api/public/pdf/*`：`Content-Security-Policy: default-src 'none'; object-src 'self'; frame-ancestors 'none'`（允许内联 PDF 查看器）；
  - `/sw.js`：`no-cache`；
  - `/bank/manifest.json`：`public, max-age=0, must-revalidate`；
  - `/bank/pages/*.json`、`/bank/search/*.json`、`/ui-images/*.webp`、`/chat-avatars/*.webp`：`public, max-age=31536000, immutable`。

## 4. 生产上线标准操作流程（Release SOP）

1. **本地全量门禁**：
   - 在 `TZ=UTC` 与 `REQUIRE_COMPLETE_BANK=1` 下运行 `npm run lint`、`npm run typecheck`、`npm test`、`npm run content:validate`、`npm run build`，确保全部退出码为 `0`；
   - 若修改了 UnoCSS shortcut/组件类名，建议顺手检查 `.next/static/chunks/*.css` 确认关键类已编译进产物；
   - 若修改了 `pdfkit` 或字体资产，核对 `.next/server/app/api/me/pdf-download/route.js.nft.json` 已包含 3 份 `assets/pdf-fonts/*.ttf`。
2. **数据库迁移先行（若有新 `db/migrations/0XX_*.sql`）**：
   - 先在开发库（`sweet-dew-41013944`）执行迁移并做事务回滚冒烟测试；
   - 再对生产库（`raspy-mud-91046199`）执行迁移（确保新 DDL 向后兼容当前线上旧代码），核对 `schema_migrations` 最新记录。
3. **题库同步（仅当 `content/` 发生变更时）**：
   - 先执行 `npm run content:sync -- --release` 校验，再执行 `npm run content:sync -- --release --apply`。
4. **提交并推送 `main`**：
   - `git status` 确认无临时脚本、密钥或无关文件；
   - 提交后推送 `origin main`。
5. **监控 CI 与 Makers 构建切换**：
   - `gh run list --repo Will-hxw/cqu-rudang --branch main --limit 3` 获取 Run ID，并用 `gh run watch <run-id> --repo Will-hxw/cqu-rudang --exit-status` 等待全绿（约 1 分钟）；
   - Makers 自动构建切换通常比 GitHub CI 稍晚 1–2 分钟。
6. **正式站线上实测验收**：
   - `GET https://cqu.xiaoweihua.cn/` → `307` 跳转 `/login`；
   - `GET https://cqu.xiaoweihua.cn/login` → `200`（且 HTML 引用的新 CSS chunk hash 已切换为最新构建产物）；
   - `GET https://cqu.xiaoweihua.cn/api/health` → `200 {"ok":true}`；
   - `GET https://cqu.xiaoweihua.cn/api/public/bank-release` 的 `release` 严格等于 `GET https://cqu.xiaoweihua.cn/bank/manifest.json`；
   - 核对本次新增 API 路由（如 `/api/chat/announcements` 未登录返回 `401`、`/api/public/pdf/<32位假token>/test.pdf` 的 `GET`/`HEAD` 返回 `404` 及自定义中文过期提示且带 `object-src 'self'` CSP，`/sw.js` 含 `/api/` 放行）。

## 5. 回滚与常见故障排查

| 现象 | 常见原因 | 排查与处理 |
| --- | --- | --- |
| 推送后新接口短暂返回 `404` 或旧 CSS | Makers 仍在构建或尚未完成边缘切流 | 等待 1–2 分钟后复测 `/login` 引用的 `/_next/static/chunks/*.css` 文件名与新路由状态码 |
| CI 在 `test:integration` 失败 | 修改了历史迁移文件触发 SHA-256 报错，或新迁移语法/约束与旧测试冲突 | 恢复历史迁移原文，改为新增 `0XX_*.sql`，并在 `tests/integration/database.test.mjs` 补充覆盖 |
| 题库页面走 DB 兜底而非 CDN | `/bank/manifest.json` 的 `release` 与数据库 `content_release.digest` 不一致 | 确认已对同一 Git 提交执行 `content:sync -- --release --apply` 并调用 `/api/internal/invalidate` |
| 某个 Tailwind/UnoCSS 类在页面完全不生效 | 类名紧贴 `${` 导致静态扫描失败（如 `` `collapse-inner${cls}` ``） | 改为数组拼接 `['collapse-inner', cls].filter(Boolean).join(' ')` 后重新 `npm run build` 验证 |
| AI 群聊无回复 | `DEEPSEEK_API_KEY` 未配置、网关超时、触发限流，或消息命中克制插话过滤 | 检查 Makers 服务端日志 `deepseek-chat` / `chat-ai-reply` 结构化字段（已自动脱敏密钥与邮箱） |
| 移动端下载 PDF 报 `405`、文件名变英文或夸克分享无反应 | 误用 `POST` 直接吐流、`Content-Disposition` 附了英文 `filename=`、`public/sw.js` 拦截了 `/api/`，或对夸克调用了失效的 `navigator.share({ files })` | 确认走 `POST /api/me/pdf-download` → 无 Cookie `GET`/`HEAD`/`Range 206` 的 `/api/public/pdf/[token]/[filename]`、`Content-Disposition` 仅发 `filename*=UTF-8''...`、`/sw.js` 放行 `/api/`、且 `detectPrintEnvironment` 标记 `brokenWebShareFiles` |
| 紧急代码回滚 | 新版本引入线上故障 | 执行 `git revert <commit>` 推送 `main` 或在 Makers 控制台一键回切上一已验证部署（数据库迁移坚持向前兼容，避免破坏性回滚） |
