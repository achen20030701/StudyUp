import { afterEach, describe, expect, it, vi } from "vitest";
import { AiError } from "../src/ai/client";
import { webSearch } from "../src/ai/search";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("webSearch（Tavily）", () => {
  it("格式化搜索结果为标题+链接+摘要", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            results: [
              { title: "FSRS 算法", url: "https://example.com/fsrs", content: "间隔重复调度算法……" },
              { title: "第二条", url: "https://example.com/2", content: "摘要2" },
            ],
          }),
          { status: 200 },
        ),
      ),
    );
    const out = await webSearch({ provider: "tavily", apiKey: "k" }, "FSRS");
    expect(out).toContain("1. FSRS 算法");
    expect(out).toContain("https://example.com/fsrs");
    expect(out).toContain("2. 第二条");
  });

  it("空搜索词直接返回提示", async () => {
    const out = await webSearch({ provider: "tavily", apiKey: "k" }, "   ");
    expect(out).toContain("搜索词为空");
  });

  it("没有 key 抛 AiError", async () => {
    await expect(webSearch({ provider: "tavily", apiKey: "" }, "q")).rejects.toBeInstanceOf(AiError);
  });

  it("非 2xx 抛 AiError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    await expect(webSearch({ provider: "tavily", apiKey: "bad" }, "q")).rejects.toBeInstanceOf(AiError);
  });

  it("无结果时给出说明", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ results: [] }), { status: 200 })));
    const out = await webSearch({ provider: "tavily", apiKey: "k" }, "xyz");
    expect(out).toContain("没有找到");
  });
});

describe("webSearch（Brave）", () => {
  it("解析 web.results 并带 token 请求头", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ web: { results: [{ title: "T", url: "https://b.example", description: "D" }] } }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const out = await webSearch({ provider: "brave", apiKey: "br-key" }, "query");
    expect(out).toContain("1. T");
    const init = (fetchMock.mock.calls[0] as unknown[])[1] as RequestInit;
    expect((init.headers as Record<string, string>)["X-Subscription-Token"]).toBe("br-key");
  });
});
