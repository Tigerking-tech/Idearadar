/**
 * 服务端数据入口：读取采集产物并解析成统一 Signal[]。
 *
 * 单独成文件的唯一原因：这里要用 node:fs 读 data/*.json。若留在 lib/signals.ts，
 * 客户端组件（guest-scan）import 同文件时 webpack 会尝试解析 fs，控制台报
 * "Module not found: Can't resolve 'fs'"。拆分后 signals.ts 保持纯逻辑、可进浏览器包。
 */
import fs from "node:fs";
import path from "node:path";
import {
  demoSignals,
  tryParseLiveSignals,
  type Signal,
  type SignalHistory,
  type ExternalHeatDoc,
  type SupplyDoc,
} from "./signals";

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

/** 读取可选 JSON：缺失/损坏一律返回 null，绝不因此让页面不可用。 */
function readOptional<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(process.cwd(), "data", file), "utf8")) as T;
  } catch {
    return null;
  }
}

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
      // 运行时读取最新管线输出（try 页为 force-dynamic）。
      const raw = readOptional<{ items?: unknown; generatedAt?: string }>("opportunities.json");
      const hist = readOptional<SignalHistory>("history.json");
      history = hist && Array.isArray(hist.snapshots) ? hist : null;
      // 外部热度 / 供给侧参考都是可选增强：缺失时传 null，前端不显示，绝不回退假数据。
      const parsedHeat = readOptional<ExternalHeatDoc>("external-heat.json");
      const heatDoc = parsedHeat && parsedHeat.status === "ok" && parsedHeat.byNiche ? parsedHeat : null;
      const parsedSupply = readOptional<SupplyDoc>("supply.json");
      const supplyDoc = parsedSupply && parsedSupply.status === "ok" && parsedSupply.byNiche ? parsedSupply : null;
      live = tryParseLiveSignals(raw, history, locale, heatDoc, supplyDoc);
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
