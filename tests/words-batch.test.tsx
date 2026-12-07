// @vitest-environment jsdom
/**
 * 词本批量管理（S14）与拖拽导入（G4 词本侧）回归：
 * 1) 批量模式开合：开启后出现复选框与操作条，「完成」退出并清空选中，开关可再进出；
 * 2) 「全选/取消」与「已选 N」计数联动；
 * 3) 批量删除：window.confirm 确认后按选中 id 逐个 deleteWord，取消则不删；
 * 4) 批量「标为已掌握」逐个调 updateWord(id, { status: "mastered" })；
 * 5) 拖放词表文件显示提示并触发既有导入（断言 addWord），非词表类型给出提示；
 * 6) 闪卡 tab 不显示批量入口与操作条。
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/store/db", () => ({
  addWord: vi.fn(async () => 1),
  updateWord: vi.fn(async () => {}),
  deleteWord: vi.fn(async () => {}),
  listWords: vi.fn(async () => []),
  findErrorWords: vi.fn(async () => []),
  findFavorites: vi.fn(async () => []),
  findDueWords: vi.fn(async () => []),
  listTracks: vi.fn(async () => []),
}));

import {
  addWord,
  deleteWord,
  listTracks,
  listWords,
  updateWord,
  type WordRecord,
} from "../src/store/db";
import WordBookPage from "../src/pages/WordBookPage";

const wordsFixture: WordRecord[] = [
  {
    id: 9,
    word: "apply",
    meaning: "申请",
    usage: [{ en: "I applied for the job." }],
    createdAt: 1,
    status: "learning",
    errorCount: 2,
    favorite: false,
  },
  {
    id: 10,
    word: "banana",
    meaning: "香蕉",
    usage: [{ en: "I like bananas." }],
    createdAt: 2,
    status: "learning",
    errorCount: 0,
    favorite: false,
  },
  {
    id: 11,
    word: "cabin",
    meaning: "小屋",
    usage: [{ en: "A cabin in the woods." }],
    createdAt: 3,
    status: "learning",
    errorCount: 1,
    favorite: true,
  },
];

function renderWordBook(): void {
  render(
    <MemoryRouter>
      <WordBookPage />
    </MemoryRouter>,
  );
}

/** 等词卡渲染后进入批量模式 */
async function openBatchMode(): Promise<void> {
  await screen.findAllByRole("button", { name: "编辑" });
  fireEvent.click(screen.getByRole("button", { name: "批量管理" }));
}

/** 拖放文件：dataTransfer 用普通对象模拟（jsdom 无 DataTransfer 构造器） */
function dropFile(dropZone: Element, file: File): void {
  fireEvent.drop(dropZone, { dataTransfer: { files: [file] } as unknown as DataTransfer });
}

beforeEach(() => {
  vi.mocked(addWord).mockClear().mockResolvedValue(1);
  vi.mocked(updateWord).mockClear().mockResolvedValue(undefined);
  vi.mocked(deleteWord).mockClear().mockResolvedValue(undefined);
  vi.mocked(listWords).mockReset().mockResolvedValue(wordsFixture);
  vi.mocked(listTracks).mockReset().mockResolvedValue([]);
});

afterEach(cleanup);

describe("批量管理（S14）", () => {
  it("开合批量模式：出现复选框与操作条，「完成」退出并清空选中", async () => {
    renderWordBook();
    await openBatchMode();

    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    expect(screen.getByText("已选 0")).toBeTruthy();
    const bar = within(screen.getByTestId("batch-bar"));
    for (const name of ["标为已掌握", "移出错词本（errorCount 清零）", "收藏", "删除", "全选/取消", "完成"]) {
      expect(bar.getByRole("button", { name })).toBeTruthy();
    }

    // 勾选一张后计数联动，「完成」退出模式并清空
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 apply" }));
    expect(screen.getByText("已选 1")).toBeTruthy();
    fireEvent.click(bar.getByRole("button", { name: "完成" }));
    expect(screen.queryByTestId("batch-bar")).toBeNull();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);

    // 开关可再进再出
    fireEvent.click(screen.getByRole("button", { name: "批量管理" }));
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "批量管理" }));
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  });

  it("「全选/取消」与「已选 N」计数联动", async () => {
    renderWordBook();
    await openBatchMode();
    const bar = within(screen.getByTestId("batch-bar"));

    fireEvent.click(bar.getByRole("button", { name: "全选/取消" }));
    expect(screen.getByText("已选 3")).toBeTruthy();
    for (const checkbox of screen.getAllByRole("checkbox")) {
      expect((checkbox as HTMLInputElement).checked).toBe(true);
    }

    fireEvent.click(bar.getByRole("button", { name: "全选/取消" }));
    expect(screen.getByText("已选 0")).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: "选择 banana" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 cabin" }));
    expect(screen.getByText("已选 2")).toBeTruthy();
  });

  it("批量删除：confirm 确认后按选中 id 逐个 deleteWord，取消则不删", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderWordBook();
    await openBatchMode();
    const bar = within(screen.getByTestId("batch-bar"));

    fireEvent.click(screen.getByRole("checkbox", { name: "选择 apply" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 cabin" }));
    fireEvent.click(bar.getByRole("button", { name: "删除" }));

    await waitFor(() => expect(confirmSpy).toHaveBeenCalledTimes(1));
    expect(confirmSpy).toHaveBeenCalledWith("确定删除选中的 2 个词？");
    expect(vi.mocked(deleteWord)).not.toHaveBeenCalled();

    // 确认后 deleteWord 逐个（db 无 bulk），完成后清空选中
    confirmSpy.mockReturnValue(true);
    fireEvent.click(bar.getByRole("button", { name: "删除" }));
    await waitFor(() => expect(vi.mocked(deleteWord)).toHaveBeenCalledTimes(2));
    expect(vi.mocked(deleteWord).mock.calls.map((call) => call[0])).toEqual([9, 11]);
    await waitFor(() => expect(screen.getByText("已选 0")).toBeTruthy());
    confirmSpy.mockRestore();
  });

  it("批量「标为已掌握」逐个调 updateWord", async () => {
    renderWordBook();
    await openBatchMode();
    const bar = within(screen.getByTestId("batch-bar"));

    fireEvent.click(screen.getByRole("checkbox", { name: "选择 apply" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 banana" }));
    fireEvent.click(bar.getByRole("button", { name: "标为已掌握" }));

    await waitFor(() => expect(vi.mocked(updateWord)).toHaveBeenCalledTimes(2));
    expect(vi.mocked(updateWord)).toHaveBeenCalledWith(9, { status: "mastered" });
    expect(vi.mocked(updateWord)).toHaveBeenCalledWith(10, { status: "mastered" });
  });
});

describe("拖拽导入（G4）", () => {
  it("拖入词表文件显示提示，松手走既有导入逻辑（addWord）", async () => {
    renderWordBook();
    await screen.findAllByRole("button", { name: "编辑" });
    const dropZone = screen.getByTestId("word-list");

    fireEvent.dragOver(dropZone);
    expect(screen.getByText("松开导入词表（txt/json/xlsx）")).toBeTruthy();

    dropFile(dropZone, new File(["drop,拖放词,Dropped in."], "drops.txt", { type: "text/plain" }));

    await waitFor(() => expect(vi.mocked(addWord)).toHaveBeenCalledTimes(1));
    expect(vi.mocked(addWord).mock.calls[0][0]).toMatchObject({
      word: "drop",
      meaning: "拖放词",
      usage: [{ en: "Dropped in." }],
    });
    expect(await screen.findByText(/已导入 1 个单词/)).toBeTruthy();
  });

  it("非词表类型提示「只支持 txt / json / xlsx 词表」，不写库", async () => {
    renderWordBook();
    await screen.findAllByRole("button", { name: "编辑" });
    const dropZone = screen.getByTestId("word-list");

    dropFile(dropZone, new File(["notes"], "notes.md", { type: "text/markdown" }));

    expect(await screen.findByText("只支持 txt / json / xlsx 词表")).toBeTruthy();
    expect(vi.mocked(addWord)).not.toHaveBeenCalled();
  });
});

describe("闪卡 tab", () => {
  it("闪卡 tab 不显示批量入口与操作条", async () => {
    renderWordBook();
    await openBatchMode();
    expect(screen.getByTestId("batch-bar")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "闪卡" }));

    expect(screen.queryByRole("button", { name: "批量管理" })).toBeNull();
    expect(screen.queryByTestId("batch-bar")).toBeNull();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  });
});
