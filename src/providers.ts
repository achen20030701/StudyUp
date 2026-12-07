/**
 * 主流模型服务商预设（均为 OpenAI 兼容端点）。
 * 端点与模型名以官方文档为准；模型名可按需修改。
 */

/** 原生联网搜索的参数注入方式 */
export type NativeSearchStyle =
  /** 请求体嵌入 extra_body 字段（千问/Kimi/智谱的 OpenAI 兼容扩展） */
  | "extra-body"
  /** 请求体顶层字段（OpenAI 的 web_search_options） */
  | "top-level"
  /** 仅服务商原生协议支持（Anthropic 工具 / Gemini grounding）；OpenAI 兼容透传视为不支持 */
  | "native-protocol";

/** 原生搜索响应中可回填来源的结果字段 */
export type NativeSearchResultsField =
  | "search_info.search_results"
  | "search_results"
  | "search_result"
  | "citations";

/** 模型原生联网搜索能力声明 */
export interface NativeSearchSpec {
  style: NativeSearchStyle;
  /** 注入请求的搜索参数（extra-body → body.extra_body 内容；top-level → 顶层键值） */
  params: Record<string, unknown>;
  /** 响应里搜索结果的字段；缺省 = 拿不到引文（讲解后不加来源） */
  resultsField?: NativeSearchResultsField;
  /** 原生协议标记（style=native-protocol 时指明具体协议） */
  protocol?: "anthropic-web-search-20250305" | "gemini-google-search";
}

export interface ProviderPreset {
  id: string;
  label: string;
  /** OpenAI 兼容 base URL */
  baseUrl: string;
  /** 默认模型名（可在配置页修改） */
  model: string;
  /** API key 提示 */
  keyHint: string;
  /** 模型原生联网搜索能力（null = 不支持，走降级链） */
  nativeSearch: NativeSearchSpec | null;
}

/** 下拉菜单「自定义」选项 id */
export const CUSTOM_PRESET_ID = "custom";

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "kimi",
    label: "Kimi（月之暗面）",
    baseUrl: "https://api.moonshot.cn/v1",
    model: "kimi-k3.1-pro",
    keyHint: "在 platform.kimi.com 创建 API Key",
    nativeSearch: {
      style: "extra-body",
      params: { use_search: true },
      resultsField: "search_results",
    },
  },
  {
    id: "mimo",
    label: "MiMo（小米）",
    baseUrl: "https://api.xiaomimimo.com/v1",
    model: "mimo-v2.6-pro",
    keyHint: "在 mimo.mi.com 开放平台创建 sk- 开头的 API Key",
    nativeSearch: null,
  },
  {
    id: "glm",
    label: "GLM（智谱）",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    model: "glm-4.7",
    keyHint: "在 bigmodel.cn 创建 API Key",
    // 保守：请求失败时由统一降级链自动去掉参数重试一次并降级
    nativeSearch: {
      style: "extra-body",
      params: { search: true },
      resultsField: "search_result",
    },
  },
  {
    id: "qwen",
    label: "通义千问（阿里百炼）",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
    keyHint: "在百炼控制台创建 API Key",
    nativeSearch: {
      style: "extra-body",
      params: { enable_search: true },
      resultsField: "search_info.search_results",
    },
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    keyHint: "在 platform.deepseek.com 创建 API Key",
    nativeSearch: null,
  },
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    keyHint: "在 platform.openai.com 创建 API Key",
    // 仅搜索型模型支持 web_search_options，失败自动降级；Responses 风格 annotation 拿不到 → 讲解后不加来源
    nativeSearch: {
      style: "top-level",
      params: { web_search_options: {} },
    },
  },
  {
    id: "gemini",
    label: "Gemini（Google）",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
    model: "gemini-2.5-flash",
    keyHint: "在 Google AI Studio 创建 API Key",
    // google_search grounding 仅原生协议；OpenAI 兼容透传标注「不支持原生」→ 走降级链
    nativeSearch: {
      style: "native-protocol",
      protocol: "gemini-google-search",
      params: { type: "google_search" },
    },
  },
  {
    id: "claude",
    label: "Claude（Anthropic）",
    baseUrl: "https://api.anthropic.com/v1/",
    model: "claude-sonnet-4-5",
    keyHint: "在 console.anthropic.com 创建 API Key",
    // web_search_20250305 工具（max_uses 5）+ citations 仅原生协议；OpenAI 兼容透传标注「不支持原生」→ 走降级链
    nativeSearch: {
      style: "native-protocol",
      protocol: "anthropic-web-search-20250305",
      params: { type: "web_search_20250305", max_uses: 5 },
      resultsField: "citations",
    },
  },
  {
    id: "siliconflow",
    label: "SiliconFlow（硅基流动）",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "Qwen/Qwen3-8B",
    keyHint: "在 cloud.siliconflow.cn 创建 API Key",
    nativeSearch: null,
  },
  {
    id: "ollama",
    label: "Ollama（本地）",
    baseUrl: "http://localhost:11434/v1",
    model: "qwen2.5:7b",
    keyHint: "本地服务，key 可留空",
    nativeSearch: null,
  },
  {
    id: "lmstudio",
    label: "LM Studio（本地）",
    baseUrl: "http://localhost:1234/v1",
    model: "local-model",
    keyHint: "本地服务，key 可留空（模型名按 LM Studio 显示填写）",
    nativeSearch: null,
  },
];

export function findPreset(id: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((p) => p.id === id);
}

function normalizeUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

/** 按服务地址找预设（改过地址/自定义端点视为未知） */
export function findPresetByBaseUrl(baseUrl: string): ProviderPreset | undefined {
  const target = normalizeUrl(baseUrl);
  return PROVIDER_PRESETS.find((p) => normalizeUrl(p.baseUrl) === target);
}

/**
 * 解析当前端点可用的原生联网搜索能力。
 * 说明：client.ts 走 OpenAI 兼容透传，只支持 extra-body / top-level 参数注入；
 * 原生协议专属能力（Anthropic web_search 工具、Gemini grounding）标注「不支持原生」→ 走降级链。
 * 自定义/未知端点一律 null。
 */
export function resolveNativeSearch(baseUrl: string): NativeSearchSpec | null {
  const spec = findPresetByBaseUrl(baseUrl)?.nativeSearch ?? null;
  return spec && spec.style !== "native-protocol" ? spec : null;
}
