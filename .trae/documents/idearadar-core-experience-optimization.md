# IdeaRadar 核心体验全面优化计划

## Context

用户反馈「打开后找不到灵感」。审查确认根因有三（用户已选定做 ①②，允许管线 LLM prompt 改动）：

1. **内容管线噪音**：denoise 的 KEEP 规则把 GitHub 仓库自身 bug（如「报表工具 Y 轴货币不更新」——修 bug 是该仓库维护者的事）也当成创业机会；51/60 条只有 1 次提及的弱线索也被 idea.mjs 强行编出 8 段简报（如「差旅报销面试包不包饭」→「build a UI toggle」），内容质量被稀释。
2. **/try 信息流平铺**：零输入首屏按 persona 分组、「今日一点子」取分组第一条（非最高分）、卡片只有 headline+step+mentions，最强信号（12 条）和弱线索（48 条）无差别呈现。

实测数据（60 条，2026-11-19 快照）：mentions≥2 共 9 条，score≥30 共 4 条，willingnessToPay 1 条，三者并集 = **12 条 opportunity / 48 条 lead**；item.score 最高 36（注意与 opportunityCard.total 最高 44 是两个字段，tier 用 item.score）；lastSeen 相对 generatedAt 有 23 条 ≤7 天（「NEW」标记必须相对 generatedAt，不能用 Date.now）。

## P0 数据管线

### 1. tier 分级 — `scripts/idea-core.mjs`
新增导出纯函数（管线与前端 `lib/signals.ts` 共用）：

```ts
export const TIER_MIN_MENTIONS = 2;
export const TIER_MIN_SCORE = 30;
export function tierOf(item: { mentions?: number; score?: number; willingnessToPay?: boolean }): "opportunity" | "lead"
```

规则：`mentions>=2 || score>=30 || willingnessToPay===true → opportunity`。注释注明「按 2026-11 快照校准（60 条→12/48），采集规模变化后复核」。

### 2. denoise 新增 product-bug 类别 — `scripts/denoise.mjs`
- `CODES` 加 `"product-bug"`；`SYSTEM_PROMPT` REJECT 列表加一条：属于某个具体既有产品/仓库的 bug 报告，修复义务在该项目维护者（示例即 Y 轴货币案例）。KEEP 边界补一句：跨工具流程摩擦、缺功能、有 workaround 的抱怨仍 KEEP，防误杀。
- 缓存版本：新增 `DENOISE_PROMPT_VERSION = 2`，写 verdict 带 `v`；命中检查加 `v.v === DENOISE_PROMPT_VERSION`，存量 60 条自动重判一轮（缓存键不变）。fail-open、0.4 驳回安全阀不动（GitHub 源仅 15/60，极端全杀 25% < 0.4）。

### 3. idea 按 tier 生成 — `scripts/idea.mjs`
- `generateIdeas` 先按 `tierOf` 分区：lead → `templateIdea()` 并覆写 `ideas[ideaKey]`（自愈存量 LLM 脏缓存），计 `stats.leads`；只有 opportunity 走现有缓存命中 + LLM 流程。
- **不 bump IDEA_VERSION**：opportunity prompt 未变，12 条已有简报零成本保留；lead 升级为 opportunity 时模板缓存自然 miss → 重新 LLM，行为正确。
- `main()` 给每条写 `item.tier`，`ideaSummary` 加 `leads` 字段。

### 4. 管线测试 — `scripts/idea.test.mjs` / `scripts/denoise.test.mjs`
新增：①tierOf 阈值边界；②generateIdeas 对 lead 零请求、`origin:"template"`、`brief:null`；③数据产物闸门：lead 全部 `brief===null` 且所有条目带 tier 字段；④denoise 缓存 verdict 版本不符 → 重新判定。现有测试保持全绿（stopIf 闸门用可选链，对 null brief 安全）。

## P1 前端信息流

### 5. 数据映射 — `lib/signals.ts`
- `RawOpportunity` 加 `willingnessToPay`、`lastSeen`；`Signal` 加 `tier`、`lastSeen: string|null`；`mapOpportunity` 调 `tierOf` 推导（演示数据同函数，无 tier 字段时向下兼容）。
- 新增导出：`topOpportunities(signals,n)`（先滤 tier 再复用 `topSignals` 赛道多样性）、`groupByNiche(signals,max,per)`（按 category 分组，组内按 score、组间按组内最高分）、`leadSignals(signals)`（lead 按 score 排序）、`isFresh(lastSeen, generatedAt)`（相对快照时间判 7 天）。
- 顺手修诚实显示问题：`trendFromBreakdown` 目前 score<30 一律 `peaked`（红 ▼），中位数 30 意味着半个 feed 显示「下滑」。无历史快照佐证时统一 `steady`，history 有数据再判升降。

### 6. 信息流重构 — `components/marketing/guest-scan.tsx`（样式追加到 `app/globals.css` 既有 rr-feed-* 体系）
零输入区从「persona 分组」改为三层：
1. **Featured「本周最强信号」**：`topOpportunities(signals,5)`，横卡 = headline + mentions + 来源 + score badge + `isFresh` 的 NEW chip + lastSeen 相对时间 + 既有 `Sparkline`；点击进详情（`runScan(..., forceLocal)`）。
2. **主题分组**：`groupByNiche(oppOnly, 6, 3)` 取代 `groupByPersona`，卡片沿用现有结构，顶部加 tier chip；`todayIdea` 改取全局最高分 opportunity。
3. **线索区**：`leadSignals` 紧凑行，诚实标注「单条提及、未验证，自行判断」，点击进既有「判断框架」空态，不展示硬编的 build。

交互新增：
- 收藏：`favs: Set<string>` + localStorage `rr_guest_favs_v1`（挂载时 lazy init，沿用组件既有模式），卡片 ★ 按钮 + 区块顶部「只看收藏」过滤开关。
- 「更多类似」：`runScan(s.category, …, { forceLocal: true })`。

### 7. 文案 — `lib/i18n.ts`（EN/ZH 双写，tryPage 命名空间）
`featuredKicker/featuredTitle/featuredText`、`newBadge`、`scoreLabel`、`lastSeenAgo`、`tierOpportunity/tierLead`、`leadKicker/leadTitle/leadText`、`favAdd/favRemove/favOnly`、`moreLikeThis`。/try 与 /zh/try 共用组件，页面文件无需改。

## 风险与回滚

- **部署即生效**：tier/分组/收藏由既有字段推导，不依赖新采集；lead 的旧 LLM 简报在下一轮 idea.mjs 跑完前仍显示（可接受过渡，或手动跑一次立即对齐）。
- **等下一轮采集**：denoise 新 prompt 首轮重判 60 条（约 12 个请求），剔除项进 `data/rejected.json` 留痕，误杀用 `scripts/curation.json` 翻案。
- **回滚**：数据产物由 workflow commit，`git revert` 即可；代码全部 additive。
- **红线**：`node --test scripts/*.test.mjs` 必须全绿再动前端。

## 验证

1. `node --test scripts/*.test.mjs` 全绿（含新增 tier/缓存版本测试）。
2. 本地有 token 时顺序跑 `node scripts/denoise.mjs && node scripts/idea.mjs`：确认 tier=12/48、Y 轴货币案例进 rejected.json、lead 全为 template+null brief、12 条 opportunity 缓存命中零新生成；再跑一次确认幂等（全缓存命中）。
3. `IDEARADAR_LIVE_FEED=1 pnpm dev`，双语检查 /try 与 /zh/try：Featured 按分排序、NEW chip（约 23 条）、lead 区诚实标注、收藏刷新保留、低分条不再显示红 ▼。
