# cqu-rudang

重庆大学入党积极分子结业考试公益刷题练习站，支持专题刷题、模拟、总题库速览、错题复盘、收藏夹、排行榜、公共聊天区（含 `@` 跳转提醒、AI 公告栏与「Claude 大小姐」智能助教）以及作者私信反馈。

- **线上正式站**：<https://cqu.xiaoweihua.cn/>
- **题库规模**：14 个专题（8 个核心重点专题 + 6 个拓展专题），共 1,042 道经事实与考法双轮复审的选择题（单选 875 道、多选 167 道），各专题内已按考试重要度与考频从高到低排序
- **技术栈**：Next.js 16（App Router + Turbopack）· React 19 · TypeScript · UnoCSS · Neon PostgreSQL 16 · Neon Auth · DeepSeek API · EdgeOne Pages（Makers）

## 文档库入口

无论你是人类开发者还是 AI 编程助手（Codex、Antigravity、Claude Code、Cursor 等），请先从以下文档开始：

- **AI 助手协作总手册**：[AGENTS.md](AGENTS.md)
- **文档总目录**：[docs/INDEX.md](docs/INDEX.md)
- **产品需求、功能设计与业务红线**：[docs/PRODUCT_AND_REQUIREMENTS.md](docs/PRODUCT_AND_REQUIREMENTS.md)
- **前端架构、UI/UX 设计系统与页面状态保活**：[docs/FRONTEND_AND_UX.md](docs/FRONTEND_AND_UX.md)
- **后端架构、API 清单、AI 引擎与邮件系统**：[docs/BACKEND_AND_API.md](docs/BACKEND_AND_API.md)
- **数据库 Schema、迁移台账与开发/生产库连接**：[docs/DATABASE_AND_ENVIRONMENTS.md](docs/DATABASE_AND_ENVIRONMENTS.md)
- **题库数据、审校下架规则与 CDN 同步**：[docs/CONTENT_PIPELINE.md](docs/CONTENT_PIPELINE.md)
- **部署上线、CI/CD 与运维验收手册**：[docs/DEPLOYMENT_AND_OPS.md](docs/DEPLOYMENT_AND_OPS.md)

## 本地快速启动

```bash
# 1. 安装依赖（Node >= 22.18.0，推荐 24.5.0）
npm ci

# 2. 复制环境变量并填入本地/开发库配置（绝不提交 .env.local）
cp .env.example .env.local

# 3. 执行数据库迁移并同步预览题库
npm run db:migrate
npm run content:sync -- --preview --apply

# 4. 启动本地开发服务器
npm run dev
```

## 质量校验命令

```bash
npm run lint              # ESLint 静态检查
npm run typecheck         # Next 路由类型生成 + TypeScript 检查
npm test                  # 单元测试
npm run content:validate  # 题库覆盖与质量门禁校验
npm run build             # 生成静态 CDN 题库分片 + Next 生产构建
```
