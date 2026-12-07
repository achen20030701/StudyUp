// @vitest-environment jsdom
/**
 * 图解画廊回归测试：
 * 1) 全部视图收齐两个会话的 2 张图；
 * 2) 筛「复述对比」只剩复述那张（筛「讲解图」反之）；
 * 3) 出处链接指回 /session/:id；
 * 4) 没有数据时显示空态；
 * 另覆盖：单会话取失败跳过不炸、卡片多时先渲染 40 张再「加载更多」。
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredDiagram } from "../src/diagram/schema";
import type { SessionRecord, SessionSummary } from "../src/store/db";

vi.mock("../src/store/db", () => ({
  listSessions: vi.fn(),
  getSession: vi.fn(),
}));

// DiagramView 换成渲染 title 的简单 div，便于断言（真图渲染与本页无关）
vi.mock("../src/components/DiagramView", () => ({
  DiagramView: ({ diagram }: { diagram: { title: string } }) => (
    <div data-testid="diagram-view">{diagram.title}</div>
  ),
}));

import GalleryPage from "../src/pages/GalleryPage";
import { getSession, listSessions } from "../src/store/db";

const SVG = '<svg viewBox="0 0 100 100"><rect data-step="1" x="1" y="1" width="10" height="10"/></svg>';

const explainDiagram: StoredDiagram = {
  kind: "draw",
  title: "矩阵乘法图解",
  alt: "行列视角看矩阵乘法",
  svg: SVG,
};

const compareDiagram: StoredDiagram = {
  kind: "draw",
  title: "复述对比：特征值理解",
  svg: SVG,
};

// 会话一：普通讲解图
const sessionA: SessionRecord = {
  id: "s1",
  title: "线性代数第一课",
  goal: "看懂矩阵乘法",
  phase: "teach",
  messages: [
    { role: "user", content: "给我讲讲矩阵乘法" },
    { role: "assistant", content: "好，先看这张图。", diagrams: [explainDiagram] },
  ],
  createdAt: 1,
  updatedAt: 2,
};

// 会话二："[复述]" 用户消息之后 assistant 上的图是复述对比图
const sessionB: SessionRecord = {
  id: "s2",
  title: "特征值复习",
  goal: "讲清特征值",
  phase: "teach",
  messages: [
    { role: "user", content: "继续讲特征值" },
    { role: "assistant", content: "先听我讲一遍。", diagrams: [] },
    { role: "user", content: "[复述] 我觉得特征值就是缩放倍数" },
    { role: "assistant", content: "对了一半，看对比图。", diagrams: [compareDiagram] },
  ],
  createdAt: 3,
  updatedAt: 4,
};

// 与 store 里 listSessions 的真实返回形状一致（去掉 messages）
function summaryOf(rec: SessionRecord): SessionSummary {
  return {
    id: rec.id,
    title: rec.title,
    goal: rec.goal,
    phase: rec.phase,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    trackId: rec.trackId,
  };
}

function renderGallery(): void {
  render(
    <MemoryRouter>
      <GalleryPage />
    </MemoryRouter>,
  );
}

// 当前渲染出来的图（走 mock 的 DiagramView，卡片底部图题不算）
function diagramTitles(): string[] {
  return screen.queryAllByTestId("diagram-view").map((el) => el.textContent ?? "");
}

describe("图解画廊", () => {
  beforeEach(() => {
    vi.mocked(listSessions)
      .mockReset()
      .mockResolvedValue([summaryOf(sessionA), summaryOf(sessionB)]);
    vi.mocked(getSession)
      .mockReset()
      .mockImplementation(async (id) => {
        if (id === "s1") return sessionA;
        if (id === "s2") return sessionB;
        return undefined;
      });
  });

  afterEach(() => {
    cleanup();
    vi.mocked(listSessions).mockReset();
    vi.mocked(getSession).mockReset();
  });

  it("全部视图收齐两个会话的 2 张图", async () => {
    renderGallery();
    await waitFor(() => expect(diagramTitles()).toHaveLength(2));
    expect(diagramTitles()).toEqual(["矩阵乘法图解", "复述对比：特征值理解"]);
    // 复述那张带「复述对比」标签（筛选条里也有同名 chip，所以至少 2 处出现）
    expect(screen.getAllByText("复述对比").length).toBeGreaterThanOrEqual(2);
  });

  it("筛「复述对比」只剩 1 张", async () => {
    renderGallery();
    await waitFor(() => expect(diagramTitles()).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: "复述对比" }));
    await waitFor(() => expect(diagramTitles()).toEqual(["复述对比：特征值理解"]));
    expect(screen.queryByText("矩阵乘法图解")).toBeNull();
  });

  it("筛「讲解图」只剩讲解那张", async () => {
    renderGallery();
    await waitFor(() => expect(diagramTitles()).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: "讲解图" }));
    await waitFor(() => expect(diagramTitles()).toEqual(["矩阵乘法图解"]));
    expect(screen.queryByText("复述对比：特征值理解")).toBeNull();
  });

  it("出处链接回到对应会话", async () => {
    renderGallery();
    await waitFor(() => expect(screen.getAllByRole("link", { name: "回到这节课" })).toHaveLength(2));
    const hrefs = screen
      .getAllByRole("link", { name: "回到这节课" })
      .map((a) => a.getAttribute("href"));
    expect(hrefs.sort()).toEqual(["/session/s1", "/session/s2"]);
  });

  it("没有数据时显示空态", async () => {
    vi.mocked(listSessions).mockResolvedValue([]);
    renderGallery();
    await waitFor(() =>
      expect(screen.getByText("还没有图解。上课时 AI 会把模型画出来，图都会收在这里。")).toBeTruthy(),
    );
    expect(screen.queryAllByRole("link", { name: "回到这节课" })).toHaveLength(0);
  });

  it("单个会话取失败时跳过不炸", async () => {
    vi.mocked(getSession).mockImplementation(async (id) => {
      if (id === "s1") return sessionA;
      throw new Error("会话损坏");
    });
    renderGallery();
    await waitFor(() => expect(diagramTitles()).toEqual(["矩阵乘法图解"]));
  });

  it("卡片多时先渲染 40 张，「加载更多」再放行", async () => {
    const many: SessionRecord = {
      ...sessionA,
      id: "s-many",
      title: "长会话",
      messages: Array.from({ length: 45 }, (_, i) => ({
        role: "assistant" as const,
        content: `第 ${i} 张`,
        diagrams: [{ kind: "draw" as const, title: `图 ${i}`, svg: SVG }],
      })),
    };
    vi.mocked(listSessions).mockResolvedValue([summaryOf(many)]);
    vi.mocked(getSession).mockImplementation(async (id) => (id === "s-many" ? many : undefined));
    renderGallery();
    await waitFor(() => expect(diagramTitles()).toHaveLength(40));
    expect(diagramTitles()).toContain("图 39");
    expect(diagramTitles()).not.toContain("图 40");
    fireEvent.click(screen.getByRole("button", { name: "加载更多" }));
    await waitFor(() => expect(diagramTitles()).toHaveLength(45));
  });
});
