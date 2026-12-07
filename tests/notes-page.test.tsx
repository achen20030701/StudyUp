// @vitest-environment jsdom
/**
 * 笔记页（S11）回归测试：
 * 1) 列表渲染 + 学习内容/来源筛选；
 * 2) 删除需二次确认，确认后调 deleteNote 并从列表消失，取消不动；
 * 3) 导出 Markdown：Blob 内容含 `## 标题` 与 `（出处：…）`，且只导出当前筛选（mock URL.createObjectURL 捕获 Blob）；
 * 4) 手动添加调 addNote（trim 后、sourceType "manual"）并刷新出新笔记；
 * 5) 空态文案；
 * 另覆盖出处回链：资料 → /track/:id/materials，课程 → /session/:id。
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NoteRecord, TrackRecord } from "../src/store/db";

// vi.mock 工厂会被提升，只能引用 vi.hoisted 初始化的状态，不能引用普通文件级变量
const state = vi.hoisted(() => ({
  notes: [] as NoteRecord[],
  tracks: [] as TrackRecord[],
  nextId: 100,
}));

vi.mock("../src/store/db", () => ({
  addNote: vi.fn(async (input: Omit<NoteRecord, "id" | "createdAt"> & Partial<NoteRecord>) => {
    const id = state.nextId++;
    state.notes = [
      {
        id,
        text: input.text,
        anchor: input.anchor,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        trackId: input.trackId,
        createdAt: input.createdAt ?? Date.now(),
      },
      ...state.notes,
    ];
    return id;
  }),
  listNotes: vi.fn(async (trackId?: number) =>
    state.notes
      .filter((n) => trackId === undefined || n.trackId === trackId)
      .sort((a, b) => b.createdAt - a.createdAt),
  ),
  deleteNote: vi.fn(async (id: number) => {
    state.notes = state.notes.filter((n) => n.id !== id);
  }),
  listTracks: vi.fn(async () => state.tracks),
}));

import NotesPage from "../src/pages/NotesPage";
import { addNote, deleteNote, listNotes } from "../src/store/db";

const trackA: TrackRecord = {
  id: 1,
  title: "线性代数",
  kind: "general",
  goal: "",
  createdAt: 1,
  updatedAt: 1,
};
const trackB: TrackRecord = {
  id: 2,
  title: "英语",
  kind: "english",
  goal: "",
  createdAt: 2,
  updatedAt: 2,
};

const materialNote: NoteRecord = {
  id: 11,
  text: "递归的本质是把问题分解成更小的同类问题",
  anchor: "SICP 第 1 章",
  sourceType: "material",
  sourceId: "m1",
  trackId: 1,
  createdAt: 3000,
};
const sessionNote: NoteRecord = {
  id: 12,
  text: "特征值就是变换的缩放倍数",
  sourceType: "session",
  sourceId: "sess-1",
  trackId: 2,
  createdAt: 2000,
};
const manualNote: NoteRecord = {
  id: 13,
  text: "明天复习矩阵乘法",
  sourceType: "manual",
  trackId: 1,
  createdAt: 1000,
};

function renderNotes(): void {
  render(
    <MemoryRouter>
      <NotesPage />
    </MemoryRouter>,
  );
}

/** 读出下载 Blob 的文本（jsdom 的 FileReader 兼容性最好） */
function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("读取导出内容失败"));
    reader.readAsText(blob);
  });
}

describe("笔记页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.notes = [materialNote, sessionNote, manualNote];
    state.tracks = [trackA, trackB];
    state.nextId = 100;
    // 下载走 <a click>，jsdom 会尝试导航；这里只验证导出内容
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    Object.defineProperty(URL, "createObjectURL", { value: () => "blob:mock", configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: () => undefined, configurable: true });
  });
  afterEach(cleanup);

  it("列表渲染，学习内容与来源筛选联动", async () => {
    renderNotes();
    await screen.findByText(materialNote.text);
    expect(screen.getByText(sessionNote.text)).toBeTruthy();
    expect(screen.getByText(manualNote.text)).toBeTruthy();
    expect(vi.mocked(listNotes)).toHaveBeenCalled();

    // 学习内容筛「线性代数」：只剩 trackId 1 的两条
    fireEvent.change(screen.getByRole("combobox", { name: "学习内容" }), { target: { value: "1" } });
    expect(screen.queryByText(sessionNote.text)).toBeNull();
    expect(screen.getByText(materialNote.text)).toBeTruthy();
    expect(screen.getByText(manualNote.text)).toBeTruthy();

    // 来源筛「手动」：只剩手动那条
    fireEvent.click(screen.getByRole("button", { name: "手动" }));
    expect(screen.queryByText(materialNote.text)).toBeNull();
    expect(screen.getByText(manualNote.text)).toBeTruthy();

    // 回到全部 + 来源筛「课程」：只剩课程那条
    fireEvent.change(screen.getByRole("combobox", { name: "学习内容" }), { target: { value: "all" } });
    fireEvent.click(screen.getByRole("button", { name: "课程" }));
    expect(screen.getByText(sessionNote.text)).toBeTruthy();
    expect(screen.queryByText(materialNote.text)).toBeNull();
    expect(screen.queryByText(manualNote.text)).toBeNull();
  });

  it("出处回链：资料 → /track/:id/materials，课程 → /session/:id", async () => {
    renderNotes();
    await screen.findByText(materialNote.text);
    const materialLink = screen.getByRole("link", { name: "回到资料" });
    expect(materialLink.getAttribute("href")).toBe("/track/1/materials");
    const sessionLink = screen.getByRole("link", { name: "回到这节课" });
    expect(sessionLink.getAttribute("href")).toBe("/session/sess-1");
    // 手动笔记没有出处链接
    expect(screen.getAllByRole("link")).toHaveLength(2);
  });

  it("删除：确认后调 deleteNote 并从列表消失；取消不删", async () => {
    state.notes = [manualNote];
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderNotes();
    await screen.findByText(manualNote.text);

    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    expect(confirmSpy).toHaveBeenCalled();
    expect(vi.mocked(deleteNote)).not.toHaveBeenCalled();
    expect(screen.getByText(manualNote.text)).toBeTruthy();

    confirmSpy.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    await waitFor(() => expect(vi.mocked(deleteNote)).toHaveBeenCalledWith(13));
    await waitFor(() => expect(screen.queryByText(manualNote.text)).toBeNull());
  });

  it("导出 Markdown：含标题与出处，且只导出当前筛选", async () => {
    const blobs: Blob[] = [];
    Object.defineProperty(URL, "createObjectURL", {
      value: (blob: Blob) => {
        blobs.push(blob);
        return "blob:mock";
      },
      configurable: true,
    });
    renderNotes();
    await screen.findByText(materialNote.text);

    // 全部：三条都进导出
    fireEvent.click(screen.getByRole("button", { name: "导出 Markdown" }));
    await waitFor(() => expect(blobs).toHaveLength(1));
    const all = await readBlobText(blobs[0]);
    expect(all).toContain("## 递归的本质是把问题分解成更小的同类问题");
    expect(all).toContain("- 递归的本质是把问题分解成更小的同类问题（出处：SICP 第 1 章）");
    expect(all).toContain("- 特征值就是变换的缩放倍数（出处：课程）"); // 课程笔记没有锚点，出处按来源兜底
    expect(all).toContain("- 明天复习矩阵乘法（出处：手动）");
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalled();

    // 筛「资料」后：只有资料笔记进导出
    fireEvent.click(screen.getByRole("button", { name: "资料" }));
    fireEvent.click(screen.getByRole("button", { name: "导出 Markdown" }));
    await waitFor(() => expect(blobs).toHaveLength(2));
    const onlyMaterial = await readBlobText(blobs[1]);
    expect(onlyMaterial).toContain("- 递归的本质是把问题分解成更小的同类问题（出处：SICP 第 1 章）");
    expect(onlyMaterial).not.toContain("特征值");
    expect(onlyMaterial).not.toContain("明天复习");
  });

  it("手动添加：trim 后调 addNote（manual），保存后刷新出新笔记", async () => {
    renderNotes();
    await screen.findByText(materialNote.text);

    fireEvent.click(screen.getByRole("button", { name: "添加手动笔记" }));
    fireEvent.change(screen.getByRole("textbox", { name: "笔记内容" }), {
      target: { value: "  今晚复盘特征值  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(vi.mocked(addNote)).toHaveBeenCalledWith({ text: "今晚复盘特征值", sourceType: "manual" }));
    expect(await screen.findByText("今晚复盘特征值")).toBeTruthy();
    // 输入区收起
    expect(screen.queryByRole("textbox", { name: "笔记内容" })).toBeNull();
  });

  it("空态文案", async () => {
    state.notes = [];
    renderNotes();
    expect(
      await screen.findByText("还没有笔记。在资料里划一段文字点『存为笔记』，它就会出现在这。"),
    ).toBeTruthy();
  });
});
