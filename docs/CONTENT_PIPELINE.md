# 题库数据架构、审校机制与 CDN 同步流水线

## 1. 题库规模与专题结构

当前正式发布题库共 **1,042 道就绪题目**（单选题 875 道、多选题 167 道；另保留 555 道历史已下架题目记录以防 UUID 复用与历史考卷断链），按 [content/topics.json](../content/topics.json) 排序分为 14 个专题，且**每个专题内部已按考试重要度与高频程度从高到低排序**：

| 梯队 | 专题 ID | 专题名称 | 题量 | 抽题权重归属 |
| --- | --- | --- | --- | --- |
| 核心重点（8 个，701 题） | `t01` | 习近平新时代中国特色社会主义思想 | 72 | 90% 重点池 |
| 核心重点 | `t06` | 中国共产党历史 | 139 | 90% 重点池 |
| 核心重点 | `t07` | 中国共产党章程 | 118 | 90% 重点池 |
| 核心重点 | `t08` | 中国共产党纪律处分条例 | 104 | 90% 重点池 |
| 核心重点 | `t02` | 党的二十大精神 | 84 | 90% 重点池 |
| 核心重点 | `t03` | 党的二十届五中全会精神 | 58 | 90% 重点池 |
| 核心重点 | `t04` | 树立和践行正确政绩观学习教育 | 51 | 90% 重点池 |
| 核心重点 | `t10` | 发展党员程序与重庆大学工作要求 | 75 | 90% 重点池 |
| 其余拓展（6 个，341 题） | `t13` | 习近平党建思想 | 37 | 10% 其余池 |
| 其余拓展 | `t14` | 党的二十届四中全会精神 | 75 | 10% 其余池 |
| 其余拓展 | `t05` | 2026 年全国两会精神 | 94 | 10% 其余池 |
| 其余拓展 | `t11` | 《榜样 10》 | 23 | 10% 其余池 |
| 其余拓展 | `t09` | 中央八项规定及其精神 | 48 | 10% 其余池 |
| 其余拓展 | `t12` | 其他现行党内法规与组织生活 | 64 | 10% 其余池 |

> **重点专题配置同步点**：`src/features/study/practice-random.ts`（`focusTopicIds`）、`content/topics.json`（排序前 8 位）、`src/server/chat-ai-knowledge.ts`（题量与专题清单，由单元测试 `chat AI knowledge base question counts stay synchronized with content/questions.json` 自动校验，增减题目时必须同步更新！）。

## 2. 源文件与派生构建产物

| 路径 | 角色 | 说明 |
| --- | --- | --- |
| `content/topics.json` | 唯一数据源 | 14 个专题定义、考纲备注与顺序 |
| `content/questions.json` | 唯一数据源 | 全量题目（含 `ready` 与 `withdrawn`）、选项、答案、`explanation`、`distinction`、`evidence`、`reviews` |
| `content/question-order.json` | 顺序登记表 | 维护所有题目的 `bank_position`（默认拒绝意外重排；显式按考频重排时使用 `--reorder` 并在事务内自动迁移用户刷题书签）；新增题通过 `node scripts/content/release.mjs order` 登记至末尾 |
| `public/bank/manifest.json` | 构建产物（不手改） | 当前题库 `release` SHA-256 摘要、专题计数、各组 15 题分片列表与全局搜索目录路径 |
| `public/bank/pages/<sha256>.json` | 构建产物（不可变） | 按内容哈希命名的 15 题静态分片，CDN 长期缓存（`max-age=31536000, immutable`） |
| `public/bank/search/<sha256>.json` | 构建产物（不可变） | 供前端总题库离线/本地 NFKC 搜索使用的静态索引包 |

## 3. 题目不可变性、审校与下架规则（最高红线）

1. **双轮审校门禁**：每道 `state: "ready"` 的题目必须同时具备独立的事实审校（`fact`）与考法审校（`style`），且审校记录的 `revision` 必须严格等于当前题目内容的哈希 `content_revision`。
2. **禁止原地改题**：
   - 数据库触发器与 `scripts/content/sync.mjs` 均拒绝修改已发布题目的 `content_revision`；
   - **正确修题流程**：将旧题在 `content/questions.json` 中标记为 `state: "withdrawn"`（保留原内容与 UUID），生成**全新题目 UUID 与选项 UUID** 写入修订版题目，运行 `node scripts/content/release.mjs order` 追加顺序号。
3. **下架影响说明**：
   - 同步事务将旧题置为 `quarantined`，触发 `forget_retired_question()` 清除该题的活跃收藏与错题状态并自动对齐刷题书签；
   - 已提交模考快照（`exam_items`）与排行榜总作答数（`attempts`）不受影响；后续原卷重考会自动跳过已下架题目。

## 4. 解析展示与高价值「易混辨析」策略

- **无需改动题目 UUID 即可优化解析体验**：`ExplanationPanel`（`src/features/study/explanation-panel.tsx`）先通过纯函数 `cleanExplanationText` 去掉主文中与下方来源列表重复的官僚引文前缀（如「通知明确，」「按第十条，」「公报记载，」），再通过 `pickValuableDistractors`（`src/features/study/explanation-distractors.ts`）从错误选项的 `rationale` 中筛选高价值干扰项。
- **筛选原则**：
  - 彻底隐藏纯数字差错、配对互换、仅复述正确答案以及“此处原文使用……”“与题干无关”“不符合要求”“已超期”等无信息量废话；
  - 仅保留能教给学生另一个独立高频考点的干扰项（如其他会议定位、其他法条归属、易混历史地点/日期），单题通常上限 2 条（极简配对表最多 3 条），以简洁的「易混辨析」呈现。
- 未来新增题目（例如重庆大学校史、校训专题）编写解析时，请直接遵循该原则：`explanation` 直奔为什么选这个/这些；错误选项 `rationale` 只对真正值得记住的易混概念写清其真实对应含义。
- **字库覆盖提醒**：若新增题目包含 GB2312 一级常用汉字以外的生僻字，请在发布前检查 `assets/pdf-fonts/*.ttf` 是否覆盖全部字符；如有缺失，用 `fontTools` 从 `NotoSerifSC-VF.ttf` / `NotoSansSC-VF.ttf` 重新实例化（`wght=400/650/700`）并子集化更新这 3 份字库文件。

## 5. 题库发布与同步完整命令流

```bash
# 1. 新增或下架题目后更新顺序登记表
node scripts/content/release.mjs order

# 2. 本地结构、审校与质量门禁校验
npm run content:validate
npm run content:quality

# 3. 同步更新 src/server/chat-ai-knowledge.ts 中的题量统计并跑单元测试
npm test

# 4. 生成静态 CDN 分片并检查构建
npm run content:build

# 5. 事务试运行题库同步（不落库；如显式重排了 question-order.json，附加 --reorder）
npm run content:sync -- --release

# 6. 正式写入目标数据库（须确保环境变量指向目标库的 DATABASE_URL_UNPOOLED；重排时附加 --reorder）
npm run content:sync -- --release --apply

# 7. 提交并部署同一 Git 提交；部署后如需立即刷新公共缓存，调用 POST /api/internal/invalidate
```
