/**
 * 联网搜索改造·方案一（自动双轨）能力层：
 * 模型原生联网优先（零配置），不支持/失败时自动降级到搜索服务（Tavily/Brave），都没有则明确不搜。
 * 覆盖：能力表、透传参数形状、引文解析、降级链三态、开关关闭零搜索、旧设置迁移。
 */
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";

import { extractSearchHits, streamChat } from "../src/ai/client";
import { runTeachingTurn, type TeachingDeps } from "../src/ai/teaching";
import { planSearch, resolveSearchSettings, type SearchHit } from "../src/ai/search";
import type { ChatMessage, ProviderConfig } from "../src/ai/types";
import {
  CUSTOM_PRESET_ID,
  PROVIDER_PRESETS,
  findPreset,
  resolveNativeSearch,
  type NativeSearchSpec,
} from "../src/providers";
import { DEFAULT_SEARCH_SETTINGS, SEARCH_SETTING_KEYS, type SearchSettings } from "../src/store/db";

const CONFIG: ProviderConfig = { baseUrl: "http://x/v1", apiKey: "", model: "m" };
const HISTORY: ChatMessage[] = [{ role: "user", content: "hi" }];

const NATIVE_ON: SearchSettings = { webSearch: true, searchRoute: "native" };
const SERVICE_ON: SearchSettings = { webSearch: true, searchRoute: "service" };

/** route=native + 千问 的定稿能力（降级链断言复用） */
const EXPECTED_NATIVE_QWEN: NativeSearchSpec = {
  style: "extra-body",
  params: { enable_search: true },
  resultsField: "search_info.search_results",
};

function baseUrlOf(id: string): string {
  return findPreset(id)?.baseUrl ?? "";
}

/** 取某个预设的可透传原生搜索能力（原生协议型与无能力预设会抛错，仅测试取值用） */
function nativeOf(id: string): NativeSearchSpec {
  const spec = resolveNativeSearch(baseUrlOf(id));
  if (!spec) throw new Error(`预设 ${id} 没有可透传的原生搜索能力`);
  return spec;
}

function sse(...chunks: string[]): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const c of chunks) controller.enqueue(encoder.encode(c));
        controller.close();
      },
    }),
    { status: 200 },
  );
}

function frame(payload: Record<string, unknown>): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function textReply(...texts: string[]): Response {
  const chunks = texts.map((t) => frame({ choices: [{ delta: { content: t } }] }));
  return sse(...chunks, "data: [DONE]\n\n");
}

function toolReply(id: string, name: string, args: string): Response {
  return sse(
    frame({ choices: [{ delta: { tool_calls: [{ index: 0, id, function: { name, arguments: args } }] } }] }),
    "data: [DONE]\n\n",
  );
}

interface FetchCapture {
  bodies: Record<string, unknown>[];
}

/** 桩掉 fetch：记录每次请求体（JSON），按序返回给定响应 */
function stubFetch(responses: Response[]): FetchCapture {
  const capture: FetchCapture = { bodies: [] };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: unknown, init?: RequestInit) => {
      const raw: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      capture.bodies.push(raw as Record<string, unknown>);
      const next = responses.shift();
      if (!next) throw new Error("mock fetch：请求次数超出预期");
      return next;
    }),
  );
  return capture;
}

/** 请求体 tools 里的函数名列表（断言 web_search 工具是否下发） */
function toolNames(body: Record<string, unknown>): string[] {
  const tools = body.tools;
  if (!Array.isArray(tools)) return [];
  const names: string[] = [];
  for (const tool of tools) {
    const fn = (tool as { function?: { name?: unknown } }).function;
    if (typeof fn?.name === "string") names.push(fn.name);
  }
  return names;
}

function depsWith(search?: (query: string) => Promise<string>): TeachingDeps {
  return {
    savePropositions: vi.fn(async () => undefined),
    saveWords: vi.fn(async () => undefined),
    ...(search ? { search } : {}),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("能力表（providers.ts）", () => {
  /** 每个预设的原生联网用法定稿（deepseek/mimo/siliconflow/ollama/lmstudio = 不支持） */
  const EXPECTED: Record<string, NativeSearchSpec | null> = {
    kimi: { style: "extra-body", params: { use_search: true }, resultsField: "search_results" },
    mimo: null,
    glm: { style: "extra-body", params: { search: true }, resultsField: "search_result" },
    qwen: { style: "extra-body", params: { enable_search: true }, resultsField: "search_info.search_results" },
    deepseek: null,
    openai: { style: "top-level", params: { web_search_options: {} } },
    gemini: { style: "native-protocol", protocol: "gemini-google-search", params: { type: "google_search" } },
    claude: {
      style: "native-protocol",
      protocol: "anthropic-web-search-20250305",
      params: { type: "web_search_20250305", max_uses: 5 },
      resultsField: "citations",
    },
    siliconflow: null,
    ollama: null,
    lmstudio: null,
  };

  it("覆盖全部 11 个预设，逐项与定稿一致", () => {
    expect(PROVIDER_PRESETS).toHaveLength(11);
    const ids = PROVIDER_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain(CUSTOM_PRESET_ID);
    for (const [id, spec] of Object.entries(EXPECTED)) {
      expect(ids).toContain(id);
      expect(findPreset(id)?.nativeSearch ?? null).toEqual(spec);
    }
  });

  it("resolveNativeSearch 只放行请求可透传的用法", () => {
    // extra-body / top-level：随 OpenAI 兼容请求透传
    expect(resolveNativeSearch(baseUrlOf("qwen"))).toEqual(EXPECTED.qwen);
    expect(resolveNativeSearch(baseUrlOf("kimi"))).toEqual(EXPECTED.kimi);
    expect(resolveNativeSearch(baseUrlOf("glm"))).toEqual(EXPECTED.glm);
    expect(resolveNativeSearch(baseUrlOf("openai"))).toEqual(EXPECTED.openai);
    // 原生协议型（claude/gemini）：client 是 OpenAI 兼容透传 → 不支持原生，走降级
    expect(resolveNativeSearch(baseUrlOf("claude"))).toBeNull();
    expect(resolveNativeSearch(baseUrlOf("gemini"))).toBeNull();
    // 无能力预设与自定义/未知端点
    for (const id of ["deepseek", "mimo", "siliconflow", "ollama", "lmstudio"]) {
      expect(resolveNativeSearch(baseUrlOf(id))).toBeNull();
    }
    expect(resolveNativeSearch("http://localhost:8000/v1")).toBeNull();
    expect(resolveNativeSearch("https://my-own-gateway.example/v1/")).toBeNull();
    // 尾斜杠/空白归一化后仍能匹配预设
    expect(resolveNativeSearch(`${baseUrlOf("qwen")}/`)).toEqual(EXPECTED.qwen);
    expect(resolveNativeSearch(` ${baseUrlOf("kimi")} `)).toEqual(EXPECTED.kimi);
  });
});

describe("原生搜索参数透传（streamChat）", () => {
  it("千问：extra_body.enable_search", async () => {
    const capture = stubFetch([textReply("好")]);
    await streamChat(CONFIG, HISTORY, [], {}, undefined, nativeOf("qwen"));
    expect(capture.bodies[0]?.extra_body).toEqual({ enable_search: true });
    expect(capture.bodies[0]).not.toHaveProperty("web_search_options");
  });

  it("Moonshot（Kimi）：extra_body.use_search", async () => {
    const capture = stubFetch([textReply("好")]);
    await streamChat(CONFIG, HISTORY, [], {}, undefined, nativeOf("kimi"));
    expect(capture.bodies[0]?.extra_body).toEqual({ use_search: true });
  });

  it("智谱（GLM）：extra_body.search", async () => {
    const capture = stubFetch([textReply("好")]);
    await streamChat(CONFIG, HISTORY, [], {}, undefined, nativeOf("glm"));
    expect(capture.bodies[0]?.extra_body).toEqual({ search: true });
  });

  it("OpenAI：顶层 web_search_options，不带 extra_body", async () => {
    const capture = stubFetch([textReply("好")]);
    await streamChat(CONFIG, HISTORY, [], {}, undefined, nativeOf("openai"));
    expect(capture.bodies[0]?.web_search_options).toEqual({});
    expect(capture.bodies[0]).not.toHaveProperty("extra_body");
  });
});

describe("原生搜索引文解析 → SearchHit", () => {
  it("search_info.search_results（千问）", () => {
    const hits = extractSearchHits(
      {
        choices: [{ delta: {} }],
        search_info: { search_results: [{ title: "T", url: "https://a", snippet: "S" }] },
      },
      "search_info.search_results",
    );
    expect(hits).toEqual([{ title: "T", url: "https://a", snippet: "S" }]);
  });

  it("search_results（Kimi）：content 兜底，摘要截 300 字", () => {
    const long = "x".repeat(400);
    const hits = extractSearchHits(
      { search_results: [{ title: "T", url: "https://a", content: long }] },
      "search_results",
    );
    expect(hits).toEqual([{ title: "T", url: "https://a", snippet: `${"x".repeat(300)}…` }]);
  });

  it("search_result（GLM）：summary 兜底", () => {
    const hits = extractSearchHits(
      { search_result: [{ title: "G", url: "https://g", summary: "GS" }] },
      "search_result",
    );
    expect(hits).toEqual([{ title: "G", url: "https://g", snippet: "GS" }]);
  });

  it("citations：根级与 content block 内嵌都能解析", () => {
    expect(
      extractSearchHits({ citations: [{ title: "C", url: "https://c", cited_text: "CT" }] }, "citations"),
    ).toEqual([{ title: "C", url: "https://c", snippet: "CT" }]);
    expect(
      extractSearchHits(
        { content: [{ type: "text", citations: [{ title: "D", url: "https://d" }] }] },
        "citations",
      ),
    ).toEqual([{ title: "D", url: "https://d", snippet: "" }]);
  });

  it("choices[0] 兜底与脏数据过滤", () => {
    expect(
      extractSearchHits({ choices: [{ search_results: [{ title: "X", url: "https://x", snippet: "Y" }] }] }, "search_results"),
    ).toEqual([{ title: "X", url: "https://x", snippet: "Y" }]);
    // 无 title 无 url 丢弃；字段缺失/形状不对返回空
    expect(extractSearchHits({ search_results: [{ snippet: "只给摘要" }] }, "search_results")).toEqual([]);
    expect(extractSearchHits({ search_results: [42, ""] }, "search_results")).toEqual([]);
    expect(extractSearchHits({ search_results: "不是数组" }, "search_results")).toEqual([]);
    expect(extractSearchHits({}, "search_info.search_results")).toEqual([]);
    expect(extractSearchHits(null, "search_results")).toEqual([]);
  });

  it("streamChat 流中回传引文（onSearchHits，按 url 去重）", async () => {
    const capture = stubFetch([
      sse(
        frame({
          choices: [{ delta: { content: "答案" } }],
          search_info: {
            search_results: [
              { title: "T", url: "https://a", snippet: "S" },
              { title: "重复", url: "https://a", snippet: "S2" },
            ],
          },
        }),
        frame({ search_info: { search_results: [{ title: "T", url: "https://a", snippet: "S" }] } }),
        "data: [DONE]\n\n",
      ),
    ]);
    const collected: SearchHit[][] = [];
    const msg = await streamChat(
      CONFIG,
      HISTORY,
      [],
      { onSearchHits: (hits) => collected.push(hits) },
      undefined,
      nativeOf("qwen"),
    );
    expect(capture.bodies).toHaveLength(1);
    expect(msg.content).toBe("答案");
    expect(collected).toEqual([[{ title: "T", url: "https://a", snippet: "S" }]]);
  });
});

describe("降级链（route=native 自动双轨）", () => {
  it("planSearch 三态：native 不支持→service、无 key→不搜、route=service→强制", () => {
    // 1. 预设无原生能力 + 有 key → 降级到搜索服务
    expect(planSearch(NATIVE_ON, baseUrlOf("deepseek"), true)).toEqual({ nativeSearch: null, serviceSearch: true });
    // 2. 预设无原生能力 + 无 key → 不搜
    expect(planSearch(NATIVE_ON, baseUrlOf("deepseek"), false)).toEqual({ nativeSearch: null, serviceSearch: false });
    // 3. route=service → 强制走搜索服务（即使预设有原生能力）
    expect(planSearch(SERVICE_ON, baseUrlOf("qwen"), true)).toEqual({ nativeSearch: null, serviceSearch: true });
    // route=native + 有能力：原生优先，服务只作降级
    const native = planSearch(NATIVE_ON, baseUrlOf("qwen"), true);
    expect(native.nativeSearch).toEqual(EXPECTED_NATIVE_QWEN);
    expect(native.serviceSearch).toBe(true);
    // route=native + 有能力 + 无 key：只走原生
    const noKey = planSearch(NATIVE_ON, baseUrlOf("qwen"), false);
    expect(noKey.nativeSearch).toEqual(EXPECTED_NATIVE_QWEN);
    expect(noKey.serviceSearch).toBe(false);
  });

  it("native 不支持 → 自动降级到 web_search 工具（service）", async () => {
    const search = vi.fn(async () => "命中：今日汇率 7.2");
    const capture = stubFetch([
      toolReply("c1", "web_search", JSON.stringify({ query: "今日汇率" })),
      textReply("检索完成"),
    ]);
    const appended = await runTeachingTurn(CONFIG, HISTORY, depsWith(search));
    expect(search).toHaveBeenCalledWith("今日汇率");
    expect(toolNames(capture.bodies[0])).toContain("web_search");
    expect(capture.bodies[0]).not.toHaveProperty("extra_body");
    expect(appended[appended.length - 1]?.content).toBe("检索完成");
  });

  it("native 不支持且无搜索 key → 完全不搜", async () => {
    const capture = stubFetch([textReply("直接作答")]);
    const plan = planSearch(NATIVE_ON, baseUrlOf("deepseek"), false);
    await runTeachingTurn(CONFIG, HISTORY, depsWith(), {}, undefined, { nativeSearch: plan.nativeSearch });
    const body = capture.bodies[0];
    expect(toolNames(body)).not.toContain("web_search");
    expect(body).not.toHaveProperty("extra_body");
    expect(body).not.toHaveProperty("web_search_options");
  });

  it("route=service → 强制走搜索服务，不透传原生参数", async () => {
    const plan = planSearch(SERVICE_ON, baseUrlOf("qwen"), true);
    expect(plan.nativeSearch).toBeNull();
    const search = vi.fn(async () => "命中");
    const capture = stubFetch([
      toolReply("c1", "web_search", JSON.stringify({ query: "q" })),
      textReply("ok"),
    ]);
    await runTeachingTurn(CONFIG, HISTORY, depsWith(search), {}, undefined, { nativeSearch: plan.nativeSearch });
    expect(search).toHaveBeenCalledWith("q");
    expect(toolNames(capture.bodies[0])).toContain("web_search");
    expect(capture.bodies[0]).not.toHaveProperty("extra_body");
  });

  it("原生搜索请求报错 → 去参重试一次并启用 web_search 降级", async () => {
    const search = vi.fn(async () => "命中");
    const capture = stubFetch([
      new Response("boom", { status: 500 }),
      toolReply("c1", "web_search", JSON.stringify({ query: "q" })),
      textReply("降级完成"),
    ]);
    const appended = await runTeachingTurn(
      CONFIG,
      HISTORY,
      depsWith(search),
      {},
      undefined,
      { nativeSearch: nativeOf("qwen") },
    );
    // 第一次带原生参数失败；重试去掉参数并补上 web_search 工具
    expect(capture.bodies[0]).toHaveProperty("extra_body");
    expect(capture.bodies[1]).not.toHaveProperty("extra_body");
    expect(toolNames(capture.bodies[1])).toContain("web_search");
    expect(search).toHaveBeenCalledWith("q");
    expect(appended[appended.length - 1]?.content).toBe("降级完成");
  });

  it("降级重试仍失败 → AiError 语义保持（原样抛出）", async () => {
    stubFetch([new Response("boom", { status: 500 }), new Response("boom", { status: 500 })]);
    await expect(
      runTeachingTurn(CONFIG, HISTORY, depsWith(), {}, undefined, { nativeSearch: nativeOf("qwen") }),
    ).rejects.toThrow(/模型服务返回错误 500/);
  });
});

describe("webSearch=false（完全不搜）", () => {
  it("planSearch 不给原生能力也不给服务（两种 route 一致）", () => {
    expect(planSearch({ webSearch: false, searchRoute: "native" }, baseUrlOf("qwen"), true)).toEqual({
      nativeSearch: null,
      serviceSearch: false,
    });
    expect(planSearch({ webSearch: false, searchRoute: "service" }, baseUrlOf("qwen"), true)).toEqual({
      nativeSearch: null,
      serviceSearch: false,
    });
  });

  it("请求零搜索参数、零搜索工具", async () => {
    const capture = stubFetch([textReply("好")]);
    // 开关关闭时 SessionPage 不下发 deps.search（plan.serviceSearch=false），也不传 nativeSearch
    await runTeachingTurn(CONFIG, HISTORY, depsWith(), {}, undefined, { nativeSearch: null });
    const body = capture.bodies[0];
    expect(body).not.toHaveProperty("extra_body");
    expect(body).not.toHaveProperty("web_search_options");
    expect(toolNames(body)).not.toContain("web_search");
  });
});

describe("设置迁移（向后兼容）", () => {
  it("旧设置缺新键 = 默认值", () => {
    expect(DEFAULT_SEARCH_SETTINGS).toEqual({ webSearch: false, searchRoute: "native" });
    expect(resolveSearchSettings(undefined)).toEqual(DEFAULT_SEARCH_SETTINGS);
    expect(resolveSearchSettings(null)).toEqual(DEFAULT_SEARCH_SETTINGS);
    expect(resolveSearchSettings({})).toEqual(DEFAULT_SEARCH_SETTINGS);
  });

  it("新键原样生效，脏值回落默认", () => {
    expect(resolveSearchSettings({ webSearch: true, searchRoute: "service" })).toEqual({
      webSearch: true,
      searchRoute: "service",
    });
    expect(resolveSearchSettings({ webSearch: true })).toEqual({ webSearch: true, searchRoute: "native" });
    expect(resolveSearchSettings({ webSearch: "yes", searchRoute: "fastest" })).toEqual({
      webSearch: false,
      searchRoute: "native",
    });
    expect(SEARCH_SETTING_KEYS).toEqual({ webSearch: "webSearch", searchRoute: "searchRoute" });
  });
});
