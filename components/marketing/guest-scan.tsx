"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { EN_DICT, type Dict, type Locale } from "@/lib/i18n";
import {
  searchSignals,
  topOpportunities,
  groupByNiche,
  leadSignals,
  isFresh,
  ideaText,
  briefText,
  hasBrief,
  type Signal,
  type Brief,
  type BriefField,
  type OpportunityCard,
  type ExternalHeat,
  type SupplySignal,
} from "@/lib/signals";

/** 机会简报 8 段的渲染顺序与「证据 / 推断 / 假设」归属。
 *  答案优先：前 3 段（场景→痛点→本质障碍）默认展开，直接回答用户的三个问题；
 *  余下 5 段放进「展开完整简报」的渐进披露层，避免一屏砸 8 个字段。 */
const BRIEF_FIELDS: { field: BriefField; tag: "evidence" | "inference" | "assumption" }[] = [
  { field: "jobStory", tag: "inference" },
  { field: "pain", tag: "evidence" },
  { field: "rootObstacle", tag: "inference" },
  { field: "build", tag: "inference" },
  { field: "workaround", tag: "assumption" },
  { field: "test", tag: "inference" },
  { field: "stopIf", tag: "inference" },
  { field: "whyNow", tag: "assumption" },
];

type Suggestion = { label: string; sub: string; query: string[]; persona?: string };

type TrendKey = Signal["trend"];

/** 八维的固定顺序；前 5 维有证据，后 3 维展示为「未评估」。 */
const CARD_DIMS: (keyof OpportunityCard["dimensions"])[] = [
  "demand", "urgency", "feasibility", "monetization", "confidence",
  "competition", "marketSize", "retention",
];

/**
 * 免注册试用（Guest Scan）
 *
 * 产品逻辑：访客不用注册即可跑 3 次扫描；次数用 localStorage 记在本机，
 * 中英两个语言版本共用同一额度（切语言不能刷次数）。第 3 次的结果仍完整保留，
 * 只是不再接受新的扫描，并在结果下方出现注册 / 升级引导。
 *
 * 数据接口：本组件只消费统一的 `Signal[]`（来自 props），不关心数据是演示还是实时。
 * 服务端 `resolveSignals(locale)` 决定喂演示还是实时——这是"接好管线后自动替换"的预留位。
 *
 * 边界（会在交付说明里明说）：localStorage 是客户端计数，清缓存或换设备可重置，
 * 属于演示环境的合理妥协；正式上线应换成服务端匿名 session + IP 限流 + 验签 token。
 */
const STORAGE_KEY = "rr_guest_scans_v1";
/** 本地收藏：访客不注册也能标记想回看的机会，刷新后仍在。 */
const FAV_KEY = "rr_guest_favs_v1";
const MAX_FREE = 3;

type Phase = "idle" | "running" | "done";

/** 迷你曲线（sparkline）：纯 SVG，无依赖，按 0–1 的点序列绘制。 */
function Sparkline({ points, trend }: { points: number[]; trend: TrendKey }) {
  const w = 132;
  const h = 34;
  const n = points.length;
  const max = Math.max(...points, 0.0001);
  const min = Math.min(...points, 0);
  const span = max - min || 1;
  const coords = points.map((p, i) => {
    const x = n === 1 ? w / 2 : (i / (n - 1)) * (w - 8) + 4;
    const y = h - 4 - ((p - min) / span) * (h - 8);
    return [x, y] as const;
  });
  const d = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const last = coords[coords.length - 1];
  const stroke = trend === "rising" ? "#16a34a" : trend === "peaked" ? "#dc2626" : "#6366f1";
  return (
    <svg className="rr-spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-hidden="true">
      <path d={d} fill="none" stroke={stroke} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r={2.6} fill={stroke} />
    </svg>
  );
}

function trendLabel(t: TrendKey, d: Dict): string {
  return t === "rising" ? d.tryPage.trendRising : t === "peaked" ? d.tryPage.trendPeaked : d.tryPage.trendSteady;
}

/** 来源名是平台专有名词（保留英文品牌名），但中文页用「、」连接并加「来源」前缀，避免读成英文句子。 */
function fmtSources(sources: string[], zh: boolean): string {
  return zh ? sources.join("、") : sources.join(" · ");
}

/**
 * 「复制验证清单」：把 test / stopIf / 原帖链接导出成可带走的一段纯文本，
 * 让用户从「读」走到「做」。剪贴板不可用时降级为选中提示，不抛错。
 */
function CopyChecklist({ text, label, copiedLabel }: { text: string; label: string; copiedLabel: string }) {
  const [copied, setCopied] = useState(false);
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };
  return (
    <button type="button" className={`rr-brief-copy${copied ? " is-copied" : ""}`} onClick={onCopy}>
      {copied ? `✓ ${copiedLabel}` : label}
    </button>
  );
}

/**
 * 简报字段行：label + 一句实质内容 + 「证据/推断/假设」徽标 + claim 级
 * 「对照原话核对 ↗」（跳到该结果的证据卡）。借鉴 Perplexity 的 inline
 * provenance：每条 AI 推断都能一步点回它依据的原话，怀疑者不必离开页面。
 */
function BriefRow({
  field, value, tag, dict, evidenceId,
}: {
  field: BriefField;
  value: string;
  tag: "evidence" | "inference" | "assumption";
  dict: Dict["tryPage"]["brief"];
  evidenceId: string;
}) {
  if (!value) return null;
  const tagLabel = tag === "evidence" ? dict.evidenceTag : tag === "inference" ? dict.inferenceTag : dict.assumptionTag;
  return (
    <div className={`rr-brief-row rr-brief-row-${tag}`}>
      <div className="rr-brief-row-head">
        <span className="rr-brief-row-label">{dict.field[field]}</span>
        <span className={`rr-brief-tag rr-brief-tag-${tag}`}>{tagLabel}</span>
      </div>
      <p className="rr-brief-row-value">{value}</p>
      <a className="rr-brief-check" href={`#${evidenceId}`} onClick={(e) => {
        e.preventDefault();
        document.getElementById(evidenceId)?.scrollIntoView({ behavior: "smooth", block: "center" });
      }}>{dict.checkAgainst}</a>
    </div>
  );
}

/**
 * P1 外部搜索热度：与内部趋势芯片严格分开展示，明确写出「不同口径」。
 * 无数据 / 未命中都如实说明，绝不把「没上榜」伪装成「热度低」。
 */
function ExternalHeatNote({ heat, d, zh }: { heat: ExternalHeat | null | undefined; d: Dict; zh: boolean }) {
  const t = d.tryPage.externalHeat;
  if (!heat || heat.status !== "ok") {
    return <span className="rr-heat rr-heat-unavailable">{t.unavailable}</span>;
  }
  if (!heat.matched || !heat.term) {
    return <span className="rr-heat rr-heat-nomatch" title={t.basis}>{t.noMatch}</span>;
  }
  const traffic = heat.traffic ? heat.traffic.toLocaleString(zh ? "zh-CN" : "en-US") : "—";
  const text = t.hit.replace("{term}", heat.term).replace("{traffic}", traffic);
  return <span className="rr-heat rr-heat-hit" title={t.basis}>{text}</span>;
}

/**
 * 供给侧参考：公开验证项目库里与该方向关键词真实匹配的少量项目。
 * 只显示真实命中的项目名 + 可点的原页链接 + 样本量；每个项目可点开核对。
 * 绝不显示胜率/成功比例/中位增速（公开快照样本太小，算了就是编造）。
 */
function SupplyNote({ supply, d }: { supply: SupplySignal | null | undefined; d: Dict }) {
  const t = d.tryPage.supply;
  const sampleText = t.noMatch.replace("{sample}", String(supply?.sampleSize ?? 0));
  if (!supply || !supply.matched || !supply.projects?.length) {
    return (
      <span className="rr-supply rr-supply-nomatch" title={t.basis}>
        <span>{sampleText}</span>
        <span className="rr-supply-caveat"><a href="https://trustmrr.com" target="_blank" rel="noopener noreferrer">{t.source}</a></span>
      </span>
    );
  }
  const hit = t.hit.replace("{count}", String(supply.count));
  return (
    <span className="rr-supply rr-supply-hit" title={t.basis}>
      <span className="rr-supply-head">{hit}</span>
      <span className="rr-supply-projects">
        {supply.projects.map((p) => (
          <a key={p.url} className="rr-supply-project" href={p.url} target="_blank" rel="noopener noreferrer">
            {p.name} ↗
          </a>
        ))}
      </span>
      <span className="rr-supply-caveat">{t.caveat} <a href="https://trustmrr.com" target="_blank" rel="noopener noreferrer">{t.source}</a></span>
    </span>
  );
}

/**
 * P0-3 结构化机会卡（可折叠）。
 * 只渲染 data 里真实存在的维度，未评估维度显式标「未评估」而不是 0 分；
 * 所有文案来自 i18n，卡片数据本身语言无关，中英页共用同一份。
 */
function CardPanel({ card, d, zh }: { card: OpportunityCard; d: Dict; zh: boolean }) {
  const c = d.tryPage.card;
  const dimLabel = (k: string) => c.dim[k as keyof typeof c.dim] ?? k;
  const audience = c.audienceCode[card.audience as keyof typeof c.audienceCode] ?? c.audienceCode.unknown;
  const validation = c.validationCode[card.validation as keyof typeof c.validationCode] ?? card.validation;
  const insight = card.insight ? (zh ? card.insight.zh || card.insight.en : card.insight.en || card.insight.zh) : null;
  return (
    <details className="rr-card-panel">
      <summary className="rr-card-panel-summary">
        <span>{c.toggle}</span>
        <span className="rr-card-panel-score" title={c.scored}>
          {c.scoreLabel} <strong>{card.total}</strong>
          <small>/100</small>
        </span>
      </summary>
      <div className="rr-card-panel-body">
        <div className="rr-card-dims-title">{c.dimsTitle}</div>
        <div className="rr-card-dims">
          {CARD_DIMS.map((k) => {
            const v = card.dimensions[k];
            const assessed = typeof v === "number";
            return (
              <div className="rr-card-dim" key={k}>
                <span className="rr-card-dim-label">{dimLabel(k)}</span>
                <span className="rr-card-dim-track" aria-hidden="true">
                  {assessed && <i style={{ width: `${Math.max(4, (v as number) * 10)}%` }} />}
                </span>
                <span className={`rr-card-dim-val${assessed ? "" : " is-na"}`}>
                  {assessed ? `${v}/10` : c.notAssessed}
                </span>
              </div>
            );
          })}
        </div>
        <dl className="rr-card-facts">
          <div><dt>{c.audience}</dt><dd>{audience}</dd></div>
          <div><dt>{c.validation}</dt><dd>{validation}</dd></div>
          <div><dt>{c.risks}</dt><dd>
            {card.riskFlags.length
              ? card.riskFlags.map((f) => c.riskCode[f as keyof typeof c.riskCode] ?? f).join(zh ? "、" : " · ")
              : c.noRisks}
          </dd></div>
          {insight && <div><dt>{c.insight}</dt><dd>{insight}</dd></div>}
        </dl>
        <p className="rr-card-basis">{c.basis}</p>
      </div>
    </details>
  );
}

export function GuestScan({
  d = EN_DICT,
  locale = "en",
  signals,
  live = false,
  generatedAt = null,
  historySeeded = false,
  trendReady = true,
  recallSwitch = false,
}: {
  d?: Dict;
  locale?: Locale;
  signals: Signal[];
  live?: boolean;
  generatedAt?: string | null;
  historySeeded?: boolean;
  trendReady?: boolean;
  recallSwitch?: boolean;
}) {
  const t = d.tryPage;
  const zh = locale === "zh";
  const qMark: [string, string] = zh ? ["「", "」"] : ["“", "”"];
  const displayTitle = (s: Signal) => (showOriginal ? s.titleOriginal : s.title);
  const displayQuote = (s: Signal) => (showOriginal ? s.quoteOriginal : s.quote);

  const [used, setUsed] = useState(0);
  /** 本地收藏的机会 id；刷新后从 localStorage 恢复，切语言共用。 */
  const [favs, setFavs] = useState<Set<string>>(new Set());
  /** 只看收藏：快速回看已标记的机会。 */
  const [favOnly, setFavOnly] = useState(false);
  const [ready, setReady] = useState(false);
  const [query, setQuery] = useState("");
  const [lastQuery, setLastQuery] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [step, setStep] = useState(0);
  const [results, setResults] = useState<Signal[] | null>(null);
  const [noMatch, setNoMatch] = useState(false);
  /** 中文页「查看原文」开关：一键把所有 AI 译文切回英文证据原文。 */
  const [showOriginal, setShowOriginal] = useState(false);
  /** 本次结果来自固定索引还是现场实时检索（决定来源标注与说明文案）。 */
  const [scanMode, setScanMode] = useState<"local" | "live" | null>(null);
  /** 实时检索状态机：失败 / 无证据 / 元词都需要诚实空态，不能再兜底伪装成相关结果。 */
  const [liveState, setLiveState] = useState<null | "searching" | "done" | "empty" | "vague" | "failed">(null);
  const [liveMeta, setLiveMeta] = useState<{
    mode: string; sources: string[]; elapsedMs: number;
    entitlement?: { enabled: boolean; tier: string; unlimited: boolean };
  } | null>(null);
  /** 按需生成的简报：result.id → 状态。实时检索结果默认无简报，
   *  点「生成完整简报」后调 /api/brief，成功即把简报写回该条结果走完整视图。 */
  const [genBriefState, setGenBriefState] = useState<Record<string, "running" | "failed">>({});
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  /** 在途请求编号：resetDemo 或新扫描会让旧响应失效，避免结果串台。 */
  const requestIdRef = useRef(0);

  useEffect(() => {
    try {
      const raw = Number(window.localStorage.getItem(STORAGE_KEY));
      setUsed(Number.isFinite(raw) ? Math.min(Math.max(Math.trunc(raw), 0), MAX_FREE) : 0);
    } catch {
      setUsed(0);
    }
    try {
      const saved = JSON.parse(window.localStorage.getItem(FAV_KEY) || "[]");
      if (Array.isArray(saved)) setFavs(new Set(saved.filter((x): x is string => typeof x === "string")));
    } catch {
      /* 损坏的收藏记录按空处理，不影响主流程 */
    }
    setReady(true);
    return () => {
      timers.current.forEach(clearTimeout);
      timers.current = [];
    };
  }, []);

  const exhausted = used >= MAX_FREE;
  const left = Math.max(0, MAX_FREE - used);
  const isRunning = phase === "running";

  /**
   * 统一的扫描入口：输入框、快捷词、发现流卡片、方向卡片都走这里。
   *
   * 两条路径：
   * - 本地索引强命中 → 秒出结果（0.3s 读文件级别，无网络）。
   * - 弱命中 / 无命中 → 调 /api/scan 现场检索公开讨论。旧版在这里把按分数兜底的
   *   4 条标成「相关痛点」，是「创意需求」返回「预约取消」的直接原因，现已移除。
   *
   * forceLocal 用于方向卡片 / 随机方向：它们本来就是固定索引覆盖的方向，
   * 传入的是一组关键词，不适合拿去现场检索。
   */
  function runScan(raw?: string, display?: string, opts?: { forceLocal?: boolean; preset?: Signal[] }) {
    const q = (raw ?? query).trim();
    if (!q || !ready || exhausted || phase === "running") return;

    // 方向卡按人群直取该人群的机会（与 L2 分组同口径），不再靠关键词兜底串到别的赛道。
    const preset = opts?.preset;
    const usePreset = Array.isArray(preset) && preset.length > 0;
    const ranked = usePreset
      ? { list: preset as Signal[], noMatch: false, quality: "strong" as const }
      : searchSignals(q, signals);
    const useLive = !opts?.forceLocal && !usePreset && ranked.quality !== "strong";
    const label = display ?? q;
    const requestId = (requestIdRef.current += 1);

    const next = used + 1;
    try {
      window.localStorage.setItem(STORAGE_KEY, String(next));
    } catch {
      /* 隐私模式下 localStorage 不可用时，本次会话内仍可计数 */
    }
    setUsed(next);
    setQuery(label);
    setLastQuery(label);
    setPhase("running");
    setStep(0);
    setResults(null);
    setNoMatch(false);
    setScanMode(useLive ? "live" : "local");
    setLiveState(useLive ? "searching" : null);
    setLiveMeta(null);

    timers.current.forEach(clearTimeout);
    timers.current = [];
    const steps = useLive ? t.liveRunningSteps : t.runningSteps;
    steps.forEach((_, i) => {
      timers.current.push(setTimeout(() => setStep(i + 1), (i + 1) * (useLive ? 600 : 300)));
    });

    if (!useLive) {
      timers.current.push(
        setTimeout(() => {
          if (requestIdRef.current !== requestId) return;
          setResults(ranked.list);
          setNoMatch(ranked.noMatch);
          setPhase("done");
        }, 1050),
      );
      return;
    }

    void (async () => {
      const started = Date.now();
      try {
        const res = await fetch("/api/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: q, locale }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(String(data?.error || res.status));
        // 至少给 1.2s 进度反馈，避免结果秒回时界面闪一下就跳到结果。
        const wait = Math.max(0, 1200 - (Date.now() - started));
        if (wait) await new Promise((r) => setTimeout(r, wait));
        if (requestIdRef.current !== requestId) return;

        const items = (Array.isArray(data.items) ? data.items : []) as Signal[];
        setLiveMeta({
          mode: String(data.mode || "rules"),
          sources: Array.isArray(data.sources) ? data.sources : [],
          elapsedMs: Number(data.elapsedMs) || 0,
          entitlement: data.entitlement && typeof data.entitlement === "object"
            ? {
                enabled: Boolean(data.entitlement.enabled),
                tier: String(data.entitlement.tier || "guest"),
                unlimited: Boolean(data.entitlement.unlimited),
              }
            : undefined,
        });
        setResults(items);
        setNoMatch(false);
        // 没给出任何结果（元词 / 证据不足）时同样不占用免费次数：
        // 用户期待的是「3 次有效扫描」，不是 3 次尝试。
        if (!items.length) {
          try {
            window.localStorage.setItem(STORAGE_KEY, String(used));
          } catch {
            /* noop */
          }
          setUsed(used);
        }
        setLiveState(items.length ? "done" : data.mode === "vague" ? "vague" : "empty");
        setPhase("done");
      } catch {
        if (requestIdRef.current !== requestId) return;
        // 实时检索失败不能让用户白扣一次：回滚本机额度与会话计数。
        try {
          window.localStorage.setItem(STORAGE_KEY, String(used));
        } catch {
          /* noop */
        }
        setUsed(used);
        setResults(null);
        setLiveState("failed");
        setPhase("done");
      }
    })();
  }

  /**
   * 方向卡片 / 随机方向：按该方向的检索词走统一内容检索。
   *
   * 历史实现用 pinnedSignals(s.pinned, signals) 按演示数据的短 id 取条目；
   * 切到真实采集管线后 id 变成 "solo-crm-issues-in-crm" 这类长名，一个都匹配不上，
   * 函数里的 `if (!list.length) return` 会让点击静默无反应。改为内容检索后，
   * 演示数据与实时数据都能出结果，且不需要随采集条目变化维护 id 清单。
   */
  function runSuggestion(s: Suggestion) {
    const preset = s.persona
      ? [...signals]
          .filter((x) => (x.idea?.persona || "general") === s.persona)
          .sort((a, b) => b.score - a.score || b.mentions - a.mentions)
          .slice(0, 4)
      : [];
    runScan(s.query.join(" "), s.label, {
      forceLocal: true,
      ...(preset.length ? { preset } : {}),
    });
  }

  function runSurprise() {
    const pool = t.suggestions;
    if (!pool.length) return;
    runSuggestion(pool[Math.floor(Math.random() * pool.length)]);
  }

  function resetDemo() {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    requestIdRef.current += 1; // 让在途的实时检索响应失效
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* noop */
    }
    setUsed(0);
    setQuery("");
    setLastQuery("");
    setPhase("idle");
    setStep(0);
    setResults(null);
    setNoMatch(false);
    setScanMode(null);
    setLiveState(null);
    setLiveMeta(null);
    setGenBriefState({});
  }

  /**
   * 按需为一条实时检索线索生成完整简报（Perplexity 式渐进深度）。
   * 成功则把 8 段简报写回该条结果的 idea，卡片即切换为完整简报视图；
   * 失败保留判断框架并给出诚实提示，绝不显示半截内容。
   */
  async function generateBrief(id: string, title: string, quote: string) {
    setGenBriefState((s) => ({ ...s, [id]: "running" }));
    try {
      const res = await fetch("/api/brief", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, quote, locale }),
      });
      const data = await res.json();
      const brief = data?.brief as Brief | null;
      if (brief) {
        setResults((prev) => prev
          ? prev.map((s) => s.id === id
            ? { ...s, idea: { ...(s.idea || {}), origin: "llm", brief } as Signal["idea"] }
            : s)
          : prev);
        setGenBriefState((s) => { const n = { ...s }; delete n[id]; return n; });
      } else {
        setGenBriefState((s) => ({ ...s, [id]: "failed" }));
      }
    } catch {
      setGenBriefState((s) => ({ ...s, [id]: "failed" }));
    }
  }

  // 只有中文页且确实存在 AI 译文时才出现切换；英文页展示的本就是原文。
  // 实时检索的大模型结果也带译文，必须一并计入，否则「查看原文」不会出现在实时结果上。
  // 必须放在所有 state 声明之后：立即求值的表达式引用 state 会落进暂时性死区。
  // 拆成两个判断：发现流（全库条目）与当前结果各自决定要不要显示原文/译文切换。
  // 旧版把全库 signals 也算进来，导致实时检索的纯英文结果也常驻一个点了没变化的
  // 「查看译文」按钮——正是用户反馈「点不开」的那个按钮。
  const hasFeedTranslations = zh && signals.some((s) => s.translated);
  const hasResultTranslations = zh && (results ?? []).some((s) => s.translated);

  /** 收藏切换：写入本机，刷新后保留。 */
  function toggleFav(id: string) {
    setFavs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        window.localStorage.setItem(FAV_KEY, JSON.stringify(Array.from(next)));
      } catch {
        /* 隐私模式无 storage 时仅本次会话生效 */
      }
      return next;
    });
  }

  // 视野范围：只看收藏时收窄到已收藏的机会；否则全量。
  const scope = favOnly ? signals.filter((s) => favs.has(s.id)) : signals;
  // Featured 只收「已验证机会」：单条提及未验证的线索不进精选，不替它背书。
  const featured = topOpportunities(scope, 5);
  // 今日一个点子 = 全局最高分的已验证机会（不受收藏筛选影响）。
  const todayIdea = topOpportunities(signals, 1)[0] ?? null;
  // 按真实赛道（记账 / 宠物 / 预约…）分组，比抽象人群标签更好认。
  // 已在 Featured 露出的条目不再在分组里重复出现。
  const featuredIds = new Set(featured.map((s) => s.id));
  const nicheGroups = groupByNiche(scope.filter((s) => !featuredIds.has(s.id)), 4, 3);
  const leads = leadSignals(scope);

  /** NEW 徽标：相对快照时间判断（不是相对今天），避免快照稍旧就永远不显示。 */
  const isNew = (s: Signal) => isFresh(s.lastSeen, generatedAt);
  /**
   * 「最近出现」：相对快照生成时间，诚实反映采集时的新鲜度。
   * 老帖子可能是几年前的原话，直接写「3750 天前」既难读又像 bug，按天/月/年分档。
   */
  const seenAgo = (s: Signal) => {
    if (!s.lastSeen || !generatedAt) return "";
    const days = Math.round((Date.parse(generatedAt) - Date.parse(s.lastSeen)) / 86_400_000);
    if (!Number.isFinite(days) || days < 0) return "";
    if (days <= 1) return t.lastSeenToday;
    const value = zh
      ? days < 30 ? `${days} 天` : days < 365 ? `${Math.round(days / 30)} 个月` : `${Math.round(days / 365)} 年`
      : days < 30 ? `${days}d` : days < 365 ? `${Math.round(days / 30)}mo` : `${Math.round(days / 365)}y`;
    return t.lastSeenAgo.replace("{value}", value);
  };
  /** 线索引语过长时截断并补省略号，避免读起来像内容被吞掉。 */
  const clipQuote = (s: Signal) => {
    const q = displayQuote(s);
    return q.length > 180 ? `${q.slice(0, 180).trimEnd()}…` : q;
  };
  const runningSteps = scanMode === "live" ? t.liveRunningSteps : t.runningSteps;

  return (
    <>
      <div className="rr-try-card">
        <div className="rr-try-card-head">
          <span className="rr-try-card-title">{live ? t.cardHeadLive : t.cardHead}</span>
          <span className="rr-try-remaining" aria-label={`${t.remaining} ${left} ${t.remainingOf}`}>
            <span className="rr-try-dots" aria-hidden="true">
              {Array.from({ length: MAX_FREE }).map((_, i) => (
                <i key={i} className={i < left ? "is-on" : ""} />
              ))}
            </span>
            <span className="rr-try-remaining-text">
              {t.remaining} <strong>{left}</strong> {t.remainingOf}
            </span>
          </span>
        </div>

        <div className="rr-try-card-body">
          {!exhausted ? (
            <>
              {/* 零输入发现流：Featured 已验证机会 → 按赛道分组 → 原始线索（诚实分层） */}
              <section className="rr-feed" aria-label={t.featuredTitle}>
                <div className="rr-feed-head">
                  <span className="rr-feed-kicker">{t.featuredKicker}</span>
                  <h3 className="rr-feed-title">{t.featuredTitle}</h3>
                  <p className="rr-feed-text">{t.featuredText}</p>
                </div>

                {/* 收藏条：有收藏时才出现，一键只看收藏 */}
                {favs.size > 0 && (
                  <div className="rr-feed-favbar">
                    <button
                      type="button"
                      className={`rr-fav-toggle${favOnly ? " is-on" : ""}`}
                      aria-pressed={favOnly}
                      onClick={() => setFavOnly((v) => !v)}
                    >
                      {t.favOnly} · {favs.size}
                    </button>
                  </div>
                )}

                {/* 今日一点子：全局最高分的已验证机会，首屏 10 秒读懂一个「给谁 + 做什么」 */}
                {todayIdea && (
                  <div className="rr-today-idea">
                    <span className="rr-today-kicker">{t.idea.kicker}</span>
                    <p className="rr-today-headline">{ideaText(todayIdea.idea, "headline", locale) || displayTitle(todayIdea)}</p>
                    <p className="rr-today-step">{ideaText(todayIdea.idea, "step", locale)}</p>
                    <button
                      type="button"
                      className="rr-feed-explore"
                      disabled={!ready || isRunning}
                      onClick={() => runScan(todayIdea.title, ideaText(todayIdea.idea, "headline", locale) || todayIdea.title, { forceLocal: true })}
                    >
                      {t.exploreLabel} →
                    </button>
                  </div>
                )}

                {/* Featured 横卡：只放已验证机会，带证据分 / NEW / 最近出现 / 真实曲线 */}
                {featured.length > 0 && (
                  <div className="rr-featured-grid">
                    {featured.map((s) => (
                      <article className="rr-featured-card" key={s.id}>
                        <div className="rr-featured-top">
                          <span className="rr-cat-badge">{s.category}</span>
                          {isNew(s) && <span className="rr-new-badge">{t.newBadge}</span>}
                          <span className="rr-featured-score" title={t.scoreLabel}>
                            {s.score}<small>{t.scoreLabel}</small>
                          </span>
                        </div>
                        <h4 className="rr-featured-title">{ideaText(s.idea, "headline", locale) || displayTitle(s)}</h4>
                        <p className="rr-featured-step">{ideaText(s.idea, "step", locale)}</p>
                        <div className="rr-featured-bottom">
                          <Sparkline points={s.spark} trend={s.trend} />
                          <div className="rr-featured-meta">
                            <span>{s.mentions} {t.mentions}</span>
                            {seenAgo(s) && <span>· {seenAgo(s)}</span>}
                          </div>
                        </div>
                        <div className="rr-featured-actions">
                          <button
                            type="button"
                            className={`rr-fav-btn${favs.has(s.id) ? " is-on" : ""}`}
                            aria-pressed={favs.has(s.id)}
                            onClick={() => toggleFav(s.id)}
                          >
                            {favs.has(s.id) ? t.favRemove : t.favAdd}
                          </button>
                          <button
                            type="button"
                            className="rr-feed-explore"
                            disabled={!ready || isRunning}
                            onClick={() => runScan(s.title, ideaText(s.idea, "headline", locale) || s.title, { forceLocal: true })}
                          >
                            {t.exploreLabel} →
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}

                {/* 按赛道分组：主题是真实采集字段，比抽象人群好认 */}
                {nicheGroups.map((g) => (
                  <div className="rr-persona-group" key={g.category}>
                    <div className="rr-persona-head">
                      <span className="rr-persona-name">{g.category}</span>
                      <span className="rr-persona-count">{g.items.length} {t.idea.groupUnit}</span>
                    </div>
                    <div className="rr-feed-grid">
                      {g.items.map((s) => (
                        <article className="rr-feed-item" key={s.id}>
                          <div className="rr-feed-item-top">
                            <span className="rr-cat-badge">{s.category}</span>
                            <span className={`rr-trend rr-trend-${s.trend}`}>
                              <span aria-hidden="true">{s.trend === "rising" ? "▲" : s.trend === "peaked" ? "▼" : "■"}</span>
                              {trendLabel(s.trend, d)}
                            </span>
                          </div>
                          <h4 className="rr-feed-item-title">{ideaText(s.idea, "headline", locale) || displayTitle(s)}</h4>
                          <p className="rr-feed-item-step">{ideaText(s.idea, "step", locale)}</p>
                          <div className="rr-feed-item-meta">
                            <span>{s.mentions} {t.mentions}</span>
                            <span>· {zh ? "来源 " : ""}{fmtSources(s.sources.slice(0, 2), zh)}</span>
                          </div>
                          <div className="rr-feed-item-actions">
                            <button
                              type="button"
                              className={`rr-fav-btn${favs.has(s.id) ? " is-on" : ""}`}
                              aria-pressed={favs.has(s.id)}
                              onClick={() => toggleFav(s.id)}
                            >
                              {favs.has(s.id) ? t.favRemove : t.favAdd}
                            </button>
                            <button
                              type="button"
                              className="rr-feed-explore"
                              disabled={!ready || isRunning}
                              onClick={() => runScan(s.title, ideaText(s.idea, "headline", locale) || s.title, { forceLocal: true })}
                            >
                              {t.exploreLabel} →
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  </div>
                ))}

                {/* 原始线索：单条提及、未验证。不给它们写简报，只摆原话与来源 */}
                {leads.length > 0 && (
                  <div className="rr-lead-section">
                    <div className="rr-lead-head">
                      <span className="rr-lead-kicker">{t.leadKicker}</span>
                      <h4 className="rr-lead-title">{t.leadTitle}</h4>
                      <p className="rr-lead-text">{t.leadText}</p>
                    </div>
                    <div className="rr-lead-list">
                      {leads.map((s) => (
                        <article className="rr-lead-item" key={s.id}>
                          <div className="rr-lead-item-top">
                            <span className="rr-cat-badge">{s.category}</span>
                            <span className="rr-lead-tier">{t.tierLead}</span>
                            {isNew(s) && <span className="rr-new-badge">{t.newBadge}</span>}
                          </div>
                          <h5 className="rr-lead-item-title">{displayTitle(s)}</h5>
                          <blockquote className="rr-lead-quote">
                            {qMark[0]}{clipQuote(s)}{qMark[1]}
                          </blockquote>
                          <div className="rr-lead-item-meta">
                            <span>{s.mentions} {t.mentions}</span>
                            <span>· {fmtSources(s.sources.slice(0, 2), zh)}</span>
                            {seenAgo(s) && <span>· {seenAgo(s)}</span>}
                          </div>
                          <div className="rr-lead-actions">
                            {typeof s.sourceUrl === "string" && /^https?:\/\//.test(s.sourceUrl) && (
                              <a className="rr-clue-open" href={s.sourceUrl} target="_blank" rel="noopener noreferrer">
                                {t.clue.openSource} ↗
                              </a>
                            )}
                            <button
                              type="button"
                              className={`rr-fav-btn${favs.has(s.id) ? " is-on" : ""}`}
                              aria-pressed={favs.has(s.id)}
                              onClick={() => toggleFav(s.id)}
                            >
                              {favs.has(s.id) ? t.favRemove : t.favAdd}
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  </div>
                )}
                {/* 固定 UTC：服务端（容器时区）与浏览器时区不同会导致日期文本
                    hydration 不一致（实测服务端 11/20、客户端 11/19）。 */}
                {live && generatedAt && (
                  <p className="rr-feed-live-note">
                    {t.feedLiveNote} {new Date(generatedAt).toLocaleDateString(zh ? "zh-CN" : "en-US", { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" })}
                  </p>
                )}
                {/* 诚实标注：引导历史 / 样本不足 / 口径切换时不把演示趋势冒充真实趋势 */}
                {live && historySeeded && <p className="rr-feed-seed-note">{t.feedSeedNote}</p>}
                {live && !historySeeded && !trendReady && <p className="rr-feed-seed-note">{t.feedTrendPending}</p>}
                {live && recallSwitch && <p className="rr-feed-seed-note">{t.feedRecallSwitch}</p>}
                {/* AI 译文标注与「查看原文」切换：引语是证据链，必须能一键回看英文原文 */}
                {hasFeedTranslations && (
                  <p className="rr-feed-translate-note">
                    {t.translatedNote}{" "}
                    <button
                      type="button"
                      className="rr-translate-toggle"
                      aria-pressed={showOriginal}
                      onClick={() => setShowOriginal((v) => !v)}
                    >
                      {showOriginal ? t.viewTranslation : t.viewOriginal}
                    </button>
                  </p>
                )}
              </section>

              {/* 方向浏览：没想法时直接点（解决冷启动），结果出现后仍常驻 */}
              <div className="rr-try-browse" id="rr-browse">
                  <div className="rr-try-browse-kicker">{t.browseKicker}</div>
                  <h3 className="rr-try-browse-title">{t.browseTitle}</h3>
                  <div className="rr-try-tiles">
                    {t.suggestions.map((s) => (
                      <button
                        key={s.label}
                        type="button"
                        className="rr-try-tile"
                        disabled={!ready || isRunning}
                        onClick={() => runSuggestion(s)}
                      >
                        <span className="rr-try-tile-label">{s.label}</span>
                        <span className="rr-try-tile-sub">{s.sub}</span>
                      </button>
                    ))}
                  </div>
                  <button type="button" className="rr-try-surprise" disabled={!ready || isRunning} onClick={runSurprise}>
                    <span aria-hidden="true">✦</span> {t.surpriseLabel}
                  </button>
                </div>

              <div className="rr-try-or">
                <span>{t.orInputLabel}</span>
              </div>

              {!exhausted && (
                <form
                  className="rr-try-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    runScan();
                  }}
                >
                  <label htmlFor="rr-try-input" className="rr-try-label-main">
                    {t.inputLabel}
                  </label>
                  <div className="rr-try-input-row">
                    <input
                      id="rr-try-input"
                      type="text"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={t.inputPlaceholder}
                      autoComplete="off"
                      maxLength={120}
                      disabled={!ready || phase === "running"}
                      className="rr-try-input"
                    />
                    <button
                      type="submit"
                      className="rr-btn rr-btn-primary rr-try-run"
                      disabled={!ready || isRunning || !query.trim()}
                    >
                      {phase === "running" ? t.running : t.run}
                    </button>
                  </div>
                  <p className="rr-note mt-2">{t.inputHint}</p>
                  <div className="rr-try-examples">
                    <span className="rr-try-examples-label">{t.examplesLabel}</span>
                    {t.examples.map((ex) => (
                      <button
                        key={ex}
                        type="button"
                        className="rr-try-example"
                        disabled={!ready || phase === "running"}
                        onClick={() => runScan(ex, undefined, { forceLocal: true })}
                      >
                        {ex}
                      </button>
                    ))}
                  </div>
                </form>
              )}
            </>
          ) : (
            <div className="rr-try-locked" role="status">
              <strong>{t.exhaustedKicker}</strong>
              <span>{t.exhaustedText}</span>
              <div className="rr-try-locked-actions">
                <Link href={t.signupHref} className="rr-btn rr-btn-primary rr-btn-sm">
                  {t.ctaAccount}
                </Link>
                <Link href={t.pricingHref} className="rr-btn rr-btn-outline rr-btn-sm">
                  {t.ctaPlans}
                </Link>
              </div>
            </div>
          )}

          {phase === "running" && (
            <div className="rr-try-progress" role="status" aria-live="polite">
              <div className="rr-try-progress-bar">
                {/* 实时检索未返回前不走到 100%，避免进度条假完成 */}
                <span style={{ width: `${Math.min(scanMode === "live" ? 92 : 100, (step + 1) * 30)}%` }} />
              </div>
              <p>{runningSteps[Math.min(step, runningSteps.length - 1)]}</p>
            </div>
          )}

          <div className="rr-try-results" aria-live="polite">
            {phase === "done" && results && results.length > 0 && (
              <>
                <div className="rr-try-results-head">
                  <h3>
                    {t.resultTitle} <span className="rr-gradient-text">{qMark[0]}{lastQuery}{qMark[1]}</span>
                  </h3>
                  <span className={`rr-chip ${live || scanMode === "live" ? "rr-chip-green" : "rr-chip-blue"}`}>
                    {scanMode === "live" ? t.liveSearchTag : live ? t.liveTag : t.demoTag}
                  </span>
                  {scanMode === "live" && liveMeta && (
                    <span className="rr-live-mode">
                      {liveMeta.mode === "llm" ? t.liveModeLlm : t.liveModeRules}
                    </span>
                  )}
                  {/* P2 会员额度标签：默认关闭计费时不渲染，不影响现有界面。 */}
                  {liveMeta?.entitlement?.enabled && liveMeta.entitlement.tier !== "guest" && (
                    <span className="rr-entitlement">
                      {liveMeta.entitlement.unlimited ? t.entitlement.unlimited : t.entitlement.member}
                    </span>
                  )}
                  {hasResultTranslations && (
                    <button
                      type="button"
                      className="rr-translate-toggle"
                      aria-pressed={showOriginal}
                      onClick={() => setShowOriginal((v) => !v)}
                    >
                      {showOriginal ? t.viewTranslation : t.viewOriginal}
                    </button>
                  )}
                </div>
                {scanMode === "live" ? (
                  <p className="rr-try-order-note">
                    {t.liveNote}
                    {liveMeta && liveMeta.sources.length > 0
                      ? ` ${t.liveSourcesLabel}${zh ? "：" : ": "}${liveMeta.sources.join(zh ? "、" : " · ")}`
                      : ""}
                  </p>
                ) : (
                  <p className="rr-try-order-note">{t.resultOrderNote}</p>
                )}
                {noMatch && <p className="rr-try-nomatch">{live ? t.noMatchLive : t.noMatch}</p>}
                {results.map((it, i) => {
                  const idea = it.idea;
                  // v3：一条结果 = 一份「可决策机会简报」。有 8 段简报（固定索引 60 条）
                  // 走完整简报视图；实时检索/模板降级没有简报，走「判断框架」——
                  // 不编造点子，也不给「还没生成」这种消极空话，而是给用户一套能自己
                  // 对着原话判断的提问框架（借鉴 Typeform 教学式空态 + 投资 one-pager）。
                  const brief = hasBrief(idea);
                  const bDict = t.brief;
                  const build = brief ? briefText(idea, "build", locale) : "";
                  // v4：结果卡标题优先取 idea.headline（= 顶层 direction 产品方向），
                  // 不再用 build（最小可造之物，读起来像工程任务）当标题。
                  const headline = ideaText(idea, "headline", locale) || build || displayTitle(it);
                  const persona = idea?.persona || "general";
                  const similar = signals
                    .filter((s) => s.id !== it.id && (s.idea?.persona || "general") === persona)
                    .slice(0, 4);
                  const sourceUrl = typeof it.sourceUrl === "string" && /^https?:\/\//.test(it.sourceUrl)
                    ? it.sourceUrl
                    : null;
                  // claim 级「核对原话」锚点：每条 AI 推断都能一步跳回它依据的原话。
                  const evidenceId = `rr-evidence-${it.id.replace(/[^a-zA-Z0-9_-]/g, "")}`;
                  // 前 3 段（场景 / 痛点 / 本质障碍）默认展开，直接回答用户三个问题；
                  // 后 5 段放进「展开完整简报」，不一次性砸 8 个字段。
                  const coreFields = BRIEF_FIELDS.slice(0, 3);
                  const moreFields = BRIEF_FIELDS.slice(3);
                  const checklistText = brief
                    ? [
                        `[${bDict.field.test}] ${briefText(idea, "test", locale)}`,
                        `[${bDict.field.stopIf}] ${briefText(idea, "stopIf", locale)}`,
                        sourceUrl ? `${t.clue.openSource}: ${sourceUrl}` : "",
                      ].filter(Boolean).join("\n")
                    : "";
                  return (
                    <article className="rr-try-result" key={it.id}>
                      {/* 答案优先：kicker + 一句话结论（最小可造之物）+ 真实提及数 */}
                      <div className="rr-idea-head">
                        <span className="rr-try-rank">{String(i + 1).padStart(2, "0")}</span>
                        <div className="rr-idea-head-main">
                          <span className="rr-idea-kicker">{brief ? bDict.kicker : t.clue.kicker}</span>
                          <h4 className="rr-idea-headline">{headline}</h4>
                          {brief && <span className="rr-brief-answer-label">{bDict.answerLabel}</span>}
                        </div>
                        <span className="rr-try-score rr-try-score-mentions" aria-label={`${it.mentions} ${t.mentions}`}>
                          {it.mentions}<small>{t.mentions}</small>
                        </span>
                      </div>

                      {/* 主角：真实逐字原话 + 来源 + 可点的原始讨论链接（证据层，claim 锚点） */}
                      <div className="rr-clue" id={evidenceId}>
                        <div className="rr-clue-top">
                          <span className="rr-clue-label">
                            {it.translated && !showOriginal && zh
                              ? t.clue.quoteLabelTranslated
                              : t.clue.quoteLabel}
                          </span>
                          <span className="rr-clue-lang">
                            {it.translated
                              ? (showOriginal ? t.clue.langOriginal : t.clue.langTranslation)
                              : t.clue.langVerbatim}
                          </span>
                        </div>
                        <blockquote className="rr-clue-quote">{qMark[0]}{displayQuote(it)}{qMark[1]}</blockquote>
                        {it.summaryTitle && (
                          <p className="rr-clue-summary">
                            <span className="rr-clue-label">{t.clue.summaryLabel}</span>{it.summaryTitle}
                          </p>
                        )}
                        <div className="rr-clue-meta">
                          <span className="rr-clue-source">{t.clue.fromLabel}{fmtSources(it.sources, zh)}</span>
                          {sourceUrl ? (
                            <a className="rr-clue-open" href={sourceUrl} target="_blank" rel="noopener noreferrer">
                              {t.clue.openSource} ↗
                            </a>
                          ) : (
                            <span className="rr-clue-nolink">{t.clue.noLink}</span>
                          )}
                        </div>
                      </div>

                      {brief ? (
                        <>
                          {/* 答案优先的核心决策链：场景 → 痛点 → 第一性原理本质障碍 */}
                          <div className="rr-brief-core">
                            {coreFields.map(({ field, tag }) => (
                              <BriefRow key={field} field={field} tag={tag}
                                value={briefText(idea, field, locale)} dict={bDict} evidenceId={evidenceId} />
                            ))}
                          </div>

                          {/* 渐进披露：完整简报（余下 5 段）+ 验证清单 + 元数据 */}
                          <details className="rr-brief-more">
                            <summary className="rr-brief-more-btn">
                              <span className="rr-lbl-open">{bDict.expand}</span>
                              <span className="rr-lbl-close">{bDict.collapse}</span>
                            </summary>
                            <div className="rr-brief-more-body">
                              <p className="rr-brief-ainote">{bDict.aiNote}</p>
                              <div className="rr-brief-core">
                                {moreFields.map(({ field, tag }) => (
                                  <BriefRow key={field} field={field} tag={tag}
                                    value={briefText(idea, field, locale)} dict={bDict} evidenceId={evidenceId} />
                                ))}
                              </div>
                              {/* 验证清单：可复制，从「读」走到「做」 */}
                              <div className="rr-brief-checklist">
                                <div className="rr-brief-checklist-head">
                                  <span className="rr-brief-checklist-title">{bDict.checklistTitle}</span>
                                  <CopyChecklist text={checklistText} label={bDict.copyChecklist} copiedLabel={bDict.copied} />
                                </div>
                                <p className="rr-brief-checklist-test">{briefText(idea, "test", locale)}</p>
                                <p className="rr-brief-checklist-stop">{bDict.field.stopIf}：{briefText(idea, "stopIf", locale)}</p>
                              </div>
                              {/* 更多细节：原标题 / 趋势 / 信号 / 结构卡，收在二级折叠里 */}
                              <details className="rr-idea-action">
                                <summary className="rr-idea-btn">{t.clue.moreOpen}</summary>
                                <div className="rr-evidence-body">
                                  <p className="rr-evidence-title">{t.clue.originalTitleLabel}{displayTitle(it)}</p>
                                  <div className="rr-try-result-meta">
                                    <span className="rr-cat-badge rr-cat-badge-sm">{it.category}</span>
                                    <span className={`rr-trend rr-trend-${it.trend} rr-trend-sm`}>
                                      <span aria-hidden="true">{it.trend === "rising" ? "▲" : it.trend === "peaked" ? "▼" : "■"}</span>
                                      {trendLabel(it.trend, d)}
                                    </span>
                                    <span className="rr-try-result-mentions">{it.mentions} {t.mentions}</span>
                                  </div>
                                  <div className="rr-try-result-spark">
                                    <Sparkline points={it.spark} trend={it.trend} />
                                    <span className="rr-try-result-sources">{zh ? "来源：" : `${t.sourcesLabel}: `}{fmtSources(it.sources, zh)}</span>
                                  </div>
                                  {it.externalHeat !== undefined && it.externalHeat !== null && (
                                    <div className="rr-heat-row">
                                      <span className="rr-try-label">{t.externalHeat.label}</span>
                                      <ExternalHeatNote heat={it.externalHeat} d={d} zh={zh} />
                                    </div>
                                  )}
                                  {it.supply !== undefined && (
                                    <div className="rr-heat-row">
                                      <span className="rr-try-label">{t.supply.label}</span>
                                      <SupplyNote supply={it.supply} d={d} />
                                    </div>
                                  )}
                                  {sourceUrl && (
                                    <div className="rr-try-quote">
                                      <span className="rr-try-label">{t.clue.openSource}</span>
                                      <p><a href={sourceUrl} target="_blank" rel="noopener noreferrer">{sourceUrl}</a></p>
                                    </div>
                                  )}
                                  <div className="rr-try-gap">
                                    <span className="rr-try-label">{t.idea.signalLabel}</span>
                                    <p>{it.gap}</p>
                                  </div>
                                  {it.card && <CardPanel card={it.card} d={d} zh={zh} />}
                                </div>
                              </details>
                            </div>
                          </details>
                        </>
                      ) : (
                        /* 无简报：教学式判断框架。不编造点子，给用户 8 个能对着原话
                           自己判断的问题（Typeform 式引导 + one-pager 结构）。 */
                        <div className="rr-brief-framework">
                          <div className="rr-brief-framework-title">{bDict.noBriefTitle}</div>
                          <p className="rr-brief-framework-text">{bDict.noBriefText}</p>
                          {/* 按需深度：想看完整推理，点一下单独生成（不占用主检索预算） */}
                          <div className="rr-brief-gen">
                            <button
                              type="button"
                              className="rr-brief-gen-btn"
                              disabled={genBriefState[it.id] === "running"}
                              onClick={() => generateBrief(it.id, displayTitle(it), displayQuote(it))}
                            >
                              {genBriefState[it.id] === "running" ? bDict.genBriefRunning : bDict.genBrief}
                            </button>
                            {genBriefState[it.id] === "failed" && (
                              <p className="rr-brief-gen-fail">{bDict.genBriefFailed}</p>
                            )}
                          </div>
                          <div className="rr-brief-framework-kicker">{bDict.frameworkKicker}</div>
                          <ol className="rr-brief-framework-list">
                            {BRIEF_FIELDS.map(({ field }) => (
                              <li key={field}>
                                <span className="rr-brief-framework-field">{bDict.field[field]}</span>
                                <span className="rr-brief-framework-q">{bDict.frameworkQ[field]}</span>
                              </li>
                            ))}
                          </ol>
                          <details className="rr-idea-action">
                            <summary className="rr-idea-btn">{t.clue.moreOpen}</summary>
                            <div className="rr-evidence-body">
                              <p className="rr-evidence-title">{t.clue.originalTitleLabel}{displayTitle(it)}</p>
                              <div className="rr-try-result-meta">
                                <span className="rr-cat-badge rr-cat-badge-sm">{it.category}</span>
                                <span className="rr-try-result-mentions">{it.mentions} {t.mentions}</span>
                              </div>
                              {it.supply !== undefined && (
                                <div className="rr-heat-row">
                                  <span className="rr-try-label">{t.supply.label}</span>
                                  <SupplyNote supply={it.supply} d={d} />
                                </div>
                              )}
                              <div className="rr-try-gap">
                                <span className="rr-try-label">{t.idea.signalLabel}</span>
                                <p>{it.gap}</p>
                              </div>
                            </div>
                          </details>
                        </div>
                      )}

                      {/* 三个追问：同类线索 / 再读原话 / 换个方向，都是确定性本地动作 */}
                      <div className="rr-idea-actions">
                        <details className="rr-idea-action">
                          <summary className="rr-idea-btn">{bDict.followUpItems.similar}</summary>
                          <div className="rr-similar-body">
                            {similar.length ? (
                              <ul className="rr-similar-list">
                                {similar.map((s) => (
                                  <li key={s.id}>
                                    {typeof s.sourceUrl === "string" && /^https?:\/\//.test(s.sourceUrl) ? (
                                      <a href={s.sourceUrl} target="_blank" rel="noopener noreferrer">
                                        {ideaText(s.idea, "headline", locale) || displayTitle(s)} ↗
                                      </a>
                                    ) : (
                                      <span>{ideaText(s.idea, "headline", locale) || displayTitle(s)}</span>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            ) : <p className="rr-note">{t.idea.similarEmpty}</p>}
                          </div>
                        </details>
                        <a className="rr-idea-btn" href={`#${evidenceId}`} onClick={(e) => {
                          e.preventDefault();
                          document.getElementById(evidenceId)?.scrollIntoView({ behavior: "smooth", block: "center" });
                        }}>{bDict.followUpItems.evidence}</a>
                        {/* 更多同类：按该条所属赛道再扫一次，直接扩散到相邻机会 */}
                        <button
                          type="button"
                          className="rr-idea-btn"
                          disabled={!ready || exhausted || isRunning}
                          onClick={() => runScan(it.category, it.category, { forceLocal: true })}
                        >
                          {t.moreLikeThis} →
                        </button>
                        <button
                          type="button"
                          className="rr-idea-btn rr-idea-btn-scroll"
                          onClick={() => document.getElementById("rr-browse")?.scrollIntoView({ behavior: "smooth", block: "start" })}
                        >
                          {bDict.followUpItems.directions}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </>
            )}

            {/* 诚实空态：弱命中、元词、无证据、实时检索失败时都不再兜底伪装成「相关痛点」 */}
            {phase === "done" && (!results || results.length === 0) && (
              <div className="rr-try-empty" role="status">
                <h3 className="rr-try-empty-title">
                  {liveState === "vague"
                    ? t.vagueTitle
                    : liveState === "failed"
                      ? t.liveFailedTitle
                      : liveState === "empty"
                        ? t.liveEmptyTitle
                        : t.weakTitle}
                </h3>
                <p className="rr-try-empty-text">
                  {liveState === "vague"
                    ? t.vagueText
                    : liveState === "failed"
                      ? t.liveFailedText
                      : liveState === "empty"
                        ? t.liveEmptyText
                        : t.weakText}
                </p>
                {(liveState === "vague" || liveState === "empty" || liveState === "failed") && (
                  <p className="rr-note mt-2">{t.liveFailedText}</p>
                )}
                {liveState === "failed" && (
                  <button
                    type="button"
                    className="rr-btn rr-btn-outline rr-btn-sm"
                    disabled={!ready || exhausted || isRunning}
                    onClick={() => runScan(lastQuery)}
                  >
                    {t.liveRetry}
                  </button>
                )}
                <div className="rr-try-empty-dirs">
                  <span className="rr-try-empty-dirs-label">{t.coveredTitle}</span>
                  <div className="rr-try-empty-dirs-btns">
                    {t.suggestions.map((s) => (
                      <button
                        key={s.label}
                        type="button"
                        className="rr-try-example"
                        disabled={!ready || exhausted || isRunning}
                        onClick={() => runSuggestion(s)}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="rr-try-foot">
            <p>
              {live ? t.footLive : t.foot}{" "}
              <Link href="/opportunities.json">{t.dataLinkLabel}</Link>
            </p>
            <button type="button" className="rr-try-reset" onClick={resetDemo}>
              {t.resetDemo}
            </button>
          </div>
        </div>
      </div>

      {exhausted && (
        <div className="rr-try-upsell">
          <span className="rr-kicker">{t.exhaustedKicker}</span>
          <h2 className="rr-h2 mt-3">{t.exhaustedTitle}</h2>
          <p className="rr-lead mt-4 text-[16px]">{t.exhaustedText}</p>
          <div className="flex flex-col sm:flex-row justify-center gap-3 mt-8">
            <Link href={t.signupHref} className="rr-btn rr-btn-primary">
              {t.ctaAccount}
            </Link>
            <Link href={t.pricingHref} className="rr-btn rr-btn-outline">
              {t.ctaPlans}
            </Link>
          </div>
          <p className="rr-note mt-5">{t.exhaustedNote}</p>
        </div>
      )}
    </>
  );
}
