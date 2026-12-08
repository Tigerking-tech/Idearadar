/** 机会简报 / 一句话机会的数据结构（与 lib/signals.ts 的 Idea / Brief 对齐）。 */
export interface Localized {
  zh: string;
  en: string;
}

export interface BriefData {
  jobStory: Localized;
  pain: Localized;
  workaround: Localized;
  rootObstacle: Localized;
  build: Localized;
  test: Localized;
  stopIf: Localized;
  whyNow: Localized;
}

export interface IdeaData {
  version: number;
  origin: "llm" | "template";
  persona: string;
  /** v3 结构化机会简报；模板/旧格式降级为 null。 */
  brief: BriefData | null;
  /** v4 顶层产品方向（卡片标题）；模板/旧格式降级为 null。 */
  direction?: Localized | null;
  headline: Localized;
  who: Localized;
  why: Localized;
  step: Localized;
}

export interface IdeaRecord {
  id?: string;
  nicheId?: string;
  nicheLabel?: string;
  title?: string;
  titleZh?: string;
  signals?: string[];
  evidence?: { excerpt?: string }[];
  [key: string]: unknown;
}

export const IDEA_VERSION: number;
export const BRIEF_FIELDS: readonly string[];
/** 机会分级阈值：mentions >= TIER_MIN_MENTIONS 或 score >= TIER_MIN_SCORE 即机会级。 */
export const TIER_MIN_MENTIONS: number;
export const TIER_MIN_SCORE: number;
/** v4 分级新鲜度窗口（天）：lastSeen 距 generatedAt 超过此值即陈旧，降级为线索。 */
export const TIER_RECENCY_DAYS: number;
/** 这条信号对分级而言是否够新鲜（generatedAt 缺失时向后兼容返回 true）。 */
export function isFreshForTier(
  item?: IdeaRecord & { lastSeen?: string },
  generatedAt?: string,
): boolean;
/** 判定一条信号是「已验证机会」还是「未验证线索」。opts.generatedAt 驱动 recency 门。 */
export function tierOf(
  item?: IdeaRecord & { mentions?: number; score?: number; willingnessToPay?: boolean; lastSeen?: string },
  opts?: { generatedAt?: string },
): "opportunity" | "lead";
export const NICHE_PERSONA: Readonly<Record<string, string>>;
export const PERSONAS: readonly string[];
export const PERSONA_LABEL: Readonly<Record<string, Localized>>;
export const IDEA_SYSTEM_PROMPT: string;
export const IDEA_USER_PREFIX: string;

export function personaOf(item?: IdeaRecord): string;
export function templateIdea(item?: IdeaRecord): IdeaData;
export function ideaKey(item?: IdeaRecord): string;
export function ideaInput(item?: IdeaRecord, k?: string): {
  k: string; title: string; titleZh: string; quote: string; niche: string; signals: string[];
};
export function normalizeBrief(raw: unknown): BriefData | null;
/** 清理模型照抄 JTBD 模板留下的 <具体用户> 等占位符，确定性、不依赖重跑 LLM。 */
export function cleanBriefText(s: unknown): string;
export function normalizeIdea(raw: unknown, item?: IdeaRecord): IdeaData;
