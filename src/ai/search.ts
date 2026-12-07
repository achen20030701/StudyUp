/**
 * 可选联网搜索（增强「AI 检索」）。
 * 支持 Tavily / Brave；用户不配置则不启用（模型知识 + 导入书籍兜底）。
 */
import { resolveNativeSearch, type NativeSearchSpec } from "../providers";
import type { SearchSettings } from "../store/db";
import { AiError } from "./client";

export interface SearchConfig {
  provider: "tavily" | "brave";
  apiKey: string;
}

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

function excerpt(text: string, max = 300): string {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

async function searchTavily(apiKey: string, query: string): Promise<SearchHit[]> {
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: apiKey, query, max_results: 5 }),
  });
  if (!res.ok) throw new AiError(`Tavily 搜索失败 ${res.status}`, res.status);
  const data = (await res.json()) as {
    results?: { title?: string; url?: string; content?: string }[];
  };
  return (data.results ?? []).map((r) => ({
    title: r.title ?? "",
    url: r.url ?? "",
    snippet: excerpt(r.content ?? ""),
  }));
}

async function searchBrave(apiKey: string, query: string): Promise<SearchHit[]> {
  const res = await fetch(
    `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=5`,
    {
      headers: { "X-Subscription-Token": apiKey, Accept: "application/json" },
    },
  );
  if (!res.ok) throw new AiError(`Brave 搜索失败 ${res.status}`, res.status);
  const data = (await res.json()) as {
    web?: { results?: { title?: string; url?: string; description?: string }[] };
  };
  return (data.web?.results ?? []).map((r) => ({
    title: r.title ?? "",
    url: r.url ?? "",
    snippet: excerpt(r.description ?? ""),
  }));
}

/** 执行一次联网搜索，返回命中列表（结构化，供来源卡片展示） */
export async function webSearchHits(config: SearchConfig, query: string): Promise<SearchHit[]> {
  const q = query.trim();
  if (!q) return [];
  if (!config.apiKey) throw new AiError("未配置搜索 API Key");
  try {
    return config.provider === "brave" ? await searchBrave(config.apiKey, q) : await searchTavily(config.apiKey, q);
  } catch (e) {
    if (e instanceof AiError) throw e;
    throw new AiError(`搜索失败：${(e as Error).message}`);
  }
}

/** 把命中列表格式化给模型看 */
export function formatHits(hits: SearchHit[], query: string): string {
  if (hits.length === 0) return `没有找到「${query}」的相关结果。`;
  return hits.map((h, i) => `${i + 1}. ${h.title}\n${h.url}\n${h.snippet}`).join("\n\n");
}

/** 执行一次联网搜索，返回给模型看的文本（标题 + 链接 + 摘要） */
export async function webSearch(config: SearchConfig, query: string): Promise<string> {
  const q = query.trim();
  if (!q) return "（搜索词为空）";
  const hits = await webSearchHits(config, q);
  return formatHits(hits, q);
}

/** 归一化/迁移搜索设置：旧设置缺新键或值非法时回落默认（向后兼容） */
export function resolveSearchSettings(
  stored: { webSearch?: unknown; searchRoute?: unknown } | null | undefined,
): SearchSettings {
  return {
    webSearch: stored?.webSearch === true,
    searchRoute: stored?.searchRoute === "service" ? "service" : "native",
  };
}

/** 搜索路由决策结果 */
export interface SearchPlan {
  /** 模型原生联网参数（route=native 且预设有能力时非空；随请求透传，引文回填来源） */
  nativeSearch: NativeSearchSpec | null;
  /** 搜索服务（web_search 工具）是否可用（需配置搜索 key；原生失败后降级启用） */
  serviceSearch: boolean;
}

/**
 * 方案一（自动双轨）的搜索路由：
 * - 开关关闭：完全不搜，也不下发 web_search 工具；
 * - route=native：模型原生联网优先，无能力或搜索请求报错时自动降级搜索服务；
 * - route=service：强制走 Tavily/Brave（等同现状）。
 */
export function planSearch(
  settings: SearchSettings,
  providerBaseUrl: string,
  hasSearchKey: boolean,
): SearchPlan {
  if (!settings.webSearch) return { nativeSearch: null, serviceSearch: false };
  if (settings.searchRoute === "service") return { nativeSearch: null, serviceSearch: hasSearchKey };
  return { nativeSearch: resolveNativeSearch(providerBaseUrl), serviceSearch: hasSearchKey };
}
