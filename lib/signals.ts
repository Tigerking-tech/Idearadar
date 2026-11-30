/**
 * 统一的「需求信号」数据层（Signal data layer）
 *
 * 设计目标：把"数据源"和"页面渲染"解耦。页面只认识 `Signal`，
 * 不管是演示数据还是真实采集管线输出，都先映射成 `Signal` 再交给 UI。
 *
 * 这样接好 GitHub Actions 实时采集后，只需把 `IDEARADAR_LIVE_FEED` 打开，
 * 同一个发现流 UI 就会从演示数据平滑切换到真实信号——这就是"预留的真实接口位"。
 */

import { GUEST_ITEMS_EN, GUEST_ITEMS_ZH } from "./guest-scan-data";
import { classifyTrend, localizeSignalLabels } from "../scripts/ingest-lib.mjs";
import { templateIdea as buildTemplateIdea, personaOf, tierOf } from "../scripts/idea-core.mjs";

export type TrendKind = "rising" | "steady" | "peaked";

/** 类目字典：演示数据用固定中英标签；实时数据用采集到的 nicheLabel。 */
const CATEGORY_EN: Record<string, string> = {
  crm: "CRM & Sales",
  invoice: "Finance & Billing",
  support: "Customer Support",
  booking: "Scheduling",
  checkout: "E-commerce",
  email: "Email & Inbox",
  project: "Project Management",
  password: "Security",
  form: "Forms & Surveys",
  analytics: "Analytics",
  knowledge: "Knowledge Base",
  ci: "Developer Tools",
};
const CATEGORY_ZH: Record<string, string> = {
  crm: "CRM 与销售",
  invoice: "财务与账单",
  support: "客户支持",
  booking: "预约排期",
  checkout: "电商",
  email: "邮件与收件箱",
  project: "项目管理",
  password: "安全",
  form: "表单与问卷",
  analytics: "数据分析",
  knowledge: "知识库",
  ci: "开发者工具",
};

export const SOURCE_LABELS: Record<string, string> = {
  hn: "Hacker News",
  so: "Stack Exchange",
  github: "GitHub Issues",
  rss: "RSS",
  firstParty: "First-party",
  reddit: "Reddit",
  consumerQa: "Everyday Q&A",
};

/** 真实采集的 nicheLabel 是英文配置；中文页本地化为中文类目，避免中文页混入英文句子。 */
const NICHE_LABEL_ZH: Record<string, string> = {
  "solo-crm": "独立创业者 CRM",
  "invoice-export": "发票与报销导出",
  "support-transcripts": "客服记录导出",
  scheduling: "预约排期",
  // 治本新增的普通人赛道：中文页不再回退到英文长 nicheLabel。
  "everyday-money": "记账、订阅与报销",
  "pet-and-home-care": "宠物与家庭照护",
  "local-service-booking": "本地服务预约",
  "personal-admin": "个人事务整理",
  "dev-workflow": "开发者工作流",
};
/** 平台专有名词保留英文品牌；描述性来源名在中文页本地化，避免半中文半英文。 */
const SOURCE_LABELS_ZH: Record<string, string> = {
  hn: "Hacker News", so: "Stack Exchange", github: "GitHub Issues",
  rss: "RSS", firstParty: "自有数据", reddit: "Reddit", consumerQa: "日常问答",
};

function categoryFor(rawNicheId: string | undefined, fallback: string, locale: "en" | "zh"): string {
  if (locale === "zh" && rawNicheId && NICHE_LABEL_ZH[rawNicheId]) return NICHE_LABEL_ZH[rawNicheId];
  return fallback;
}

/**
 * P0-3 结构化机会卡：与 scripts/cards.mjs 的 buildCard 输出一一对应。
 * dimensions 前 5 维是 0–10 数值，后 3 维为 null（未评估，绝不伪造）。
 * audience / validation / riskFlags 都是枚举 code，由 i18n 本地化，语言无关。
 */
export type OpportunityCard = {
  version: number;
  dimensions: {
    demand: number; urgency: number; feasibility: number; monetization: number;
    confidence: number; competition: number | null; marketSize: number | null; retention: number | null;
  };
  evaluatedDimensions: number;
  totalDimensions: number;
  total: number;
  audience: string;
  validation: string;
  riskFlags: string[];
  insight?: { zh?: string; en?: string };
};

/** P1 外部搜索热度：与内部 trend 分口径，独立标注。 */
export type ExternalHeat = {
  status: "ok" | "unavailable";
  matched: boolean;
  term: string | null;
  traffic: number | null;
};

/** 供给侧参考：公开验证项目库里与方向真实匹配的少量项目（不含编造的胜率/增速）。 */
export type SupplyMatch = { name: string; url: string; category: string | null; matchedTerm: string };
export type SupplySignal = {
  matched: boolean;
  count: number;
  projects: SupplyMatch[];
  /** 本次公开快照的去重项目总数（诚实样本口径）。 */
  sampleSize: number;
};

/**
 * v3「可决策机会简报」：8 段双语，把一条真实抱怨拆成
 * 场景(JTBD) → 痛点 → 现在的凑合办法 → 第一性原理本质障碍 →
 * 最小可造之物 → 最便宜证伪动作 → 停止条件 → 为何现在。
 * 每段语言无关（zh/en 双字段），脚本 scripts/idea.mjs 生成。
 */
export type BriefField =
  | "jobStory" | "pain" | "workaround" | "rootObstacle"
  | "build" | "test" | "stopIf" | "whyNow";

export type Brief = Record<BriefField, { zh: string; en: string }>;

/**
 * 「一句话机会」：v3 起 headline/who/why/step 从简报派生（首页 feed / 今日点子 /
 * 同类线索等既有调用点无需改动即获得实质内容）。brief 为结构化 8 段；
 * origin 区分 LLM 产出还是确定性模板降级（模板 brief=null，前端诚实标注）。
 */
export type Idea = {
  version: number;
  origin: "llm" | "template";
  persona: string;
  /** v3 结构化机会简报；模板 / 旧格式降级为 null。 */
  brief?: Brief | null;
  headline: { zh: string; en: string };
  who: { zh: string; en: string };
  why: { zh: string; en: string };
  step: { zh: string; en: string };
};

export type Signal = {
  id: string;
  title: string;
  /**
   * 机会分级：opportunity = 已交叉验证（多源提及/高分/付费意愿），配完整简报；
   * lead = 单条提及、未验证，只展示证据层并诚实标注。与采集端 tierOf 同一规则。
   */
  tier: "opportunity" | "lead";
  /** 0–100 证据分 / 信号强度 */
  score: number;
  /** 提及次数（真实采集）或近似计数（演示） */
  mentions: number;
  /** 最后一次在来源中被看到的日期（ISO）。NEW 判定相对快照 generatedAt，不用今天。 */
  lastSeen?: string | null;
  sources: string[];
  /** 已本地化的类目标签 */
  category: string;
  trend: TrendKind;
  /** 迷你曲线：0–1 归一化的 12 个点，用于 sparkline */
  spark: number[];
  /** 逐字原话 / 证据摘要（中文页可能是 AI 译文） */
  quote: string;
  /** 竞品空白 / 值得构建的机会 */
  gap: string;
  /** 英文原文，供「查看原文」切换；演示数据下与 title/quote 相同 */
  titleOriginal: string;
  quoteOriginal: string;
  /** 当前展示是否为 AI 译文（决定是否显示翻译标注与切换按钮） */
  translated: boolean;
  /** 原始讨论链接：真实采集来自 evidence[].url，实时检索来自 r.url，演示数据为 null。
   *  前端据此渲染「查看原始讨论 ↗」，兑现「每条都能点回来源」，不拿来源名冒充链接。 */
  sourceUrl?: string | null;
  /** 实时检索的 AI 归纳短标题（如「填报压力」）。只作补充并明确标注，
   *  绝不冒充真实标题或逐字原话；真实标题始终在 titleOriginal。 */
  summaryTitle?: string | null;
  /** 结构化机会卡（仅真实采集数据带；演示/实时检索结果无卡） */
  card?: OpportunityCard | null;
  /** 外部搜索热度（仅真实采集数据带，按 niche 关联） */
  externalHeat?: ExternalHeat | null;
  /** 供给侧参考（公开验证项目库的真实匹配；未取到/未匹配为 null） */
  supply?: SupplySignal | null;
  /** L1 一句话机会（采集端 LLM 或确定性模板生成） */
  idea?: Idea | null;
  /** 原始 niche id，用于关联外部热度等按赛道组织的数据 */
  nicheId?: string;
};

/** 只有真正含汉字的字符串才算有效译文，避免把英文/空串当译文缓存下来。 */
function hasZhText(s: unknown): s is string {
  return typeof s === "string" && /[\u3400-\u9fff]/.test(s);
}

/** 由字符串派生稳定的伪随机种子，保证同一 id 的曲线每次一致。 */
function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 由 seed 生成曲线，形状随趋势明显区分：rising 陡升、steady 近水平、peaked 先升后降。 */
function sparkForTrend(id: string, trend: TrendKind, n = 12): number[] {
  const seed = hashSeed(id);
  const rnd = mulberry32(seed);
  const jitter = () => (rnd() - 0.5) * 0.06;
  const clamp = (x: number) => Number(Math.max(0.05, Math.min(0.98, x)).toFixed(3));
  const out: number[] = [];
  if (trend === "rising") {
    let v = 0.12;
    for (let i = 0; i < n; i++) {
      v += 0.07 + rnd() * 0.03;
      out.push(clamp(v + jitter()));
    }
  } else if (trend === "peaked") {
    const peakAt = 0.42 + (seed % 20) / 100; // 让峰值位置略有差异
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const hump = Math.exp(-Math.pow((t - peakAt) / 0.22, 2));
      out.push(clamp(0.16 + hump * 0.78 + jitter()));
    }
  } else {
    let v = 0.5;
    for (let i = 0; i < n; i++) {
      v += (rnd() - 0.5) * 0.05;
      out.push(clamp(v));
    }
  }
  return out;
}

function trendFromScore(score: number): TrendKind {
  if (score >= 84) return "rising";
  if (score >= 68) return "steady";
  return "peaked";
}

/* ----------------------- 多时间点趋势（真实时序） ----------------------- */

/** 由采集管线累积的 history.json：每次运行一个按 niche 聚合的快照。 */
export type SignalHistory = {
  schemaVersion?: number;
  seeded?: boolean;
  maxSnapshots?: number;
  /** B2：召回口径版本（2=相关度召回）。序列里版本不一致意味着趋势存在口径断点。 */
  methodVersion?: number;
  snapshots: {
    t: string;
    byNiche: Record<string, { score: number; mentions: number; items: number }>;
    methodVersion?: number;
  }[];
};

/**
 * 基于某 niche 的历史序列判断趋势（取代单快照的 recency/frequency 瞎猜）：
 * - 历史不足 3 个快照 → "steady"（样本不足，诚实标注为平稳，不谎报上升）
 * - 近期提及量相对其历史峰值回落 ≥15% → "peaked"（已过峰）
 * - 近期提及量相对窗口起点上升 ≥15% → "rising"
 * - 其余 → "steady"
 * 主信号用「提及量」而非分数：提及量是需求强度更直接的代理，分数更多反映信号质量。
 */
export function nicheSeries(nicheId: string, history: SignalHistory | null): { score: number; mentions: number }[] {
  if (!history || !Array.isArray(history.snapshots)) return [];
  return history.snapshots
    .map((s) => s.byNiche?.[nicheId])
    .filter((x): x is { score: number; mentions: number; items: number } => Boolean(x))
    .map((x) => ({ score: x.score, mentions: x.mentions }));
}

/** 判定逻辑复用采集库的 classifyTrend（单一真源，可被 node --test 覆盖）。 */
export function trendForNiche(nicheId: string, history: SignalHistory | null): TrendKind {
  return classifyTrend(nicheSeries(nicheId, history)) as TrendKind;
}

/**
 * sparkline 直接画该 niche 的真实历史提及量序列（与趋势芯片同源，曲线不说谎）。
 * 无足够历史时返回 null，调用方回退到按趋势形状生成的曲线。
 */
export function sparkFromHistory(nicheId: string, history: SignalHistory | null): number[] | null {
  if (!history || !Array.isArray(history.snapshots) || history.snapshots.length < 3) return null;
  const series = nicheSeries(nicheId, history).slice(-12).map((s) => s.mentions);
  if (series.length < 3) return null;
  const max = Math.max(...series);
  const min = Math.min(...series);
  const span = max - min || 1;
  return series.map((v) => Number((0.12 + ((v - min) / span) * 0.8).toFixed(3)));
}

/** 单快照兜底（仅用于没有 nicheId 的条目）：沿用原 recency/frequency 启发式。 */
function trendFromBreakdown(score: number, b: RawOpportunity["breakdown"]): TrendKind {
  const bd = b ?? {};
  // 没有历史时序佐证时，低分只能说明信号弱，不能谎称「已过峰」—— peaked
  // 是趋势结论，只能来自真实历史序列（classifyTrend）。单快照一律诚实标 steady，
  // 否则低分条目全被盖上红色 ▼ 已见顶，用户误以为「这些方向都不行了」。
  if (norm(bd.recency) >= 0.5 && norm(bd.frequency) >= 0.1) return "rising";
  return "steady";
}

/* ----------------------------- 演示数据映射 ----------------------------- */

/** 演示条目 id → 人群 code（演示数据无 nicheId，给模板一个像样的人群）。 */
const DEMO_PERSONA: Record<string, string> = {
  crm: "solo-founder", invoice: "bookkeeper", support: "support-team",
  booking: "scheduler", project: "solo-founder", password: "home-organizer",
  email: "home-organizer", form: "solo-founder", analytics: "indie-dev",
  knowledge: "home-organizer", checkout: "service-owner", ci: "indie-dev",
};
function demoSignals(locale: "en" | "zh"): Signal[] {
  const items = locale === "zh" ? GUEST_ITEMS_ZH : GUEST_ITEMS_EN;
  const catMap = locale === "zh" ? CATEGORY_ZH : CATEGORY_EN;
  return items.map((it) => {
    const tpl = buildTemplateIdea({
      id: it.id,
      titleZh: locale === "zh" ? it.title : "",
      title: it.title,
      signals: ["manual"],
    });
    // 演示条目的人群以 DEMO_PERSONA 为准（NICHE_PERSONA 不含这些短 id）。
    const idea = DEMO_PERSONA[it.id] ? { ...tpl, persona: DEMO_PERSONA[it.id] } : tpl;
    return {
      id: it.id,
      title: it.title,
      // 演示数据是策展过的样本，全部按机会级展示（带完整模板简报）。
      tier: "opportunity",
      lastSeen: null,
      score: it.score,
      mentions: it.mentions,
      sources: it.sources,
      category: catMap[it.id] ?? (locale === "zh" ? "其他" : "Other"),
      trend: trendFromScore(it.score),
      spark: sparkForTrend(it.id, trendFromScore(it.score)),
      quote: it.quote,
      gap: it.gap,
      titleOriginal: it.title,
      quoteOriginal: it.quote,
      translated: false,
      sourceUrl: null,
      nicheId: it.id,
      idea,
    } satisfies Signal;
  });
}

/* ----------------------------- 实时数据映射 ----------------------------- */

type RawOpportunity = {
  id?: string;
  nicheId?: string;
  nicheLabel?: string;
  title?: string;
  score?: number;
  mentions?: number;
  sources?: string[];
  breakdown?: { frequency?: number; intensity?: number; recency?: number; corroboration?: number; willingnessToPay?: number };
  evidence?: { excerpt?: string; url?: string; source?: string }[];
  signals?: string[];
  /** 采集端翻译步骤写入的简体中文字段（方案 B）。缺失时中文页回退英文原文。 */
  titleZh?: string;
  quoteZh?: string;
  translationKey?: string;
  /** P0-3 采集端 attachCards 写入的结构化机会卡 */
  opportunityCard?: OpportunityCard;
  /** L1 采集端 idea.mjs 写入的一句话机会（缺失时前端用模板兜底） */
  idea?: Idea;
  /** 采集端 idea.mjs 写入的分级（缺失时前端用同一规则 tierOf 重算） */
  tier?: "opportunity" | "lead";
  /** 原话里出现付费意愿信号（分级直通证据之一） */
  willingnessToPay?: boolean;
  /** 最后一次在来源中被看到的日期（ISO），NEW 判定用 */
  lastSeen?: string;
};

/** 外部热度产物（scripts/external-heat.mjs 写），按 niche id 索引。 */
export type ExternalHeatDoc = {
  schemaVersion?: number;
  generatedAt?: string;
  source?: string;
  status?: "ok" | "unavailable";
  byNiche?: Record<string, { matched: boolean; term: string | null; traffic: number | null }>;
};

/** 供给侧参考产物（scripts/supply.mjs 写），按 niche id 索引。 */
export type SupplyDoc = {
  schemaVersion?: number;
  generatedAt?: string;
  source?: string;
  status?: "ok" | "unavailable";
  sampleSize?: number;
  byNiche?: Record<string, SupplySignal>;
};

function norm(n: number | undefined, max = 20): number {
  const x = Number(n ?? 0);
  return Math.max(0, Math.min(1, x / max));
}

function mapOpportunity(raw: RawOpportunity, history: SignalHistory | null, locale: "en" | "zh", heatDoc: ExternalHeatDoc | null = null, supplyDoc: SupplyDoc | null = null): Signal | null {
  const id = raw.id ?? raw.title ?? "";
  if (!id || typeof raw.title !== "string" || raw.title.length < 6) return null;
  const b = raw.breakdown ?? {};
  const score = typeof raw.score === "number" ? raw.score : 0;
  const sources = Array.isArray(raw.sources)
    ? raw.sources.map((s) => (locale === "zh" ? SOURCE_LABELS_ZH[s] ?? SOURCE_LABELS[s] ?? s : SOURCE_LABELS[s] ?? s))
    : [];
  const evidence = Array.isArray(raw.evidence) ? raw.evidence : [];
  const quoteEn = evidence[0]?.excerpt?.trim() || raw.title;
  const titleEn = raw.title.replace(/\s*…\s*$/, "").slice(0, 160);
  // 内容层本地化：优先取采集端写好的中文字段；缺失/无效时诚实回退英文，
  // 并始终带上英文原文，供「查看原文」切换（证据链必须可回溯）。
  const titleZh = hasZhText(raw.titleZh) ? raw.titleZh.trim().slice(0, 200) : null;
  const quoteZh = hasZhText(raw.quoteZh) ? raw.quoteZh.trim().slice(0, 400) : null;
  const useZh = locale === "zh" && Boolean(titleZh || quoteZh);
  // signals 是固定枚举标签，用词典中文化即可，不交给翻译模型、不依赖网络。
  const signalLabels =
    Array.isArray(raw.signals) && raw.signals.length
      ? locale === "zh"
        ? localizeSignalLabels(raw.signals)
        : raw.signals
      : [];
  // 无信号标签时中文页不再回退英文 nicheLabel（会在「识别到的信号」里露出英文长句）。
  const gap = signalLabels.length
    ? signalLabels.join("；")
    : locale === "zh"
      ? (NICHE_LABEL_ZH[raw.nicheId || ""] || "来自公开讨论，暂未识别出明确信号类型。")
      : raw.nicheLabel || "Existing tools keep falling short here — nobody has fully solved it yet.";
  // 趋势：优先基于该 niche 的历史时序（多快照）；无 niche / 无历史时退回单快照启发式。
  const trend: TrendKind = raw.nicheId
    ? trendForNiche(raw.nicheId, history)
    : trendFromBreakdown(score, b);
  // sparkline 优先画真实历史序列，无历史时按趋势形状生成（保证曲线语义与芯片一致）。
  const spark = (raw.nicheId ? sparkFromHistory(raw.nicheId, history) : null) ?? sparkForTrend(id, trend);
  // 外部热度：外部产物不可用时不挂载（前端不显示），可用时按赛道命中情况标注。
  const nicheHeat = heatDoc && heatDoc.status === "ok" && raw.nicheId
    ? heatDoc.byNiche?.[raw.nicheId]
    : undefined;
  const externalHeat: ExternalHeat | null = nicheHeat
    ? { status: "ok", matched: Boolean(nicheHeat.matched), term: nicheHeat.term ?? null, traffic: nicheHeat.traffic ?? null }
    : null;
  // 供给侧参考：可选增强，缺失/损坏时传 null，前端不显示，绝不回退到假项目。
  const nicheSupply = supplyDoc && supplyDoc.status === "ok" && raw.nicheId
    ? supplyDoc.byNiche?.[raw.nicheId]
    : undefined;
  const supply: SupplySignal | null = nicheSupply
    ? {
        matched: Boolean(nicheSupply.matched),
        count: Number(nicheSupply.count) || (nicheSupply.projects?.length ?? 0),
        projects: Array.isArray(nicheSupply.projects) ? nicheSupply.projects : [],
        sampleSize: Number(supplyDoc?.sampleSize) || 0,
      }
    : null;
  // 分级：采集端已写入则沿用，缺失时用同一套规则本地重算（单一真源在 idea-core）。
  const tier = raw.tier === "opportunity" || raw.tier === "lead" ? raw.tier : tierOf(raw);
  return {
    id,
    title: useZh && titleZh ? titleZh : titleEn,
    titleOriginal: titleEn,
    tier,
    lastSeen: typeof raw.lastSeen === "string" && raw.lastSeen ? raw.lastSeen : null,
    score,
    mentions: typeof raw.mentions === "number" ? raw.mentions : 0,
    sources,
    category: categoryFor(raw.nicheId, raw.nicheLabel || (sources[0] ?? "Signal"), locale),
    trend,
    spark,
    quote: useZh && quoteZh ? quoteZh : quoteEn,
    quoteOriginal: quoteEn,
    gap,
    translated: useZh,
    sourceUrl: evidence.find((e) => typeof e?.url === "string" && /^https?:\/\//.test(e.url))?.url ?? null,
    card: raw.opportunityCard ?? null,
    externalHeat,
    supply,
    // L1 一句话机会：优先用采集端 LLM 产出；缺失/版本旧/结构不全时用确定性模板兜底，
    // 保证任何数据来源（实时采集/本地/演示）前端都能显示一句可读机会，绝不空白。
    // LLM 偶尔把 persona 判成 general：以赛道映射为准对齐，避免首页出现空泛分组。
    idea: withPersona(validIdea(raw.idea) ? raw.idea! : buildTemplateIdea(raw), raw),
    nicheId: raw.nicheId,
  };
}

function validIdea(v: unknown): v is Idea {
  if (!v || typeof v !== "object") return false;
  const x = v as Idea;
  return typeof x.headline?.zh === "string" && x.headline.zh.length > 0
    && typeof x.headline?.en === "string" && x.headline.en.length > 0;
}
/** 模板兜底时把 persona 对齐到赛道映射（模板已用 nicheId，这里保证一致）。 */
function withPersona(idea: Idea, raw: RawOpportunity): Idea {
  return idea.persona === "general" ? { ...idea, persona: personaOf(raw) } : idea;
}

/** 健壮性：任何解析异常都返回 null，让调用方安全回退到演示数据。 */
export function tryParseLiveSignals(json: unknown, history: SignalHistory | null = null, locale: "en" | "zh" = "en", heatDoc: ExternalHeatDoc | null = null, supplyDoc: SupplyDoc | null = null): Signal[] | null {
  try {
    if (!json || typeof json !== "object") return null;
    const items = (json as { items?: unknown }).items;
    if (!Array.isArray(items) || items.length === 0) return null;
    const mapped = (items as RawOpportunity[])
      .map((raw) => mapOpportunity(raw, history, locale, heatDoc, supplyDoc))
      .filter((x): x is Signal => x !== null)
      .filter((s) => s.score >= 20 && s.mentions >= 1);
    return mapped.length >= 3 ? mapped : null;
  } catch {
    return null;
  }
}

/* ----------------------------- 顶层解析 ----------------------------- */

export type ResolvedFeed = {
  signals: Signal[];
  live: boolean;
  generatedAt: string | null;
  sourceCount: number;
  /** 历史快照数量（真实趋势的样本量），0 表示完全没有历史。 */
  historyCount: number;
  /** 趋势是否仍含冷启动引导数据（会随真实采集自动退役）。UI 需诚实标注。 */
  historySeeded: boolean;
  /** 趋势样本是否足够（>=3 个快照）。不足时全部显示「平稳（样本不足）」。 */
  trendReady: boolean;
  /** 历史序列里是否出现召回口径切换（趋势存在断点，需诚实标注）。 */
  recallSwitch: boolean;
};

/**
 * 解析发现流数据：
 * - 开启 `IDEARADAR_LIVE_FEED` 且能解析出 >=3 条有效实时信号 → 走实时数据；
 * - 否则回退到本地化演示数据。
 * 两条路径返回完全相同的 `Signal[]` 形状，UI 无需感知差异。
 * 实时路径额外读取 data/history.json，用多快照时序驱动趋势与 sparkline。
 */
export function resolveSignals(locale: "en" | "zh"): ResolvedFeed {
  const liveOn = process.env.IDEARADAR_LIVE_FEED === "1" || process.env.IDEARADAR_LIVE_FEED === "true";
  let live: Signal[] | null = null;
  let generatedAt: string | null = null;
  let history: SignalHistory | null = null;
  if (liveOn) {
    try {
      // 运行时读取最新管线输出（try 页为 force-dynamic）
      const fs = require("fs") as typeof import("fs");
      const path = require("path") as typeof import("path");
      const raw = JSON.parse(fs.readFileSync(path.join(process.cwd(), "data", "opportunities.json"), "utf8"));
      let hist: SignalHistory | null = null;
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(process.cwd(), "data", "history.json"), "utf8"));
        if (parsed && Array.isArray(parsed.snapshots)) hist = parsed as SignalHistory;
      } catch {
        hist = null; // 历史文件缺失/损坏时安全回退到单快照启发式
      }
      history = hist;
      // 外部热度是可选增强：文件缺失/损坏时传 null，前端不显示，绝不回退到假数据。
      let heatDoc: ExternalHeatDoc | null = null;
      try {
        const parsedHeat = JSON.parse(fs.readFileSync(path.join(process.cwd(), "data", "external-heat.json"), "utf8"));
        if (parsedHeat && parsedHeat.status === "ok" && parsedHeat.byNiche) heatDoc = parsedHeat as ExternalHeatDoc;
      } catch {
        heatDoc = null;
      }
      // 供给侧参考同样是可选增强：文件缺失/损坏时传 null，前端不显示。
      let supplyDoc: SupplyDoc | null = null;
      try {
        const parsedSupply = JSON.parse(fs.readFileSync(path.join(process.cwd(), "data", "supply.json"), "utf8"));
        if (parsedSupply && parsedSupply.status === "ok" && parsedSupply.byNiche) supplyDoc = parsedSupply as SupplyDoc;
      } catch {
        supplyDoc = null;
      }
      live = tryParseLiveSignals(raw, hist, locale, heatDoc, supplyDoc);
      generatedAt = raw?.generatedAt ?? null;
    } catch {
      live = null;
    }
  }
  const historyCount = history?.snapshots?.length ?? 0;
  const historySeeded = Boolean(history?.seeded);
  // 未标注版本的旧快照视为 v1；序列里出现两个及以上版本即认为存在口径断点。
  const versions = new Set((history?.snapshots ?? []).map((s) => s.methodVersion ?? 1));
  const recallSwitch = versions.size > 1;
  if (live) {
    return { signals: live, live: true, generatedAt, sourceCount: live.length, historyCount, historySeeded, trendReady: historyCount >= 3, recallSwitch };
  }
  const demo = demoSignals(locale);
  return { signals: demo, live: false, generatedAt: null, sourceCount: demo.length, historyCount: 0, historySeeded: false, trendReady: true, recallSwitch: false };
}

/* ----------------------------- 关键词检索 ----------------------------- */

/**
 * 真实的关键词检索排序（演示与实时共用）：命中词数优先，其次分数，最后稳定顺序。
 * 不足 limit 条时用剩余高分条目补齐；完全无命中时返回全库 Top 并标记 noMatch。
 */
export function searchSignals(query: string, signals: Signal[], limit = 4) {
  const q = query.trim().toLowerCase();
  const rawTokens = q.split(/[\s,，、/|]+/).filter((t) => t.length >= 2);
  // 中文连写词（「发票导出」「预约工具」）中间没有分隔符，按整串匹配会一条都命中不到，
  // 导致页面自带的示范词反而被判成「没有完全匹配」。对纯中文长词补 2 字片段，
  // 让「发票导出」也能命中含「发票 / 导出」的条目；英文与中英混合查询不受影响。
  const terms: string[] = [];
  const addTerm = (t: string) => {
    if (!terms.includes(t)) terms.push(t);
  };
  rawTokens.forEach(addTerm);
  for (const tok of rawTokens) {
    if (/^[\u3400-\u9fff]{3,}$/.test(tok)) {
      for (let i = 0; i < tok.length - 1; i += 1) addTerm(tok.slice(i, i + 2));
    }
  }
  const scored = signals.map((it, idx) => {
    // 中文页也能用中文词搜索；同时保留英文原文，中英混合查询都能命中。
    // L1：把「一句话机会」也纳入检索语料。用户输入生活化中文词（如「导出通讯录」）
    // 时能命中已整理好的点子，减少落到质量较低的现场检索兜底。
    const hay = `${it.title} ${it.titleOriginal} ${it.category} ${it.gap} ${it.quote} ${it.quoteOriginal} ${ideaText(it.idea, "headline", "zh")} ${ideaText(it.idea, "headline", "en")} ${ideaText(it.idea, "who", "zh")} ${ideaText(it.idea, "step", "zh")}`.toLowerCase();
    let hits = 0;
    for (const t of terms) {
      // 纯英文短词按词边界匹配：否则 "app" 会命中 "appointment"、
      // "ci" 会命中 "city"，把完全不相关的记录凑成「强命中」，
      // 用户输入库外方向时就不再触发实时检索（英文页实测复现）。
      if (t.length <= 3 && /^[a-z]+$/.test(t)) {
        if (new RegExp(`\\b${t}\\b`).test(hay)) hits += 1;
      } else if (hay.includes(t)) {
        hits += 1;
      }
    }
    if (q.length >= 2 && hay.includes(q)) hits += 2;
    return { it, hits, idx };
  });
  const maxHits = scored.reduce((m, s) => Math.max(m, s.hits), 0);
  const hitCount = scored.filter((s) => s.hits > 0).length;
  const noMatch = maxHits === 0;
  /**
   * 匹配质量：字面命中很弱时（例如「创意需求」只因库里两条含「需求」二字而命中），
   * 不能再把按分数兜底的结果标成「相关痛点」。客户端据此改走实时检索 + 诚实空态。
   */
  const quality: "strong" | "weak" | "none" =
    maxHits >= 2 && hitCount >= 2 ? "strong" : maxHits >= 1 ? "weak" : "none";
  const sorted = [...scored].sort((a, b) => b.hits - a.hits || b.it.score - a.it.score || a.idx - b.idx);
  return { list: sorted.slice(0, limit).map((s) => s.it), noMatch, quality, maxHits };
}

/** 按指定 id 顺序取信号。仅适用于 id 稳定的固定数据集；方向卡片已改为内容检索，不再依赖此函数。 */
export function pinnedSignals(ids: string[], signals: Signal[]): Signal[] {
  const map = new Map(signals.map((s) => [s.id, s]));
  return ids
    .map((id) => map.get(id))
    .filter((x): x is Signal => Boolean(x))
    .sort((a, b) => b.score - a.score);
}

/**
 * 零输入发现流：按分数取 Top N，但保证赛道（category / niche）多样性。
 * 第一轮每个赛道取最高分 1 条，第二轮按分数补齐。
 * 动机：真实采集里某些赛道分数普遍偏高，纯按分数取会让 6 张卡全来自同一赛道，
 * 既不像 Exploding Topics 的 curated 信息流，也会让趋势芯片退化成「全一样」。
 */
export function topSignals(signals: Signal[], n = 6): Signal[] {
  const sorted = [...signals].sort((a, b) => b.score - a.score || b.mentions - a.mentions);
  const picked: Signal[] = [];
  const seenCat = new Set<string>();
  const seenId = new Set<string>();
  for (const s of sorted) {
    if (picked.length >= n) break;
    if (seenCat.has(s.category)) continue;
    picked.push(s);
    seenCat.add(s.category);
    seenId.add(s.id);
  }
  for (const s of sorted) {
    if (picked.length >= n) break;
    if (seenId.has(s.id)) continue;
    picked.push(s);
    seenId.add(s.id);
  }
  return picked.sort((a, b) => b.score - a.score || b.mentions - a.mentions);
}

/**
 * L2：把信号按「人群 / 场景」分组，供零输入首页的灵感流使用。
 * 分组键是 idea.persona（采集端已按赛道映射，缺失时归 general）。
 * 每组内按分数排序，组间按「该组最高分」排序，保证首屏先看到最强机会。
 * 目的：把「按技术赛道排序的 bug 流」改造成「给谁 + 做什么」的灵感卡。
 */
export function groupByPersona(signals: Signal[], maxGroups = 4, perGroup = 2): { persona: string; items: Signal[] }[] {
  const buckets = new Map<string, Signal[]>();
  for (const s of signals) {
    const key = s.idea?.persona || "general";
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(s);
  }
  // 避免 Map 迭代器在低 target 下的 downlevelIteration 报错：先收集成数组再遍历。
  const entries: { persona: string; items: Signal[] }[] = [];
  buckets.forEach((items, persona) => entries.push({ persona, items }));
  return entries
    .map((g) => ({ persona: g.persona, items: [...g.items].sort((a, b) => b.score - a.score || b.mentions - a.mentions) }))
    .sort((a, b) => (b.items[0]?.score ?? 0) - (a.items[0]?.score ?? 0) || b.items.length - a.items.length)
    .slice(0, maxGroups)
    .map((g) => ({ persona: g.persona, items: g.items.slice(0, perGroup) }));
}

/**
 * Featured 区数据源：只取机会级信号，按分数排序（提及量决胜）。
 * 线索级不进 Featured —— 单条提及未验证，放进「编辑精选」等于替它背书。
 */
export function topOpportunities(signals: Signal[], n = 5): Signal[] {
  return signals
    .filter((s) => s.tier === "opportunity")
    .sort((a, b) => b.score - a.score || b.mentions - a.mentions)
    .slice(0, n);
}

/**
 * 机会按赛道（niche / category）分组，组内按分数排序，组间按组内最高分排序。
 * 取代按人群分组：人群是模板推断的（10 个枚举），赛道是采集产物的真实字段，
 * 用户对「记账 / 宠物 / 预约」这类生活场景的辨识度远高于抽象人群标签。
 */
export function groupByNiche(signals: Signal[], maxGroups = 4, perGroup = 3): { category: string; items: Signal[] }[] {
  const buckets = new Map<string, Signal[]>();
  for (const s of signals.filter((x) => x.tier === "opportunity")) {
    const key = s.category || "Other";
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(s);
  }
  const entries: { category: string; items: Signal[] }[] = [];
  buckets.forEach((items, category) => entries.push({ category, items }));
  return entries
    .map((g) => ({ category: g.category, items: [...g.items].sort((a, b) => b.score - a.score || b.mentions - a.mentions) }))
    .sort((a, b) => (b.items[0]?.score ?? 0) - (a.items[0]?.score ?? 0) || b.items.length - a.items.length)
    .slice(0, maxGroups)
    .map((g) => ({ category: g.category, items: g.items.slice(0, perGroup) }));
}

/** 线索区数据源：单条提及、未验证的信号，按分数排序（相对强弱仍有意义）。 */
export function leadSignals(signals: Signal[]): Signal[] {
  return signals
    .filter((s) => s.tier === "lead")
    .sort((a, b) => b.score - a.score || b.mentions - a.mentions);
}

/**
 * NEW 判定：lastSeen 距快照生成时间 <= days 天。
 * 必须相对 generatedAt（数据快照时间），绝不能用 Date.now() ——
 * 快照是上周跑的话，相对「今天」所有条目都是旧的，NEW 标签永远不出现；
 * 相对快照时间才能回答「这条信号是不是这轮采集新发现的」。
 */
export function isFresh(lastSeen: string | null | undefined, generatedAt: string | null | undefined, days = 7): boolean {
  if (!lastSeen || !generatedAt) return false;
  const seen = Date.parse(lastSeen);
  const gen = Date.parse(generatedAt);
  if (Number.isNaN(seen) || Number.isNaN(gen)) return false;
  return gen - seen <= days * 86_400_000;
}

/** 一句话机会的本地化取值（SSR 与客户端共用）。 */
export function ideaText(idea: Idea | null | undefined, field: "headline" | "who" | "why" | "step", locale: "en" | "zh"): string {
  if (!idea) return "";
  const pair = idea[field];
  if (!pair) return "";
  return (locale === "zh" ? pair.zh : pair.en) || pair.zh || pair.en || "";
}

/** v3 机会简报字段的本地化取值（SSR 与客户端共用），缺语言时回退另一语言。 */
export function briefText(idea: Idea | null | undefined, field: BriefField, locale: "en" | "zh"): string {
  const b = idea?.brief;
  if (!b) return "";
  const pair = b[field];
  if (!pair) return "";
  return (locale === "zh" ? pair.zh : pair.en) || pair.zh || pair.en || "";
}

/** 该条是否有可用于决策的完整简报（至少 build + jobStory 有内容）。 */
export function hasBrief(idea: Idea | null | undefined): boolean {
  const b = idea?.brief;
  return Boolean(b && (b.build?.zh || b.build?.en) && (b.jobStory?.zh || b.jobStory?.en));
}
