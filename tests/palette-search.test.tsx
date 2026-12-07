// @vitest-environment jsdom
/**
 * 命令面板（G1）+ 全文搜索（G2）回归测试：
 * 1) searchAll：关键词匹配 / 大小写不敏感 / 多关键词全部命中优先 / limit / 空查询与查不到返回 [] /
 *    会话正文只扫前 200 条消息；
 * 2) CommandPalette：open=false 不渲染、打开渲染并聚焦输入框、输入过滤（命令置顶与结果混排）、
 *    ↑↓ + Enter 跳转（mock useNavigate 断言）、点击行跳转、Esc 关闭、空态一行灰字；
 * 3) SearchPage：空态文案、结果列表、chips 筛选、点击行跳转。
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ModelRecord,
  NoteRecord,
  PropositionRecord,
  SessionRecord,
  StoredMessage,
  WordRecord,
} from "../src/store/db";

const nav = vi.hoisted(() => ({ navigate: vi.fn() }));

const state = vi.hoisted(() => ({
  sessions: [] as SessionRecord[],
  words: [] as WordRecord[],
  notes: [] as NoteRecord[],
  propositions: [] as PropositionRecord[],
  models: [] as ModelRecord[],
}));

// 只替换 useNavigate，其余（MemoryRouter 等）保留真实实现
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return { ...actual, useNavigate: () => nav.navigate };
});

vi.mock("../src/store/db", () => ({
  listSessions: vi.fn(async () => state.sessions),
  getSession: vi.fn(async (id: string) => state.sessions.find((s) => s.id === id)),
  listWords: vi.fn(async () => state.words),
  listNotes: vi.fn(async () => state.notes),
  listPropositions: vi.fn(async () => state.propositions),
  listModels: vi.fn(async () => state.models),
}));

import { CommandPalette } from "../src/components/CommandPalette";
import SearchPage from "../src/pages/SearchPage";
import { searchAll } from "../src/utils/searchIndex";

/* ---------------- 测试数据 ---------------- */

const linearSession: SessionRecord = {
  id: "s1",
  title: "线性代数第一课",
  goal: "理解矩阵",
  phase: "teach",
  messages: [
    { role: "user", content: "什么是矩阵？" },
    { role: "assistant", content: "矩阵用行和列组织数据。" },
  ],
  createdAt: 1000,
  updatedAt: 2000,
  trackId: 1,
};

// 超过 200 条消息：索引 150 在扫描范围、索引 210 在范围外
const bigSession: SessionRecord = {
  id: "s2",
  title: "大会话",
  goal: "",
  phase: "teach",
  messages: Array.from({ length: 220 }, (_, i): StoredMessage =>
    i === 150
      ? { role: "assistant", content: "未超纲 visible" }
      : i === 210
        ? { role: "assistant", content: "超纲词 hidden" }
        : { role: "assistant", content: `第 ${i} 条消息` },
  ),
  createdAt: 500,
  updatedAt: 600,
  trackId: 1,
};

const wordRecursion: WordRecord = {
  id: 1,
  word: "recursion",
  meaning: "递归的方法",
  usage: [{ en: "Recursion breaks problems into smaller ones" }],
  createdAt: 1,
  status: "learning",
  errorCount: 0,
  favorite: false,
  trackId: 2,
};

const wordMatrix: WordRecord = {
  id: 2,
  word: "matrix",
  meaning: "矩阵",
  usage: [{ en: "A matrix is a grid of numbers" }],
  createdAt: 2,
  status: "learning",
  errorCount: 0,
  favorite: false,
  trackId: 2,
};

const noteRecursion: NoteRecord = {
  id: 11,
  text: "今天复习了递归",
  anchor: "SICP 第一章",
  sourceType: "manual",
  createdAt: 3000,
};

const notePractice: NoteRecord = {
  id: 12,
  text: "课堂笔记：今日练习要点",
  anchor: "第 3 讲",
  sourceType: "material",
  sourceId: "m1",
  trackId: 1,
  createdAt: 2500,
};

const propMatrix: PropositionRecord = {
  id: 21,
  text: "矩阵乘法不满足交换律",
  kind: "concept",
  dependsOn: [],
  createdAt: 5,
  understood: false,
  trackId: 1,
};

const modelFeynman: ModelRecord = {
  id: 31,
  title: "费曼技巧",
  alt: "Feynman Technique",
  svg: "<svg></svg>",
  createdAt: 9,
};

beforeEach(() => {
  vi.clearAllMocks();
  state.sessions = [linearSession, bigSession];
  state.words = [wordRecursion, wordMatrix];
  state.notes = [noteRecursion, notePractice];
  state.propositions = [propMatrix];
  state.models = [modelFeynman];
});

afterEach(() => cleanup());

/* ---------------- searchAll ---------------- */

describe("searchAll 全文检索", () => {
  it("关键词匹配：命中条目返回正确标题/路由，并生成带【】标记的片段", async () => {
    const hits = await searchAll("递归");
    expect(hits.map((h) => h.href).sort()).toEqual(["/notes", "/words"]);

    const note = hits.find((h) => h.kind === "note");
    expect(note?.title).toBe("今天复习了递归");
    expect(note?.excerpt).toContain("【递归】");

    const word = hits.find((h) => h.kind === "word");
    expect(word?.title).toBe("recursion");
    expect(word?.score).toBeGreaterThan(0);
  });

  it("大小写不敏感", async () => {
    const lower = await searchAll("recursion");
    const upper = await searchAll("RECURSION");
    const mixed = await searchAll("ReCuRsIoN");
    expect(lower).toHaveLength(1);
    expect(lower[0].kind).toBe("word");
    expect(upper.map((h) => h.href)).toEqual(lower.map((h) => h.href));
    expect(mixed.map((h) => h.title)).toEqual(lower.map((h) => h.title));
  });

  it("多关键词空格分隔：全部命中的排在部分命中之前，部分命中仍保留", async () => {
    const hits = await searchAll("矩阵 乘法");
    // 只有知识点两个词都命中；会话与单词只命中「矩阵」
    expect(hits.map((h) => h.href)).toEqual(["/graph", "/session/s1", "/words"]);
    expect(hits[0].kind).toBe("proposition");
    expect(hits[0].score).toBeGreaterThan(hits[1].score);
  });

  it("limit 生效；空查询与查不到都返回 []", async () => {
    expect(await searchAll("矩阵", 1)).toHaveLength(1);
    expect(await searchAll("")).toEqual([]);
    expect(await searchAll("   ")).toEqual([]);
    expect(await searchAll("绝对没有这个词组")).toEqual([]);
  });

  it("会话正文只扫描前 200 条消息", async () => {
    const visible = await searchAll("未超纲");
    expect(visible.map((h) => h.href)).toContain("/session/s2");
    expect(await searchAll("超纲词")).toEqual([]);
  });
});

/* ---------------- CommandPalette ---------------- */

function renderPalette(onClose: () => void): HTMLInputElement {
  render(
    <MemoryRouter>
      <CommandPalette open={true} onClose={onClose} />
    </MemoryRouter>,
  );
  return screen.getByRole("textbox") as HTMLInputElement;
}

describe("命令面板 CommandPalette", () => {
  it("open=false 渲染 null", () => {
    const { container } = render(
      <MemoryRouter>
        <CommandPalette open={false} onClose={vi.fn()} />
      </MemoryRouter>,
    );
    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("打开后渲染输入框并自动聚焦，静态命令置顶可见", () => {
    const input = renderPalette(vi.fn());
    expect(document.activeElement).toBe(input);
    expect(screen.getByText("今日练习")).toBeTruthy();
    expect(screen.getByText("添加学习内容")).toBeTruthy();
    expect(screen.getByText("设置")).toBeTruthy();
  });

  it("输入过滤：命令与检索结果混排，命令置顶；不匹配的命令隐藏", async () => {
    renderPalette(vi.fn());
    const input = screen.getByRole("textbox");

    // 「笔记」同时命中命令与一条笔记：命令在前
    fireEvent.change(input, { target: { value: "笔记" } });
    await waitFor(() => expect(screen.getByText("课堂笔记：今日练习要点")).toBeTruthy());
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(options[0].textContent).toContain("命令");
    expect(options[0].textContent).toContain("笔记");
    expect(options[1].textContent).toContain("课堂笔记");

    // 换成「递归」：命令不再匹配，只剩检索结果
    fireEvent.change(input, { target: { value: "递归" } });
    await waitFor(() => expect(screen.getByText("今天复习了递归")).toBeTruthy());
    expect(screen.getByText("recursion")).toBeTruthy();
    expect(screen.queryByText("今日练习")).toBeNull();
  });

  it("Enter 跳转当前选中项，↑↓ 移动选择", async () => {
    const onClose = vi.fn();
    const input = renderPalette(onClose);

    fireEvent.change(input, { target: { value: "递归" } });
    await waitFor(() => expect(screen.getByText("今天复习了递归")).toBeTruthy());

    // 默认选中首行（笔记）
    fireEvent.keyDown(input, { key: "Enter" });
    expect(nav.navigate).toHaveBeenCalledWith("/notes");
    expect(onClose).toHaveBeenCalled();

    // ↓ 移到第二行（单词）再回车
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(nav.navigate).toHaveBeenCalledWith("/words");
  });

  it("点击行也跳转", async () => {
    const onClose = vi.fn();
    const input = renderPalette(onClose);

    fireEvent.change(input, { target: { value: "递归" } });
    await waitFor(() => expect(screen.getByText("recursion")).toBeTruthy());

    fireEvent.click(screen.getByText("recursion"));
    expect(nav.navigate).toHaveBeenCalledWith("/words");
    expect(onClose).toHaveBeenCalled();
  });

  it("Esc 关闭面板", () => {
    const onClose = vi.fn();
    const input = renderPalette(onClose);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(nav.navigate).not.toHaveBeenCalled();
  });

  it("无结果时一行灰字空态", async () => {
    renderPalette(vi.fn());
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "zzzzz" } });
    await waitFor(() => expect(screen.getByText("没有找到相关内容")).toBeTruthy());
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });
});

/* ---------------- SearchPage ---------------- */

function renderSearch(): void {
  render(
    <MemoryRouter>
      <SearchPage />
    </MemoryRouter>,
  );
}

describe("搜索页 SearchPage", () => {
  it("空态提示", () => {
    renderSearch();
    expect(screen.getByText("搜课程内容、单词、笔记……")).toBeTruthy();
  });

  it("输入后展示结果列表，chips 可按类型筛选", async () => {
    renderSearch();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "矩阵" } });

    await waitFor(() => expect(screen.getByText("矩阵乘法不满足交换律")).toBeTruthy());
    expect(screen.getByText("线性代数第一课")).toBeTruthy();
    expect(screen.getByText("matrix")).toBeTruthy();

    // 只看图谱
    fireEvent.click(screen.getByRole("button", { name: "图谱" }));
    expect(screen.getByText("矩阵乘法不满足交换律")).toBeTruthy();
    expect(screen.queryByText("线性代数第一课")).toBeNull();
    expect(screen.queryByText("matrix")).toBeNull();

    // 只看单词
    fireEvent.click(screen.getByRole("button", { name: "单词" }));
    expect(screen.getByText("matrix")).toBeTruthy();
    expect(screen.queryByText("矩阵乘法不满足交换律")).toBeNull();

    // 回到全部
    fireEvent.click(screen.getByRole("button", { name: "全部" }));
    expect(screen.getByText("线性代数第一课")).toBeTruthy();
    expect(screen.getByText("矩阵乘法不满足交换律")).toBeTruthy();
    expect(screen.getByText("matrix")).toBeTruthy();
  });

  it("点击结果行跳转目标路由", async () => {
    renderSearch();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "递归" } });
    await waitFor(() => expect(screen.getByText("recursion")).toBeTruthy());

    fireEvent.click(screen.getByText("recursion"));
    expect(nav.navigate).toHaveBeenCalledWith("/words");
  });

  it("查不到时提示没有找到相关内容", async () => {
    renderSearch();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "zzzzz" } });
    await waitFor(() => expect(screen.getByText("没有找到相关内容")).toBeTruthy());
  });
});
