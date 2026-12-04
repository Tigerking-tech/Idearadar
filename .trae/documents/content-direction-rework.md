# IdeaRadar 内容粒度重构：从「功能点任务」到「产品方向」

## Context（为什么做）

用户以「找创业灵感的访客」视角看 `/try`，反馈**找不到任何灵感**。诊断（数据 + 实际渲染）确认病根不在 UI，而在内容粒度：

- 前端卡片标题 = `idea.headline`，而 `headline = brief.build`（[idea-core.mjs](file:///workspace/scripts/idea-core.mjs) 的 `deriveLegacy`）。
- LLM prompt 把 `build` 定义为「**one function**」，于是标题变成「Build a function that updates the Y-axis currency format」这类**函数级工程任务**，不是产品机会。
- 数据现状：60 条中仅 **12 条有 LLM 简报**（其余 48 条模板兜底）；85% 单条提及；约 38% 标题是原始疑问句；大量 2013–2019 老帖与纯 bug 报告；部分简报 jobStory 残缺（「…希望，以便。」未填完）。

目标：让卡片以**产品方向**呈现（为谁 + 解决什么痛点 + 做什么 + 为何现在），并通过质量门把琐碎/陈旧/纯 bug 内容诚实降级到线索池，主列表宁缺毋滥。用户**已确认可重跑 LLM**（有 token、接受调用费用）。

## 方案

### 1. 升级生成 prompt（产品方向级）
文件：[idea-core.mjs](file:///workspace/scripts/idea-core.mjs)（`IDEA_SYSTEM_PROMPT` / `IDEA_USER_PREFIX`，L159-183）
- 新增顶层 `direction:{zh,en}`：一行概括「为谁 + 什么痛点 + 做什么产品方向」，禁止照抄功能名或 `build`。
- `build` 重新定位为「最小可独立交付的工具/服务」（不再限定 one function），仍须单一、具体、非空泛平台。
- 保留全部「证据约束、不编造数字」规则；`whyNow` 无时间证据时如实留白。
- 新输出形状：`{items:[{k, persona, direction:{zh,en}, brief:{8 段}}]}`。

### 2. 标题派生改用 direction
文件：idea-core.mjs（`deriveLegacy`、`normalizeIdea`）、[idea.mjs](file:///workspace/scripts/idea.mjs)（`recoverBriefRecord` 与缓存二次归一化）
- `headline = direction`，**禁止回退到 build**。
- direction 双语皆缺 / 过短 / 复制 build → 整条回退 `templateIdea`；缺单语沿用模板补语。
- direction 清洗后持久化进 `Idea`，避免缓存二次归一化因缺字段反复调 LLM；`recoverBriefRecord` 同步恢复 direction。

### 3. 拒绝半成品 JTBD
文件：idea-core.mjs（`normalizeBrief`）
- 对清洗后的每种非空语言分别校验，拒绝「希望，以便。」「希望以便」、`wants to so that`、`so that` 后为空、`…/TBD/TODO` 等占位。
- 保留现有 build/jobStory、套话、编造数字闸门；不合格统一返回 null（fail-open 到模板）。

### 4. 质量门（不虚构评分，复用现有字段）
文件：idea-core.mjs（`tierOf`）、[signals.ts](file:///workspace/lib/signals.ts)（`tryParseLiveSignals` 过滤）
- 展示底线维持 `mentions>=1 && score>=20`。
- 机会级（进 Featured / 分组）额外要求：**非纯 bug**（只用 denoise 的 `product-bug` 判定，不用标题正则或 signals 猜测）+ **新鲜**（`lastSeen` 相对快照 `generatedAt` 在窗口内）+ 证据强度（`mentions>=2 || willingnessToPay || score>=阈值`）。
- **阈值平衡（重要）**：当前 score 最高仅 36、中位 26，`score>=40` 会一条不剩；`mentions>=2` 仅 9 条。因此初值取「新鲜窗口约 3 年 + (mentions>=2 || wtp || score>=30)」，**实现时先跑统计**，目标主列表 ≥8 条且不空洞，再微调；老帖/bug/单薄条一律降为 `lead`（不删除），进 RAW LEADS 池。
- 机会级门槛所需时间基准注入 `generatedAt`（不依赖墙钟），保证 SSR/客户端一致。

### 5. 前端结果卡标题同步
文件：[guest-scan.tsx](file:///workspace/components/marketing/guest-scan.tsx)
- Featured / 分组卡（L663、L712）已用 `headline`，自动获得新 direction。
- **结果卡（约 L966）仍直接用 build 当标题**，改为 `ideaText(idea,"headline",locale) || displayTitle(it)`；build 仅在完整简报详情里展示。
- `Idea` 类型加可选 `direction`；`validIdea/ideaText/hasBrief` 签名不变，`hasBrief` 可复用 JTBD 校验。

### 6. 版本与重跑
- `IDEA_VERSION: 3→4`（`ideaKey` 全部失效，机会级条目重新生成；lead 零请求走模板）。`CARD_VERSION` 保持 1（评分字段未变，卡片无需重建）。translate/denoise 缓存继续有效，仅 miss 产生成本。
- **不需要重新采集**（ingest 只在要扩充数据量时才在最前跑）。

## 重跑命令序列（对现有快照）
```bash
pnpm test:ingest                       # 改后先跑单测
export IDEARADAR_TRANSLATE_TOKEN='<有效token>'   # 执行时确认环境已具备，不在此写死
node scripts/translate.mjs             # 仅缓存 miss 调 LLM
IDEARADAR_DENOISE=1 node scripts/denoise.mjs
IDEARADAR_IDEA=1 node scripts/idea.mjs # v4 机会级条目调 LLM，产生主要成本
pnpm test:ingest && pnpm build
IDEARADAR_LIVE_FEED=1 pnpm dev          # 本地验收 /try 与 /zh/try
```

## 会破哪些测试及处理
- [idea.test.mjs](file:///workspace/scripts/idea.test.mjs)：给样例加 direction；把「headline 来自 build」的断言改为「来自 direction」；更新畸形 JSON 恢复样例；新增空 wants / 空 so-that / 占位符 / 单语言坏 JTBD 用例；新增新鲜度窗口与分数边界用例。
- [cards.test.mjs](file:///workspace/scripts/cards.test.mjs)：八维断言不受影响。

## 数量风险（必须知晓）
- 加严质量门后，主列表机会数会**下降**；重跑 LLM 只改善「留下的条」的标题与简报表达，**不增加机会数量**。
- 若统计后高质量机会过少（如 <5 条），主列表会显得单薄。此时**不放宽 JTBD、不虚构评分凑数**，而是如实呈现少量优质机会 + 充实的线索池。
- 若目标是「更多机会」，需另行**重新采集（ingest）** 扩大/更新原始抱怨池——属后续可选项，不在本次范围。

## 验证
1. `node --test scripts/*.test.mjs` 全绿。
2. 重跑后检查 `ideaSummary`（generated/cached/templated/leads/errors），抽查若干 direction 标题、JTBD 完整性、来源链接、中英双语；模板比例异常或有效机会过少则不发布该数据产物。
3. 本地 `IDEARADAR_LIVE_FEED=1` 打开 `/try`、`/zh/try`，确认是 live 而非 demo，卡片与结果详情均为产品方向标题。
4. 确认主列表未因过滤过严而触发 [feed.ts](file:///workspace/lib/feed.ts)「<3 条回退演示数据」。
5. 验收通过后重新部署到 Trae 站点（沿用既有 standalone 流程）。

## 执行前提
- 需要有效的 `IDEARADAR_TRANSLATE_TOKEN`（执行时确认环境已配置；不提交、不打印密钥）。
