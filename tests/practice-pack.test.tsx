// @vitest-environment jsdom
/**
 * 练习与记忆功能包（B 域）回归：
 * 1) 每日一练入口（B1）：到期词计数与零态文案、跳转目标；
 * 2) 闪卡（B3）：看答案揭示释义，四键评分调 reviewCard 更新，「重来」计一次错；
 * 3) 提示链（B10）：逐级显示、级数提示、换词重置、用过提示后默认高亮「困难」；
 * 4) 听写句子（B5）：模式可选、出题自动朗读整句（mock speechSynthesis）、整句判分；
 * 5) 词卡助记（S7）与出处回链（S8）：inline 编辑保存调 updateWord。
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
  // HomePage 的「继续上次」需要（G6）
  getSetting: vi.fn(async () => null),
  getSession: vi.fn(async () => undefined),
}));

vi.mock("../src/practice/fsrs", () => ({
  newCard: vi.fn(() => ({
    due: 1,
    stability: 0,
    difficulty: 0,
    reps: 0,
    lapses: 0,
    lastReview: null,
    state: "new",
  })),
  reviewCard: vi.fn(() => ({
    due: 2,
    stability: 1,
    difficulty: 1,
    reps: 1,
    lapses: 0,
    lastReview: 3,
    state: "review",
  })),
  pickReviewBatch: vi.fn((cards: { id: number }[], limit: number) => cards.slice(0, limit).map((c) => c.id)),
  isDue: vi.fn(() => true),
}));

import {
  findDueWords,
  findErrorWords,
  listWords,
  updateWord,
  type WordRecord,
} from "../src/store/db";
import { reviewCard } from "../src/practice/fsrs";
import { TracksProvider } from "../src/track-context";
import HomePage from "../src/pages/HomePage";
import PracticePage from "../src/pages/PracticePage";
import WordBookPage from "../src/pages/WordBookPage";

const wordA: WordRecord = {
  id: 42,
  word: "believe",
  phonetic: "/bɪˈliːv/",
  meaning: "相信",
  usage: [{ en: "I believe in you.", zh: "我相信你。" }],
  createdAt: 1,
  status: "learning",
  errorCount: 0,
  favorite: false,
  fsrs: { due: 5, stability: 1, difficulty: 1, reps: 1, lapses: 0, lastReview: 1, state: "review" },
};

const wordB: WordRecord = {
  id: 43,
  word: "banana",
  phonetic: "/bəˈnɑːnə/",
  meaning: "香蕉",
  usage: [{ en: "I like bananas." }],
  createdAt: 2,
  status: "learning",
  errorCount: 0,
  favorite: false,
};

/** 朗读 mock：捕获 utterance 文本 */
class FakeUtterance {
  lang = "";
  rate = 1;
  constructor(readonly text: string) {}
}

const speakMock = vi.fn();
const cancelMock = vi.fn();

beforeEach(() => {
  vi.mocked(listWords).mockReset().mockResolvedValue([]);
  vi.mocked(findDueWords).mockReset().mockResolvedValue([]);
  vi.mocked(findErrorWords).mockReset().mockResolvedValue([]);
  vi.mocked(updateWord).mockReset().mockResolvedValue(undefined);
  vi.mocked(reviewCard).mockClear();
  speakMock.mockClear();
  cancelMock.mockClear();
  vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
  Object.defineProperty(window, "speechSynthesis", {
    configurable: true,
    value: {
      cancel: cancelMock,
      speak: speakMock,
      getVoices: () => [{ lang: "en-US" }],
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "speechSynthesis");
});

function renderHome() {
  return render(
    <MemoryRouter>
      <TracksProvider>
        <HomePage />
      </TracksProvider>
    </MemoryRouter>,
  );
}

describe("B1 每日一练入口", () => {
  it("汇总全部学习内容的到期词数，并给出开始入口", async () => {
    vi.mocked(findDueWords).mockResolvedValue([wordA, wordB, { ...wordB, id: 44 }]);
    renderHome();

    // 「学习手帐」批注块：大号衬线数字 + 一行说明 + CTA
    await waitFor(() => expect(screen.getByText("3 个词")).toBeTruthy());
    expect(screen.getByText(/今天到点/)).toBeTruthy();
    const link = screen.getByRole("link", { name: "开始今日练习" });
    expect(link.getAttribute("href")).toBe("/words?practice=1");
  });

  it("零态：没有到期复习时引导去学新东西", async () => {
    vi.mocked(findDueWords).mockResolvedValue([]);
    renderHome();

    await waitFor(() => expect(screen.getByText("今天没有到期复习，去学点新东西吧")).toBeTruthy());
    const link = screen.getByRole("link", { name: "添加学习内容" });
    expect(link.getAttribute("href")).toBe("/add");
  });
});

describe("B3 闪卡", () => {
  it("看答案揭示释义与完整例句，评分调 reviewCard 更新，重来计一次错", async () => {
    vi.mocked(listWords).mockResolvedValue([wordA, wordB]);
    render(
      <MemoryRouter>
        <WordBookPage />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "闪卡" }));
    // 正面：目标词挖空，释义不露
    await waitFor(() => expect(screen.getByText(/____/)).toBeTruthy());
    expect(screen.getByText("闪卡 · 1 / 2")).toBeTruthy();
    expect(screen.queryByText("相信")).toBeNull();

    // 点「看答案」：释义 + 完整例句
    fireEvent.click(screen.getByRole("button", { name: "看答案" }));
    expect(screen.getByText("相信")).toBeTruthy();
    expect(screen.getByText("I believe in you.")).toBeTruthy();

    // 四键评分 → reviewCard 更新落库（重来 = 记一次错）
    fireEvent.click(screen.getByRole("button", { name: "重来" }));
    await waitFor(() => expect(vi.mocked(reviewCard)).toHaveBeenCalledTimes(1));
    expect(vi.mocked(reviewCard).mock.calls[0][1]).toBe("again");
    await waitFor(() =>
      expect(vi.mocked(updateWord)).toHaveBeenCalledWith(42, expect.objectContaining({ errorCount: 1 })),
    );
    // 进度推进到第 2 张
    await waitFor(() => expect(screen.getByText("闪卡 · 2 / 2")).toBeTruthy());
  });
});

describe("B10 提示链", () => {
  it("逐级显示提示并计数，用过提示默认高亮「困难」，换词重置", async () => {
    vi.mocked(findDueWords).mockResolvedValue([wordA, wordB]);
    render(
      <MemoryRouter>
        <PracticePage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /开始练习/ }));
    await waitFor(() => expect(screen.getByText("已用提示 0 级")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "提示" }));
    expect(screen.getByText("b 开头，7 个字母")).toBeTruthy();
    expect(screen.getByText("已用提示 1 级")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "提示" }));
    expect(screen.getByText("例句开头：I believe in…")).toBeTruthy();
    expect(screen.getByText("已用提示 2 级")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "提示" }));
    expect(screen.getByText("中文释义：相信")).toBeTruthy();
    expect(screen.getByText("已用提示 3 级")).toBeTruthy();

    // 作答（提示后默认高亮「困难」）
    fireEvent.change(screen.getByPlaceholderText("拼写英文单词…"), { target: { value: "believe" } });
    fireEvent.click(screen.getByRole("button", { name: "作答" }));
    expect(screen.getByText("对")).toBeTruthy();
    expect(screen.getByRole("button", { name: "困难" }).className).toContain("bg-pine-soft");

    // 进入下一题：提示链归零
    fireEvent.click(screen.getByRole("button", { name: "困难" }));
    await waitFor(() => expect(screen.getByText("已用提示 0 级")).toBeTruthy());
    expect(screen.queryByText("b 开头，7 个字母")).toBeNull();
    expect(screen.queryByText("中文释义：相信")).toBeNull();
  });
});

describe("B5 听写句子", () => {
  it("模式可选、出题自动朗读整句，整句宽松判分并在答案区给例句与释义", async () => {
    vi.mocked(findDueWords).mockResolvedValue([wordA]);
    render(
      <MemoryRouter>
        <PracticePage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /听写句子/ }));
    fireEvent.click(screen.getByRole("button", { name: /开始练习/ }));

    // 出题即朗读 usage.en
    await waitFor(() => expect(speakMock).toHaveBeenCalled());
    const utterance = speakMock.mock.calls[0][0] as FakeUtterance;
    expect(utterance.text).toBe("I believe in you.");
    expect(screen.getByRole("button", { name: "重听例句" })).toBeTruthy();
    expect(screen.getByPlaceholderText("把整句打出来…")).toBeTruthy();

    // 整句判分（少个句号也算对），答案区展示完整例句 + 释义
    fireEvent.change(screen.getByPlaceholderText("把整句打出来…"), { target: { value: "I believe in you" } });
    fireEvent.click(screen.getByRole("button", { name: "作答" }));
    expect(screen.getByText("对")).toBeTruthy();
    expect(screen.getByText("I believe in you.")).toBeTruthy();
    expect(screen.getByText("相信")).toBeTruthy();

    // 重听按钮可再触发朗读
    fireEvent.click(screen.getByRole("button", { name: "重听例句" }));
    await waitFor(() => expect(speakMock.mock.calls.length).toBeGreaterThan(1));
  });
});

describe("S7 助记与 S8 出处回链", () => {
  it("词卡显示助记，inline 编辑保存调 updateWord，并链接回原课", async () => {
    // 用可变的助记串模拟落库：保存后 refresh 读到的是新值（显示/编辑一体）
    let savedMnemonic = "词根 lieve=love，爱所以信";
    vi.mocked(listWords).mockImplementation(async () => [
      { ...wordA, mnemonic: savedMnemonic, sourceMessageId: "sess-1" },
    ]);
    vi.mocked(updateWord).mockImplementation(async (_id, patch) => {
      savedMnemonic = patch.mnemonic ?? savedMnemonic;
    });
    render(
      <MemoryRouter>
        <WordBookPage />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText("助记：词根 lieve=love，爱所以信")).toBeTruthy());
    const backlink = screen.getByRole("link", { name: "出自这节课" });
    expect(backlink.getAttribute("href")).toBe("/session/sess-1");

    // 点「助记」就地编辑
    fireEvent.click(screen.getByRole("button", { name: "助记" }));
    fireEvent.change(screen.getByLabelText("助记"), { target: { value: "谐音：比礼物，收了就信" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() =>
      expect(vi.mocked(updateWord)).toHaveBeenCalledWith(42, { mnemonic: "谐音：比礼物，收了就信" }),
    );
    // 保存后回到显示态，展示新助记
    await waitFor(() => expect(screen.getByText("助记：谐音：比礼物，收了就信")).toBeTruthy());
    expect(screen.queryByLabelText("助记")).toBeNull();
  });
});
