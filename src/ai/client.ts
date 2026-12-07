/**
 * OpenAI 兼容流式客户端。
 * 面向自部署模型（Ollama / vLLM / LM Studio / one-api 等）与云端服务，
 * 只依赖标准 fetch，无第三方运行时依赖。
 */
import type { NativeSearchResultsField, NativeSearchSpec } from "../providers";
import type { SearchHit } from "./search";
import type {
  ChatMessage,
  ProviderConfig,
  StreamCallbacks,
  ToolCall,
  ToolSpec,
} from "./types";

/** 模型服务相关错误（网络不通 / 非 2xx / 响应异常） */
export class AiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "AiError";
  }
  /** 流式中断时已收到的部分内容（S22 断流续写：内容不白等） */
  partialContent?: string;
}

/** 归一化服务地址：去首尾空白与结尾斜杠 */
export function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

/** 内部消息 → OpenAI chat.completions 消息格式 */
export function toApiMessages(messages: ChatMessage[]): Record<string, unknown>[] {
  return messages.map((m) => {
    if (m.role === "tool") {
      return {
        role: "tool",
        tool_call_id: m.toolCallId,
        content: m.content,
        ...(m.name ? { name: m.name } : {}),
      };
    }
    if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
      return {
        role: "assistant",
        content: m.content || null,
        tool_calls: m.toolCalls.map((c) => ({
          id: c.id,
          type: "function",
          function: { name: c.name, arguments: c.arguments },
        })),
      };
    }
    // 附图消息（S12 贴图提问）：vision 多分片格式
    if (m.images && m.images.length > 0 && (m.role === "user" || m.role === "system")) {
      const parts: Record<string, unknown>[] = [{ type: "text", text: m.content }];
      for (const url of m.images) {
        parts.push({ type: "image_url", image_url: { url } });
      }
      return { role: m.role, content: parts };
    }
    return { role: m.role, content: m.content };
  });
}

function toApiTools(tools: ToolSpec[]): Record<string, unknown>[] {
  return tools.map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));
}

/** 流式增量的最小形状（不同服务字段基本一致） */
interface StreamDelta {
  content?: string;
  tool_calls?: {
    index?: number;
    id?: string;
    function?: { name?: string; arguments?: string };
  }[];
}
interface StreamChunk {
  choices?: { delta?: StreamDelta }[];
}

function excerpt(text: string): string {
  const t = text.trim();
  return t.length > 200 ? `${t.slice(0, 200)}…` : t;
}

/** 搜索摘要截断（与 webSearchHits 的 SearchHit 一致） */
function hitExcerpt(text: string, max = 300): string {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** 原生联网搜索的结果回传（引文统一转成 SearchHit 形状） */
export interface NativeSearchEvents {
  /** 从响应里解析到新的搜索来源时触发（同一请求内已去重） */
  onSearchHits?: (hits: SearchHit[]) => void;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function toSearchHit(item: Record<string, unknown>): SearchHit | null {
  const title = typeof item.title === "string" ? item.title : "";
  const url = typeof item.url === "string" ? item.url : "";
  if (!title && !url) return null;
  const snippet = [item.snippet, item.content, item.cited_text, item.summary, item.description].find(
    (v): v is string => typeof v === "string",
  );
  return { title, url, snippet: hitExcerpt(snippet ?? "") };
}

/**
 * 从原生搜索响应里解析引文（search_info / search_results / citations），
 * 统一转成与 webSearchHits 相同的 SearchHit 形状。
 * payload 传整个响应块；根上找不到时再看 choices[0]。
 */
export function extractSearchHits(payload: unknown, field: NativeSearchResultsField): SearchHit[] {
  const from = (source: unknown): SearchHit[] => {
    const root = asRecord(source);
    if (!root) return [];
    let list: unknown = undefined;
    switch (field) {
      case "search_info.search_results": {
        list = asRecord(root.search_info)?.search_results;
        break;
      }
      case "search_results": {
        list = root.search_results;
        break;
      }
      case "search_result": {
        list = root.search_result;
        break;
      }
      case "citations": {
        if (Array.isArray(root.citations)) {
          list = root.citations;
        } else {
          // Anthropic 原生协议：text block 上的 citations
          list = Array.isArray(root.content)
            ? root.content.flatMap((b) => {
                const rec = asRecord(b);
                return rec && Array.isArray(rec.citations) ? rec.citations : [];
              })
            : [];
        }
        break;
      }
    }
    if (!Array.isArray(list)) return [];
    const hits: SearchHit[] = [];
    for (const item of list) {
      const rec = asRecord(item);
      if (!rec) continue;
      const hit = toSearchHit(rec);
      if (hit) hits.push(hit);
    }
    return hits;
  };
  const rootHits = from(payload);
  if (rootHits.length > 0) return rootHits;
  const choices: unknown = asRecord(payload)?.choices;
  return Array.isArray(choices) ? from(choices[0] as unknown) : [];
}

/**
 * 发起一次流式对话，返回 assistant 的完整消息。
 * 文本增量通过 callbacks.onText 实时回调；工具调用在流结束时随返回值给出，
 * 并逐个触发 callbacks.onToolCall。
 */
export async function streamChat(
  config: ProviderConfig,
  messages: ChatMessage[],
  tools: ToolSpec[],
  callbacks: StreamCallbacks & NativeSearchEvents = {},
  signal?: AbortSignal,
  nativeSearch?: NativeSearchSpec | null,
): Promise<ChatMessage> {
  const url = `${normalizeBaseUrl(config.baseUrl)}/chat/completions`;
  const body: Record<string, unknown> = {
    model: config.model,
    messages: toApiMessages(messages),
    stream: true,
  };
  if (tools.length > 0) body.tools = toApiTools(tools);
  if (config.temperature !== undefined) body.temperature = config.temperature;
  // 模型原生联网：按能力表透传搜索参数（原生协议能力已被 resolveNativeSearch 挡在上游）
  if (nativeSearch?.style === "extra-body") {
    body.extra_body = { ...nativeSearch.params };
  } else if (nativeSearch?.style === "top-level") {
    Object.assign(body, nativeSearch.params);
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new AiError(`无法连接到模型服务：${(e as Error).message}`);
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new AiError(
      `模型服务返回错误 ${res.status}${text ? `：${excerpt(text)}` : ""}`,
      res.status,
    );
  }
  if (!res.body) throw new AiError("模型服务未返回流式响应体");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  const toolAcc = new Map<number, { id: string; name: string; arguments: string }>();
  const seenSources = new Set<string>();

  const handlePayload = (payload: string): void => {
    if (!payload || payload === "[DONE]") return;
    let raw: unknown;
    try {
      raw = JSON.parse(payload);
    } catch {
      return; // 跳过无法解析的行，保证弱兼容
    }
    // 原生搜索引文：去重后回传，复用 SearchHit 形状喂给来源卡片链路
    if (nativeSearch?.resultsField && callbacks.onSearchHits) {
      const fresh = extractSearchHits(raw, nativeSearch.resultsField).filter((h) => {
        const key = h.url || `${h.title}\n${h.snippet}`;
        if (seenSources.has(key)) return false;
        seenSources.add(key);
        return true;
      });
      if (fresh.length > 0) callbacks.onSearchHits(fresh);
    }
    const chunk = raw as StreamChunk;
    const delta = chunk.choices?.[0]?.delta;
    if (!delta) return;
    if (typeof delta.content === "string" && delta.content.length > 0) {
      content += delta.content;
      callbacks.onText?.(delta.content);
    }
    for (const tc of delta.tool_calls ?? []) {
      const idx = tc.index ?? 0;
      const acc = toolAcc.get(idx) ?? { id: "", name: "", arguments: "" };
      if (tc.id) acc.id = acc.id || tc.id;
      if (tc.function?.name) acc.name += tc.function.name;
      if (tc.function?.arguments) acc.arguments += tc.function.arguments;
      toolAcc.set(idx, acc);
    }
  };

  // SSE 按行解析；块边界可能切断行，用 buffer 累积
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(":")) continue; // 心跳/注释行
        if (trimmed.startsWith("data:")) handlePayload(trimmed.slice(5).trim());
      }
    }
    // 处理尾部残留
    if (buffer.trim().startsWith("data:")) handlePayload(buffer.trim().slice(5).trim());
  } catch (e) {
    // 断流：已收到的内容随错误带回（S22 内容不白等）
    if (signal?.aborted) throw e;
    const err = new AiError(`连接中断：${(e as Error).message}`);
    err.partialContent = content;
    throw err;
  }

  const toolCalls: ToolCall[] = [...toolAcc.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, v]) => ({ id: v.id, name: v.name, arguments: v.arguments }))
    .filter((c) => c.name.length > 0);
  for (const call of toolCalls) callbacks.onToolCall?.(call);

  return {
    role: "assistant",
    content,
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
  };
}

/**
 * 连接测试：发一条最小消息验证端点、key 与模型名可用。
 * 成功不返回内容，失败抛 AiError（错误信息为人话，可直接展示）。
 */
export async function testConnection(config: ProviderConfig): Promise<void> {
  const url = `${normalizeBaseUrl(config.baseUrl)}/chat/completions`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: config.model,
        // 不发 max_tokens：部分推理模型会因该参数直接拒绝请求
        messages: [{ role: "user", content: "ping" }],
        stream: false,
      }),
    });
  } catch (e) {
    throw new AiError(`连不上这个地址，检查服务地址是否写对、服务是否已启动。（${(e as Error).message}）`);
  }
  if (!res.ok) {
    throw new AiError(describeHttpError(res.status, await res.text().catch(() => "")));
  }
}

/** 把 HTTP 错误翻译成用户能看懂的话 */
export function describeHttpError(status: number, body: string): string {
  const detail = excerpt(body);
  switch (status) {
    case 401:
    case 403:
      return `API Key 不对或没有权限（${status}）。检查 Key 是否复制完整。`;
    case 404:
      return `地址或模型名不存在（404）。检查服务地址结尾的 /v1 和模型名拼写。`;
    case 429:
      return `请求太频繁或额度用完了（429）。稍后再试。`;
    case 500:
    case 502:
    case 503:
      return `模型服务出错了（${status}）。稍后再试，或检查服务是否正常运行。`;
    default:
      return `连接失败（${status}）${detail ? `：${detail}` : ""}`;
  }
}
