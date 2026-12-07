import { afterEach, describe, expect, it, vi } from "vitest";
import { AiError, normalizeBaseUrl, streamChat, testConnection, toApiMessages } from "../src/ai/client";
import type { ChatMessage, ToolSpec } from "../src/ai/types";

/** 构造一个逐块输出的 SSE 流式响应 */
function sseResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
  return new Response(stream, { status });
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status });
}

const noopTools: ToolSpec[] = [];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("normalizeBaseUrl", () => {
  it("去掉结尾斜杠与空白", () => {
    expect(normalizeBaseUrl("  http://localhost:11434/v1/ ")).toBe("http://localhost:11434/v1");
    expect(normalizeBaseUrl("https://api.example.com/v1///")).toBe("https://api.example.com/v1");
  });
});

describe("toApiMessages", () => {
  it("映射普通消息与工具消息", () => {
    const msgs: ChatMessage[] = [
      { role: "system", content: "sys" },
      { role: "user", content: "hi" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "emit_question", arguments: "{}" }] },
      { role: "tool", content: "ok", toolCallId: "c1", name: "emit_question" },
    ];
    const out = toApiMessages(msgs);
    expect(out[0]).toEqual({ role: "system", content: "sys" });
    expect(out[2]).toMatchObject({
      role: "assistant",
      content: null,
      tool_calls: [{ id: "c1", type: "function", function: { name: "emit_question", arguments: "{}" } }],
    });
    expect(out[3]).toMatchObject({ role: "tool", tool_call_id: "c1", content: "ok", name: "emit_question" });
  });
});

describe("streamChat", () => {
  it("解析文本增量并返回完整 assistant 消息", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        sseResponse([
          'data: {"choices":[{"delta":{"content":"你"}}]}\n',
          'data: {"choices":[{"delta":{"content":"好"}}]}\n\ndata: [DONE]\n\n',
        ]),
      ),
    );
    const pieces: string[] = [];
    const msg = await streamChat(
      { baseUrl: "http://x/v1", apiKey: "k", model: "m" },
      [{ role: "user", content: "hi" }],
      noopTools,
      { onText: (d) => pieces.push(d) },
    );
    expect(pieces).toEqual(["你", "好"]);
    expect(msg.role).toBe("assistant");
    expect(msg.content).toBe("你好");
    expect(msg.toolCalls).toBeUndefined();
  });

  it("累积分片的工具调用并在结束时触发回调", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        sseResponse([
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"emit_ques","arguments":""}}]}}]}\n',
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"tion","arguments":"{\\"word\\":"}}]}}]}\n',
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"apple\\"}"}}]}}]}\n',
          "data: [DONE]\n\n",
        ]),
      ),
    );
    const calls: string[] = [];
    const msg = await streamChat(
      { baseUrl: "http://x/v1", apiKey: "", model: "m" },
      [{ role: "user", content: "hi" }],
      noopTools,
      { onToolCall: (c) => calls.push(c.name) },
    );
    expect(msg.toolCalls).toHaveLength(1);
    expect(msg.toolCalls?.[0]).toEqual({
      id: "call_1",
      name: "emit_question",
      arguments: '{"word":"apple"}',
    });
    expect(calls).toEqual(["emit_question"]);
  });

  it("跳过无法解析的行，兼容弱服务", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        sseResponse([
          "data: not-json\n",
          ": heartbeat\n",
          'data: {"choices":[{"delta":{"content":"ok"}}]}\n',
          "data: [DONE]\n",
        ]),
      ),
    );
    const msg = await streamChat({ baseUrl: "http://x/v1", apiKey: "", model: "m" }, [], noopTools);
    expect(msg.content).toBe("ok");
  });

  it("非 2xx 抛出带状态码的 AiError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: "bad key" }, 401)));
    await expect(
      streamChat({ baseUrl: "http://x/v1", apiKey: "bad", model: "m" }, [], noopTools),
    ).rejects.toMatchObject({ name: "AiError", status: 401 });
  });

  it("网络错误包装为 AiError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    await expect(
      streamChat({ baseUrl: "http://x/v1", apiKey: "", model: "m" }, [], noopTools),
    ).rejects.toBeInstanceOf(AiError);
  });

  it("有 key 时带 Authorization，无 key 时不带", async () => {
    const fetchMock = vi.fn(async () => sseResponse(["data: [DONE]\n"]));
    vi.stubGlobal("fetch", fetchMock);
    await streamChat({ baseUrl: "http://x/v1", apiKey: "sk-1", model: "m" }, [], noopTools);
    const headers1 = (fetchMock.mock.calls[0] as unknown[])[1] as RequestInit;
    expect((headers1.headers as Record<string, string>).Authorization).toBe("Bearer sk-1");

    await streamChat({ baseUrl: "http://x/v1", apiKey: "", model: "m" }, [], noopTools);
    const headers2 = (fetchMock.mock.calls[1] as unknown[])[1] as RequestInit;
    expect((headers2.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("跨块切开的 data 行也能正确解析", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        sseResponse([
          'data: {"choices":[{"delta":{"con',
          'tent":"跨块"}}]}\n',
          "data: [DONE]\n",
        ]),
      ),
    );
    const msg = await streamChat({ baseUrl: "http://x/v1", apiKey: "", model: "m" }, [], noopTools);
    expect(msg.content).toBe("跨块");
  });
});

describe("testConnection", () => {
  it("成功时静默返回", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ choices: [] })));
    await expect(testConnection({ baseUrl: "http://x/v1", apiKey: "", model: "m" })).resolves.toBeUndefined();
  });

  it("失败时抛 AiError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: "nope" }, 404)));
    await expect(testConnection({ baseUrl: "http://x/v1", apiKey: "", model: "m" })).rejects.toBeInstanceOf(AiError);
  });
});
