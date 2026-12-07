// @vitest-environment jsdom
/**
 * 词库导入回归（D5）：
 * 1) xlsx 文件导入走 XLSX 解析（XLSX.write 现场造内存工作簿，调用导出的 parseXlsxWordlist）；
 * 2) 列名兼容中英文三种写法（单词/Meaning/例句，大小写不敏感），找不到 word 列按位置退化；
 * 3) 「导入起步词库」确认后逐条 addWord，次数 = 120，取消则不写库；
 * 4) STARTER_WORDS 结构合法（120 条不重复词条，word/meaning 非空、usage 至少一条 en 非空）。
 */
import * as XLSX from "xlsx";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

import { addWord, listTracks, listWords } from "../src/store/db";
import WordBookPage, { parseXlsxWordlist } from "../src/pages/WordBookPage";
import { STARTER_WORDS } from "../src/data/starter-words";

/** XLSX.write 的输出统一收成 ArrayBuffer（Node 下可能是字节数组/Uint8Array/Buffer） */
function toArrayBuffer(out: unknown): ArrayBuffer {
  if (out instanceof ArrayBuffer) return out;
  const bytes = out instanceof Uint8Array ? out : new Uint8Array(out as ArrayLike<number>);
  return bytes.slice().buffer as ArrayBuffer;
}

/** 现场造一个内存 xlsx 工作簿（第一行是表头），不需要真实文件 */
function buildXlsx(rows: unknown[][]): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Sheet1");
  return toArrayBuffer(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
}

function renderWordBook(): void {
  render(
    <MemoryRouter>
      <WordBookPage />
    </MemoryRouter>,
  );
}

/** 拿到隐藏的文件选择框并塞入内存 File */
function fireFileInput(file: File): void {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error("没有找到文件选择框");
  Object.defineProperty(input, "files", { value: [file] });
  fireEvent.change(input);
}

beforeEach(() => {
  vi.mocked(addWord).mockClear().mockResolvedValue(1);
  vi.mocked(listWords).mockReset().mockResolvedValue([]);
  vi.mocked(listTracks).mockReset().mockResolvedValue([]);
});

afterEach(cleanup);

describe("parseXlsxWordlist", () => {
  it("xlsx 解析：内存工作簿 → 词条数组（word/meaning/example 列）", async () => {
    const buf = buildXlsx([
      ["word", "meaning", "example"],
      ["achieve", "达到，实现", "She achieved her goal."],
      ["benefit", "有益于", "Sleep benefits your brain."],
      ["no-meaning", "", "skipped"], // 缺释义的行被跳过
    ]);
    await expect(parseXlsxWordlist(buf)).resolves.toEqual([
      { word: "achieve", meaning: "达到，实现", usage: [{ en: "She achieved her goal." }] },
      { word: "benefit", meaning: "有益于", usage: [{ en: "Sleep benefits your brain." }] },
    ]);
  });

  it("列名兼容：单词/Meaning/例句（中英混合、大小写不敏感）", async () => {
    const buf = buildXlsx([
      ["单词", "Meaning", "例句"],
      ["challenge", "挑战；质疑", "She challenged the old rule."],
      ["determine", "决定；确定", "Habits determine progress."],
    ]);
    await expect(parseXlsxWordlist(buf)).resolves.toEqual([
      { word: "challenge", meaning: "挑战；质疑", usage: [{ en: "She challenged the old rule." }] },
      { word: "determine", meaning: "决定；确定", usage: [{ en: "Habits determine progress." }] },
    ]);

    const upper = buildXlsx([["WORD", "MEANING", "USAGE"], ["imply", "暗示", "His tone implied doubt."]]);
    await expect(parseXlsxWordlist(upper)).resolves.toEqual([
      { word: "imply", meaning: "暗示", usage: [{ en: "His tone implied doubt." }] },
    ]);
  });

  it("找不到 word 列时按位置退化：第 1/2/3 列 = 单词/释义/例句", async () => {
    const buf = buildXlsx([
      ["列一", "列二", "列三"],
      ["hesitate", "犹豫", "She hesitated to reply."],
      ["justify", "证明正当", ""], // 无例句 → usage 为空数组
    ]);
    await expect(parseXlsxWordlist(buf)).resolves.toEqual([
      { word: "hesitate", meaning: "犹豫", usage: [{ en: "She hesitated to reply." }] },
      { word: "justify", meaning: "证明正当", usage: [] },
    ]);
  });
});

describe("WordBookPage 导入", () => {
  it("导入 xlsx 文件走 XLSX 解析并批量 addWord", async () => {
    const buf = buildXlsx([
      ["Word", "meaning", "Example"],
      ["achieve", "达到，实现", "She achieved her goal."],
      ["benefit", "有益于", "Sleep benefits your brain."],
    ]);
    renderWordBook();
    fireFileInput(
      new File([buf], "words.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
    );

    await waitFor(() => expect(vi.mocked(addWord)).toHaveBeenCalledTimes(2), { timeout: 5000 });
    expect(vi.mocked(addWord)).toHaveBeenCalledWith(
      expect.objectContaining({
        word: "achieve",
        meaning: "达到，实现",
        usage: [{ en: "She achieved her goal." }],
      }),
    );
    expect(vi.mocked(addWord)).toHaveBeenCalledWith(
      expect.objectContaining({ word: "benefit", meaning: "有益于" }),
    );
    expect(await screen.findByText(/已导入 2 个单词/)).toBeTruthy();
  });

  it("导入起步词库：确认后逐条 addWord 120 次并提示", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderWordBook();
    fireEvent.click(screen.getByRole("button", { name: "导入起步词库" }));

    await waitFor(() => expect(vi.mocked(addWord)).toHaveBeenCalledTimes(120), { timeout: 5000 });
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("120 个高频词"));
    expect(await screen.findByText(/已导入 120 个词/)).toBeTruthy();
    // 首条与末条都入了库，且 trackId 取当前过滤项（默认「全部」→ undefined）
    expect(vi.mocked(addWord).mock.calls[0][0].word).toBe("achieve");
    expect(vi.mocked(addWord).mock.calls[0][0].trackId).toBeUndefined();
    expect(vi.mocked(addWord).mock.calls[119][0].word).toBe(STARTER_WORDS[119].word);
    confirmSpy.mockRestore();
  });

  it("导入起步词库：取消确认不写库", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderWordBook();
    fireEvent.click(screen.getByRole("button", { name: "导入起步词库" }));

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(vi.mocked(addWord)).not.toHaveBeenCalled();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    confirmSpy.mockRestore();
  });
});

describe("STARTER_WORDS", () => {
  it("结构合法：120 条不重复词条，word/meaning 非空且至少一条 en 非空", () => {
    expect(STARTER_WORDS.length).toBe(120);
    expect(new Set(STARTER_WORDS.map((w) => w.word)).size).toBe(120);
    for (const entry of STARTER_WORDS) {
      expect(entry.word.trim().length).toBeGreaterThan(0);
      expect(entry.meaning.trim().length).toBeGreaterThan(0);
      expect(entry.usage.length).toBeGreaterThanOrEqual(1);
      for (const u of entry.usage) {
        expect(u.en.trim().length).toBeGreaterThan(0);
        if (u.zh !== undefined) expect(u.zh.trim().length).toBeGreaterThan(0);
      }
    }
  });
});
