# 前端架构、UI/UX 设计系统与状态管理指南

## 1. 技术选型与渲染架构

- **框架**：Next.js `16.4.6`（App Router + Turbopack）+ React `19.2.9` + TypeScript `5.9`
- **样式引擎**：UnoCSS `66.13.0`（`@unocss/postcss` + `presetWind3`），**无传统 `globals.css`**；所有设计令牌、暗黑主题、动效关键帧与组件快捷键均集中定义在 [src/config/theme.ts](../src/config/theme.ts) 与 [uno.config.ts](../uno.config.ts)，通过 `src/app/uno.css` 注入。
- **服务端首屏预取（Streaming Bootstrap）**：
  - [src/app/(study)/layout.tsx](../src/app/(study)/layout.tsx) 在服务端校验会话并将 `initialPreferences`、`initialStats`、`initialTopics` 以 Promise 形态下发给客户端 `<StudyShell>`，首页 `/` 同步下发首屏 15 题 `PracticeBootstrap`，避免客户端二次瀑布等待。
  - [src/app/service-worker.tsx](../src/app/service-worker.tsx) 注册 `/sw.js` 处理离线静态资源（`eqb-assets-2` / `eqb-avatars-1`）与 CDN 分片缓存（`eqb-public-1`），并**显式放行全部 `/api/*` 请求**（绝不拦截 PDF 下载或动态接口导航）。

## 2. 路由体系与页面切换保活（Keep-Alive）

### 2.1 双层路由设计
1. **五大学习主模块（Pathname 驱动）**：`/`（刷题）、`/exam`（模拟）、`/questions`（总题库）、`/wrong`（错题集）、`/favorites`（收藏夹）。
   - 模块间切换由 [StudyShell](../src/features/study/study-shell.tsx) 通过 `history.pushState` + 自定义 `cqu-study-path-change` 事件完成**零重载客户端切页**，顶部导航胶囊通过 `ResizeObserver` + `translate3d` 丝滑滑行。
   - **已访问模块 Keep-Alive 保活**：`StudyShell` 维护 `visitedRoutes`（首屏仅挂载 `initialServerPath`，首次切换至其他模块时懒加载并保持挂载，非当前页通过 `hidden` + `inert` 隐藏）。
     - 切出再切回**刷题** → 当题已作答反馈、多选未提交勾选、解析展开态与滚动位置 **0ms 无损保留**；`cardKey` 绑定稳定的 `question.id`（不依赖列表序号 `index`），在其他页移出其他错题/收藏时也不会重置当前题卡状态；
     - 切出再切回**总题库 / 错题集 / 收藏夹** → 每题独立的答案显隐与解析展开态、筛选/分页与滚动位置 **0ms 无损保留**，不重播卡片进场动画；`总题库` 的 `已做 / 未做` 视图订阅独立 `revisions.progress`（刷题/模考后切回自动刷新，同时不打断刷题页的 `只刷未做` 序列）；
     - 切出再切回**模拟考试** → 正在作答的考卷、已加载的试卷结果、结果筛选与展开解析无损保留；切出 `/exam` 时草稿自动触发一次云端同步；后台隐藏态 `ExamTimer` 自动暂停 DOM 刷新，切回即刻按 `startedAt` 显示精确耗时；
     - 隐藏面板的快捷键由 [useQuestionShortcuts](../src/features/study/use-question-shortcuts.ts) 通过 `view.closest('[hidden],[inert]')` 自动屏蔽，不会串扰当前页；
     - 账号切换时，`StudyLayout` 以 `<StudyShell key={auth.user.id}>` 强制整体重建，杜绝跨账号状态残留。
2. **社区与工具浮层（Hash 驱动）**：`#chat`、`#leaderboard`、`#feedback`、`#sponsor`、`#author-chat`（含 `#author-chat/<threadId>`）。
   - 打开全屏浮层（聊天、排行榜、反馈）时，`StudyShell` 写入 `data-study-panel` 锁定底层滚动并借助 `window.visualViewport` 动态同步 `--panel-height` / `--panel-top`，完美适配 iOS/Android 软键盘弹出。
   - 底层学习页保持挂载，关闭浮层瞬间回到原位。
3. **独立路由**：`/login`、`/account`（账号管理与登出）、`/share`。

## 3. 状态持久化、缓存与切换隔离矩阵

| 状态类别 | 存储介质 | 键名 / 隔离方式 | 同步策略与边界保护 |
| --- | --- | --- | --- |
| 用户偏好（主题、刷题模式/专题/种子、只刷未做、各列表筛选与页码、模考视图） | `localStorage` + DB `study_preferences` | `cqu-account-preferences:${userId}` | 4s 防抖批量 PUT `/api/me/preferences`；失焦、`pagehide` 及**组件卸载时强制 `keepalive` 刷新**，防止跳转 `/account` 丢偏好 |
| 刷题未同步作答队列 | `localStorage` | `cqu-study-attempt:${userId}:${eventId}` | 满 5 题或 5s 批量 POST `/api/attempts/batch`；单调累加 `pendingCounts` 保证 `正确 M/N` 零闪烁；断网保留并在联网/卸载时 `keepalive` 补发 |
| 刷题滚动历史（50 步回溯） | `localStorage` | `cqu-practice-history:${userId}:${scope}` | 保留跳题/已做轨迹，确保开启 `只刷未做` 时仍可点「上一题」回看 |
| 页面滚动位置 | 内存 Map + `localStorage` | `cqu-study-scroll:${userId}:${view}` | `useAccountStudyScroll` 在切页/开浮层前先同步 `capture()` 锁定当前位置，并在 `useLayoutEffect` 阶段绘制前零闪跳恢复；路由切换/浮层打开瞬间的高度坍缩滚动事件一律忽略，绝不覆盖旧页位置；切换总题库筛选条件时主动回顶 |
| 表单草稿（聊天输入、外发队列、反馈草稿、登录流） | `sessionStorage`（`useTabDraft`） | 按 `userId` + `scope` 隔离 | 仅在当前标签页保留，防刷新丢失且不跨标签污染 |
| 公开题库与解析 | 内存 + 浏览器 HTTP 缓存 | 按 `content_release.digest` 校验 | `/bank/manifest.json` 摘要与 `/api/public/bank-release` 一致时全走不可变 CDN 分片与本地搜索目录，切页和总题库搜索零 DB 请求 |
| 个人题态（收藏/已做/错题/次数） | `StudySession.knownStates` + `stateReads` Map | 90s TTL，随用户销毁 | 批量 `/api/me/question-state`（上限 100 题/批）；模考作答整卷一次合批拉取，切题零网络请求 |
| 群聊 / 排行榜跨页预热缓存 | 模块级单例（`shared-chat-cache.ts`、`shared-leaderboard-cache.ts`） | 严格校验 `userId`；登出与改名/新 `@`/新公告主动失效，已跳转的 `@` 提醒同步从缓存剔除 | 悬停/聚焦入口提前预热头像与数据，点开秒出且不重复弹出已读 `@` 提醒 |

## 4. UI/UX 设计系统与组件规范

### 4.1 语义色彩令牌（`src/config/theme.ts`）
全站禁止硬编码十六进制色值，所有颜色通过 CSS 变量自动适配浅色 / 深色（`[data-theme="dark"]`）与系统偏好：
- **表面层级**：`bg-canvas`（画布）→ `bg-surface`（卡片/控件底）→ `bg-surface-hover`（悬停）→ `bg-surface-badge`
- **文字层级**：`text-ink-primary`（主标题与加粗黑字 `#111318` / `#F3F4F6`）→ `text-ink-body`（正文）→ `text-ink-secondary`（次要说明）→ `text-ink-muted`（辅助元信息）
- **状态语义**：`selected-*`（交互选中/AI 蓝气泡）、`correct-*`（正确绿）、`wrong-*`（错误红/未读红点）、`missed-*`（漏选/标记/新公告琥珀色）、`cta` / `cta-ink`（主操作与作者/自己聊天气泡反转高对比）

### 4.2 动效体系与无障碍
- **缓动曲线**：`ease-silk`（`cubic-bezier(0.16, 1, 0.3, 1)` 顺滑进出）、`ease-spring`（微触觉反馈）、`ease-bounce`（徽章/收藏弹跳）。
- **核心动效类**：`tactile`（按下 `active:scale-97`）、`animate-view-enter`、`animate-slide-next` / `animate-slide-prev`、`animate-option-in stagger-0..6`、`animate-pop-correct`、`animate-shake-wrong`、`animate-mention-highlight`（`@` 跳转脉冲高亮 2.2s）。
- **无障碍兜底**：全局支持 `@media (prefers-reduced-motion: reduce)`；全站 `<dialog>` 使用原生 `showModal()`、`backdrop:bg-scrim`、`Escape` 关闭与焦点回溯；所有未读红点配 `aria-describedby` 与 `sr-only` 语义文案。

### 4.3 基础原子组件（`src/components/ui/`）
- `Button` / `ActionLink`：统一 `surface`、`cta`、`ghost`、`selected`、`icon` 五种变体与尺寸。
- `CollapsePanel`：基于 CSS Grid `grid-template-rows: 0fr -> 1fr` + `.collapse-inner { overflow: hidden; min-height: 0 }` 实现无高度硬编码的丝滑折叠动画，折叠时同步设置 `aria-hidden` 与 `inert`（已用于总题库、错题集、收藏夹、刷题解析、模考结果）。
- `BottomDrawer`：移动端底部手势抽屉（答题卡、刷题设置、学习概览、头像裁剪），自动适配安全区 `env(safe-area-inset-bottom)`。
- `OptionCard`：6 态选项卡片矩阵（`idle` / `selected` / `correct` / `wrong` / `missed` / `muted`）。
- `TopicPicker`（`src/features/study/controls.tsx`）：桌面端下拉与移动端专题抽屉均按「重点专题 / 其他专题」分组标题 + 极简分割线展示（避免重复行内胶囊标签造成视觉杂乱）。
- 聊天区顶栏与公告弹窗（`src/features/chat/chat-page.tsx`、`announcement-format.ts`）：移动端顶栏使用 `flex-nowrap` 与紧凑尺寸，确保返回键、聊天区标题、公告按钮、头像、昵称、修改昵称与换照片按钮严格在一行内展示；公告正文经 `parseAnnouncementBlocks` 解析为语义化段落与 `<ul class="list-disc"><li>` 无序圆点列表，并支持 `**关键词**` 纯黑加粗。
- 移动端 PDF 就绪弹窗（`src/features/study/print-pdf.ts`）：纯单色极简三按钮浮层（`PDF 已生成`：`转发到微信 / QQ / 其他应用`、`保存到手机`、`关闭`），无括号题量页数与冗余引导文；桌面端直接触发浏览器原生存档，不弹窗、不预览。

## 5. 前端开发避坑清单

1. **UnoCSS 静态扫描器陷阱（极其重要）**：
   - 严禁写出 `` `collapse-inner${extra ? ` ${extra}` : ''}` `` 或 `` `tabular-nums${cls}` ``，因为 UnoCSS 会把紧贴 `${` 的类名整体当成一个未知 token 丢弃，导致该 CSS 规则完全缺失。
   - **正确写法**：始终使用 `['collapse-inner', extra].filter(Boolean).join(' ')` 或确保静态类名与 `${` 之间有明确空格。
2. **React 19 ESLint 规则（`react-hooks/set-state-in-effect`）**：
   - 严禁在 `useEffect` 同步首行直接 `setLoading(true)`；优先推导加载态，仅在异步回调中 `setState`。
3. **跨浏览器兼容（`src/browser-compat.ts`）**：
   - 老版本 Safari/WebView 可能缺少 `AbortSignal.timeout`、`crypto.randomUUID`、`Array.prototype.findLast`、`Object.hasOwn`，请统一使用 `src/browser-compat.ts` 导出的 `withTimeoutSignal`、`createUuid`、`findLastItem`、`lastItem`、`hasOwnKey`。
4. **避免列表页 N+1 请求**：
   - `ExamTaking` 整卷题目状态已在顶层通过一次 `useQuestionStates` 批量拉取；
   - `总题库` 附带状态筛选走 `/api/me/questions` 时在 `libraryPath` 自动附加 `practice: true` 一次带回解析，严禁让 20–50 个 `QuestionRow` 各自独立并发请求解析接口。
5. **永久产品态文案规范**：
   - 界面固定文案应始终面向未来长期运行的站点本身编写，不写「本版本上线后」「本次更新」「提交即入库」等带版本号、上线时间或实现原理的临时括号备注，避免长期运行后给用户和管理员造成困惑。
6. **Service Worker 静态资源缓存更新与 `/api/` 放行**：
   - 若替换同名静态图标或头像文件（如 AI 头像），需同步递增 `public/sw.js` 中的 `assetCacheName`（当前为 `eqb-assets-2`）以清理客户端旧缓存；
   - 严禁在 `public/sw.js` 的 `request.mode === 'navigate'` 分支中拦截 `/api/*`，否则会破坏移动端 PDF 下载与外部浏览器交接。
