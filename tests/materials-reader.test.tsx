// @vitest-environment jsdom
/**
 * MaterialsReader 阅读器回归：
 * 1) 渲染 chunks：段落正文 + 页码小标「第 N 页」，顶栏书名/格式 Tag/原文链接；
 * 2) 章节下拉定位到 startChunk：scrollIntoView 被调 + 该段出现高亮（bg-pine-soft）；
 * 3) 选中 2~300 字浮出「问老师 / 存为笔记」工具条（挂在选区所在段落下方），过短/过长不出；
 * 4) 「存为笔记」调 addNote（text/anchor/sourceType/sourceId/trackId 全对）→ 按钮转「已记 ✓」+ onSavedNote；
 * 5) 「问老师」回调 onAsk 带选中文本；
 * 6) initialChunk 落点：滚动定位并高亮，1.5s 后淡出还原；
 * 7) 超过 60 段分片加载（首屏 60，「继续加载」每次 +60），initialChunk 超出范围时自动加载到包含它。
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/store/db", () => ({
  addNote: vi.fn(async () => 1),
}));

import { addNote, type MaterialRecord } from "../src/store/db";
import { MaterialsReader } from "../src/components/MaterialsReader";

const material: MaterialRecord = {
  id: 7,
  trackId: 3,
  title: "认知心理学导论",
  format: "pdf",
  chunks: [
    { page: 1, text: "注意是认知加工的门户。" },
    { page: 2, text: "选择性注意决定了我们能感知到什么。" },
    { page: 3, text: "持续性注意与疲劳密切相关。" },
  ],
  importedAt: 1700000000000,
  chapters: [
    { title: "第一章 注意", startChunk: 0 },
    { title: "第二章 记忆", startChunk: 2 },
  ],
  sourceUrl: "https://example.com/cognitive-psychology",
};

/** 造 count 段的长文资料（验证分片加载） */
function longMaterial(count: number): MaterialRecord {
  return {
    id: 8,
    trackId: 1,
    title: "长文资料",
    format: "txt",
    chunks: Array.from({ length: count }, (_, i) => ({
      text: `第${i}段：用于分片渲染测试的正文内容。`,
    })),
    importedAt: 1700000000000,
  };
}

/** jsdom 无真实选区：伪造 getSelection（带锚点，用于识别选区所在段落） */
function stubSelection(text: string, anchorNode: Node | null): void {
  const fake = {
    isCollapsed: false,
    anchorNode,
    toString: () => text,
  } as unknown as Selection;
  window.getSelection = () => fake;
}

beforeEach(() => {
  // jsdom 没有 scrollIntoView
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(addNote).mockClear().mockResolvedValue(1);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("MaterialsReader 阅读器", () => {
  it("渲染 chunks、页码小标与顶栏（书名/格式 Tag/原文链接/章节项）", () => {
    render(<MaterialsReader material={material} />);
    expect(screen.getByText("认知心理学导论")).toBeTruthy();
    expect(screen.getByText("PDF")).toBeTruthy();
    expect(screen.getByText("注意是认知加工的门户。")).toBeTruthy();
    expect(screen.getByText("选择性注意决定了我们能感知到什么。")).toBeTruthy();
    expect(screen.getByText("持续性注意与疲劳密切相关。")).toBeTruthy();
    expect(screen.getByText("第 1 页")).toBeTruthy();
    expect(screen.getByText("第 2 页")).toBeTruthy();
    expect(screen.getByText("第 3 页")).toBeTruthy();
    expect(screen.getByText("原文链接").getAttribute("href")).toBe(
      "https://example.com/cognitive-psychology",
    );
    expect(screen.getByText("第一章 注意")).toBeTruthy();
    expect(screen.getByText("第二章 记忆")).toBeTruthy();
  });

  it("章节下拉定位到 startChunk：滚动并高亮该段", () => {
    const { container } = render(<MaterialsReader material={material} />);
    fireEvent.change(screen.getByLabelText("章节导航"), { target: { value: "1" } });
    expect((screen.getByLabelText("章节导航") as HTMLSelectElement).value).toBe("1");
    expect(vi.mocked(Element.prototype.scrollIntoView)).toHaveBeenCalled();
    // 第二章 startChunk=2
    expect(container.querySelector('[data-chunk="2"]')?.className).toContain("bg-pine-soft");
    expect(container.querySelector('[data-chunk="0"]')?.className).not.toContain("bg-pine-soft");
  });

  it("选中 2~300 字浮出「问老师 / 存为笔记」工具条，挂在选区所在段落下方", () => {
    render(<MaterialsReader material={material} />);
    const p = screen.getByText("选择性注意决定了我们能感知到什么。");
    stubSelection("选择性注意决定了我们能感知到什么", p.firstChild);
    fireEvent.mouseUp(p);
    expect(screen.getByText("问老师")).toBeTruthy();
    expect(screen.getByText("存为笔记")).toBeTruthy();
    // 工具条在段落（data-chunk=1）内部，即段落下方
    expect(screen.getByText("问老师").closest("[data-chunk]")?.getAttribute("data-chunk")).toBe("1");
  });

  it("选中过短（1 字）或过长（>300 字）不出工具条", () => {
    render(<MaterialsReader material={material} />);
    const p = screen.getByText("注意是认知加工的门户。");
    stubSelection("注", p.firstChild);
    fireEvent.mouseUp(p);
    expect(screen.queryByText("问老师")).toBeNull();
    stubSelection("字".repeat(301), p.firstChild);
    fireEvent.mouseUp(p);
    expect(screen.queryByText("问老师")).toBeNull();
  });

  it("「问老师」回调 onAsk 带选中文本", () => {
    const onAsk = vi.fn<(quote: string) => void>();
    render(<MaterialsReader material={material} onAsk={onAsk} />);
    const p = screen.getByText("持续性注意与疲劳密切相关。");
    stubSelection("持续性注意与疲劳密切相关", p.firstChild);
    fireEvent.mouseUp(p);
    fireEvent.click(screen.getByText("问老师"));
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(onAsk).toHaveBeenCalledWith("持续性注意与疲劳密切相关");
  });

  it("「存为笔记」调 addNote 落库（锚书名/来源正确）并转「已记 ✓」，回调 onSavedNote", async () => {
    const onSavedNote = vi.fn<(text: string) => void>();
    render(<MaterialsReader material={material} onSavedNote={onSavedNote} />);
    const p = screen.getByText("注意是认知加工的门户。");
    stubSelection("注意是认知加工的门户", p.firstChild);
    fireEvent.mouseUp(p);
    fireEvent.click(screen.getByText("存为笔记"));
    expect(vi.mocked(addNote)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(addNote)).toHaveBeenCalledWith({
      text: "注意是认知加工的门户",
      anchor: "认知心理学导论",
      sourceType: "material",
      sourceId: "7",
      trackId: 3,
    });
    await waitFor(() => expect(screen.getByText("已记 ✓")).toBeTruthy());
    expect(screen.queryByText("存为笔记")).toBeNull();
    expect(onSavedNote).toHaveBeenCalledWith("注意是认知加工的门户");
  });

  it("initialChunk 落点：滚动定位并高亮，1.5s 后淡出还原", () => {
    vi.useFakeTimers();
    const view = render(<MaterialsReader material={material} initialChunk={0} />);
    expect(view.container.querySelector('[data-chunk="0"]')?.className).toContain("bg-pine-soft");
    // initialChunk 变化（D2 引用跳转到第 3 段）
    view.rerender(<MaterialsReader material={material} initialChunk={2} />);
    expect(vi.mocked(Element.prototype.scrollIntoView)).toHaveBeenCalled();
    expect(view.container.querySelector('[data-chunk="2"]')?.className).toContain("bg-pine-soft");
    expect(view.container.querySelector('[data-chunk="0"]')?.className).not.toContain("bg-pine-soft");
    // 1.5s 后淡出
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(view.container.querySelector('[data-chunk="2"]')?.className).not.toContain("bg-pine-soft");
  });

  it("超过 60 段分片加载：首屏 60 段，「继续加载」每次 +60", () => {
    const big = longMaterial(150);
    const { container } = render(<MaterialsReader material={big} />);
    expect(container.querySelectorAll("[data-chunk]").length).toBe(60);
    fireEvent.click(screen.getByText("继续加载"));
    expect(container.querySelectorAll("[data-chunk]").length).toBe(120);
    fireEvent.click(screen.getByText("继续加载"));
    expect(container.querySelectorAll("[data-chunk]").length).toBe(150);
    expect(screen.queryByText("继续加载")).toBeNull();
  });

  it("initialChunk 超出已渲染范围时自动加载到包含它", () => {
    const big = longMaterial(150);
    const { container } = render(<MaterialsReader material={big} initialChunk={75} />);
    expect(container.querySelector('[data-chunk="75"]')).toBeTruthy();
    expect(container.querySelectorAll("[data-chunk]").length).toBe(120);
  });
});
