# 项目文档库总目录（INDEX）

本目录收录 `cqu-rudang` 从需求设计、前后端架构、数据库与题库流水线到部署运维的全套工程文档，便于后续任何人类开发者或 AI 编程工具（Codex、Antigravity、Claude Code、Cursor 等）快速无损交接。

## 一、核心工程文档（架构与交接必读）

| 文档 | 核心内容 | 适用对象 |
| --- | --- | --- |
| [../AGENTS.md](../AGENTS.md) | AI 编程助手总入口：目录地图、质量门禁、不可触碰红线、Windows 避坑 | 所有 AI Agent |
| [PRODUCT_AND_REQUIREMENTS.md](PRODUCT_AND_REQUIREMENTS.md) | 产品定位、用户角色、全站 9 大功能模块规格、第 54 期业务规则与 AI 话术红线 | 产品 / 全栈 / AI 调优 |
| [FRONTEND_AND_UX.md](FRONTEND_AND_UX.md) | Next App Router 混合路由、页签 Keep-Alive 保活、滚动与离线状态管理、UnoCSS 视觉与动效令牌、无障碍与性能工程 | 前端 / UI/UX |
| [BACKEND_AND_API.md](BACKEND_AND_API.md) | 全部 18 个 API Route 清单、真矢量中文 PDF 导出与 `Range 206` 下载、认证与会话缓存、CDN/DB 双路径、排行榜快照、DeepSeek 思考模式 AI 引擎、OTP 与跟进邮件 | 后端 / AI / 运维 |
| [DATABASE_AND_ENVIRONMENTS.md](DATABASE_AND_ENVIRONMENTS.md) | Neon 开发库与生产库信息、37 张表 + 1 视图结构全景、核心 PL/pgSQL 存储过程、001–039 迁移台账、安全连接与只读排查脚本 | 数据库 / 后端 / 运维 |
| [CONTENT_PIPELINE.md](CONTENT_PIPELINE.md) | 题库 JSON Schema、14 个专题/8 个重点专题、双轮审校、不可变修订与下架机制、高价值易混辨析规则、CDN 分片发布 | 题库维护 / 内容工程 |
| [DEPLOYMENT_AND_OPS.md](DEPLOYMENT_AND_OPS.md) | 本地环境、环境变量全表、GitHub CI、EdgeOne Pages（Makers）部署配置、生产上线 SOP、验收脚本与回滚预案 | 发布 / DevOps |

## 二、既有专项记录与基线资料（归档与对照）

| 文档 | 说明 |
| --- | --- |
| [DEPLOY.md](DEPLOY.md) | 原始 Makers / Neon / Webhook / 定时触发器运维细则（与 `DEPLOYMENT_AND_OPS.md` 互补） |
| [NEON_SETUP.md](NEON_SETUP.md) | 早期 Neon CLI 初始化、Auth 联调与开发库配置实录 |
| [UI_BASELINE.md](UI_BASELINE.md) | 界面视觉基线与早期截屏对照记录（配合 `docs/baseline/`） |
| [PERFORMANCE.md](PERFORMANCE.md) | 中国大陆三网（移动/联通/电信）访问性能实测方法与优化记录 |
| [SYLLABUS_MAP.md](SYLLABUS_MAP.md) | 重庆大学入党积极分子培训考纲与 14 个专题映射表 |
| [CONTENT_REVIEW.md](CONTENT_REVIEW.md) | 题库事实与考法双轮审校细则与记录 |
| [SOURCE_CATALOG.csv](SOURCE_CATALOG.csv) | 题库权威出处目录（共产党员网、法规原文、学校公开通知等） |
| [ACCEPTANCE.md](ACCEPTANCE.md) | 正式站上线验收证据清单 |
| [PLATFORM_CHECK.md](PLATFORM_CHECK.md) | 托管平台早期核查（404、域名校验、缓存行为等） |
| [EXECUTION_STATUS.md](EXECUTION_STATUS.md) | 早期版本阶段性交付进度档案 |

## 三、按任务快速检索

- **我要修改页面样式、交互或新增前端组件**：读 `AGENTS.md` → [FRONTEND_AND_UX.md](FRONTEND_AND_UX.md)
- **我要调教 AI 提示词、公告或聊天区逻辑**：读 [PRODUCT_AND_REQUIREMENTS.md](PRODUCT_AND_REQUIREMENTS.md) → [BACKEND_AND_API.md](BACKEND_AND_API.md)
- **我要新增数据表、字段或排查生产库问题**：读 [DATABASE_AND_ENVIRONMENTS.md](DATABASE_AND_ENVIRONMENTS.md)
- **我要新增、修改或下架题目（例如补充重大小史/校训）**：读 [CONTENT_PIPELINE.md](CONTENT_PIPELINE.md) → [SYLLABUS_MAP.md](SYLLABUS_MAP.md)
- **我要优化 PDF 排版、字库子集或移动端下载体验**：读 [PRODUCT_AND_REQUIREMENTS.md](PRODUCT_AND_REQUIREMENTS.md) §4.3 → [BACKEND_AND_API.md](BACKEND_AND_API.md) §2 & §5
- **我要发布新版本到正式站 `cqu.xiaoweihua.cn`**：读 [DEPLOYMENT_AND_OPS.md](DEPLOYMENT_AND_OPS.md)
