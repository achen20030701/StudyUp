// @vitest-environment jsdom
/**
 * 词本与练习 UI 回归：
 * 1) WordForm 必填校验（word / meaning / 至少一条英文例句）；
 * 2) 新增提交调 addWord（带 trackId 与使用场景）；
 * 3) 编辑提交调 updateWord；
 * 4) WordBookPage 学习内容过滤切换调 listWords(trackId)；
 * 5) 无归属单词归入「未分类」分组，卡片可编辑；
 * 6) 练习无可练词时给出「去添加单词」「换个范围（全部词库）」两条出路。
 */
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

import {
  addWord,
  findDueWords,
  listTracks,
  listWords,
  updateWord,
  type TrackRecord,
  type WordRecord,
} from "../src/store/db";
import { WordForm } from "../src/components/WordForm";
import WordBookPage from "../src/pages/WordBookPage";
import PracticePage from "../src/pages/PracticePage";

const trackFixture: TrackRecord = {
  id: 1,
  title: "英语",
  kind: "english",
  goal: "英语学习",
  createdAt: 1,
  updatedAt: 1,
};

const wordFixture: WordRecord = {
  id: 9,
  word: "apply",
  meaning: "申请",
  usage: [{ en: "I applied for the job." }],
  createdAt: 1,
  status: "learning",
  errorCount: 0,
  favorite: false,
};

beforeEach(() => {
  vi.mocked(addWord).mockClear().mockResolvedValue(1);
  vi.mocked(updateWord).mockClear().mockResolvedValue(undefined);
  vi.mocked(listWords).mockReset().mockResolvedValue([]);
  vi.mocked(findDueWords).mockReset().mockResolvedValue([]);
  vi.mocked(listTracks).mockReset().mockResolvedValue([trackFixture]);
});

afterEach(cleanup);

describe("WordForm", () => {
  it("空表单提交只提示必填，不写库", () => {
    render(<WordForm trackId={1} onSaved={vi.fn()} onCancel={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(screen.getByText("请填写单词")).toBeTruthy();
    expect(vi.mocked(addWord)).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("单词"), { target: { value: "apply" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(screen.getByText("请填写释义")).toBeTruthy();
    expect(vi.mocked(addWord)).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("释义"), { target: { value: "申请" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(screen.getByText("至少填写一条英文例句")).toBeTruthy();
    expect(vi.mocked(addWord)).not.toHaveBeenCalled();
    expect(vi.mocked(updateWord)).not.toHaveBeenCalled();
  });

  it("新增提交调 addWord，并带 trackId 与使用场景", async () => {
    const onSaved = vi.fn();
    render(<WordForm trackId={7} onSaved={onSaved} onCancel={vi.fn()} />);

    fireEvent.change(screen.getByLabelText("单词"), { target: { value: "apply" } });
    fireEvent.change(screen.getByLabelText("音标"), { target: { value: "/əˈplaɪ/" } });
    fireEvent.change(screen.getByLabelText("释义"), { target: { value: "申请" } });
    fireEvent.change(screen.getAllByLabelText("例句（英文）")[0], { target: { value: "I applied for the job." } });
    fireEvent.change(screen.getAllByLabelText("例句（中文）")[0], { target: { value: "我申请了这份工作。" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(vi.mocked(addWord)).toHaveBeenCalledTimes(1);
    const input = vi.mocked(addWord).mock.calls[0][0];
    expect(input.word).toBe("apply");
    expect(input.phonetic).toBe("/əˈplaɪ/");
    expect(input.meaning).toBe("申请");
    expect(input.trackId).toBe(7);
    expect(input.usage).toEqual([{ en: "I applied for the job.", zh: "我申请了这份工作。" }]);
  });

  it("编辑提交调 updateWord，不动主键", async () => {
    const initial: WordRecord = {
      id: 5,
      word: "banana",
      phonetic: "/bəˈnɑːnə/",
      meaning: "香蕉",
      usage: [{ en: "I like bananas.", zh: "我喜欢香蕉。" }],
      createdAt: 1,
      status: "learning",
      errorCount: 0,
      favorite: false,
      trackId: 1,
    };
    const onSaved = vi.fn();
    render(<WordForm initial={initial} onSaved={onSaved} onCancel={vi.fn()} />);

    fireEvent.change(screen.getByLabelText("释义"), { target: { value: "香蕉（水果）" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(vi.mocked(addWord)).not.toHaveBeenCalled();
    expect(vi.mocked(updateWord)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(updateWord).mock.calls[0][0]).toBe(5);
    expect(vi.mocked(updateWord).mock.calls[0][1]).toMatchObject({
      word: "banana",
      meaning: "香蕉（水果）",
    });
  });
});

describe("WordBookPage", () => {
  it("切换学习内容过滤调用 listWords(trackId)", async () => {
    render(
      <MemoryRouter>
        <WordBookPage />
      </MemoryRouter>,
    );

    await waitFor(() => expect(vi.mocked(listWords)).toHaveBeenCalled());
    expect(vi.mocked(listWords).mock.calls[0][0]).toBeUndefined();

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "1" } });
    await waitFor(() => expect(vi.mocked(listWords)).toHaveBeenCalledWith(1));
  });

  it("无归属的词归入「未分类」分组，卡片可编辑", async () => {
    vi.mocked(listWords).mockResolvedValue([
      wordFixture,
      {
        id: 10,
        word: "banana",
        meaning: "香蕉",
        usage: [{ en: "I like bananas." }],
        createdAt: 2,
        status: "learning",
        errorCount: 0,
        favorite: false,
        trackId: 1,
      },
    ]);
    render(
      <MemoryRouter>
        <WordBookPage />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getAllByText("未分类").length).toBeGreaterThan(0));
    expect(screen.getAllByText("英语").length).toBeGreaterThan(0);
    const editButtons = screen.getAllByRole("button", { name: "编辑" });
    expect(editButtons).toHaveLength(2);

    fireEvent.click(editButtons[0]);
    expect(screen.getByText("编辑单词")).toBeTruthy();
    expect(screen.getByLabelText("单词")).toBeTruthy();
  });

  it("顶部提供手动添加入口", async () => {
    render(
      <MemoryRouter>
        <WordBookPage />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByRole("button", { name: /添加单词/ })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /添加单词/ }));
    expect(screen.getByText("添加单词")).toBeTruthy();
  });
});

describe("PracticePage 空态引导", () => {
  it("没有可练的词时给出添加单词与换范围两条出路", async () => {
    render(
      <MemoryRouter initialEntries={["/track/1/typing"]}>
        <PracticePage trackId={1} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /开始练习/ }));
    await waitFor(() => expect(screen.getByRole("link", { name: "去添加单词" })).toBeTruthy());
    expect(screen.getByRole("link", { name: "去添加单词" }).getAttribute("href")).toBe("/words");
    expect(screen.getByRole("button", { name: "换个范围（全部词库）" })).toBeTruthy();
    expect(vi.mocked(findDueWords)).toHaveBeenCalled();

    // 「换个范围（全部词库）」切到全部词库后重新取词
    const before = vi.mocked(listWords).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "换个范围（全部词库）" }));
    await waitFor(() => expect(vi.mocked(listWords).mock.calls.length).toBeGreaterThan(before));
    await waitFor(() => expect(screen.getByRole("link", { name: "去添加单词" })).toBeTruthy());
  });
});
