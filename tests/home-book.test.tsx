// @vitest-environment jsdom
/**
 * 首页「学习手帐」（方案 B）结构与行为回归：
 * 1) 页首：kicker 日期行（· 学习手帐）+ 衬线大标题（「今天」+ graphite 细体后半句）+ .rule-line 细线分隔带；
 * 2) 批注块 .margin-note：到期词大数字（pine 衬线）+ 说明 + CTA 链到 /words?practice=1；
 *    dueCount 未出（数据层抛错）时整体隐藏；零态引导去加新内容；
 * 3) 目录：点线目录行（汉字序数 + 衬线名称 + 点线连接 + 「N 则 · 相对时间」小字），
 *    整行链到 /track/:id/teach、hover 变色；空态文案 + 「＋ 添加新内容」入口；
 * 4) 页边：续读（lastSessionId →「回到这节课」）与「批　注」小字；窄屏折到目录下方。
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/store/db", () => ({
  findDueWords: vi.fn(async () => []),
  getSetting: vi.fn(async () => null),
  getSession: vi.fn(async () => undefined),
  listTracks: vi.fn(async () => []),
  listSessions: vi.fn(async () => []),
}));

import {
  findDueWords,
  getSession,
  getSetting,
  listSessions,
  listTracks,
  type SessionRecord,
  type SessionSummary,
  type TrackRecord,
  type WordRecord,
} from "../src/store/db";
import { TracksProvider } from "../src/track-context";
import HomePage from "../src/pages/HomePage";

const DAY = 86_400_000;

const wordOf = (id: number): WordRecord => ({
  id,
  word: `word${id}`,
  meaning: "释义",
  usage: [],
  createdAt: 1,
  status: "learning",
  errorCount: 0,
  favorite: false,
});

const trackOf = (id: number, title: string, updatedAt: number): TrackRecord => ({
  id,
  title,
  kind: "general",
  goal: "",
  createdAt: updatedAt,
  updatedAt,
});

const sessionOf = (id: string, updatedAt: number): SessionSummary => ({
  id,
  title: "会话",
  goal: "",
  phase: "teach",
  createdAt: updatedAt,
  updatedAt,
});

const lastSessionRecord: SessionRecord = {
  id: "sess-1",
  title: "因式分解入门",
  goal: "学会因式分解",
  phase: "teach",
  messages: [
    { role: "user", content: "讲讲因式分解" },
    { role: "assistant", content: "先提公因式，再用平方差公式。" },
  ],
  createdAt: 1,
  updatedAt: 2,
};

beforeEach(() => {
  localStorage.clear();
  vi.mocked(findDueWords).mockReset().mockResolvedValue([]);
  vi.mocked(getSetting).mockReset().mockResolvedValue(null);
  vi.mocked(getSession).mockReset().mockResolvedValue(undefined);
  vi.mocked(listTracks).mockReset().mockResolvedValue([]);
  vi.mocked(listSessions).mockReset().mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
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

describe("页首（kicker / 衬线大标题 / 细线分隔带）", () => {
  it("kicker 日期行 +「今天，把记忆拉回来」+ .rule-line 分隔带", () => {
    const { container } = renderHome();

    const kicker = container.querySelector(".kicker");
    expect(kicker).toBeTruthy();
    expect(kicker?.textContent ?? "").toMatch(/· 学习手帐$/);

    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("今天，把记忆拉回来");
    expect(h1.className).toContain("font-serif");
    // 后半句：graphite 细体
    const thin = screen.getByText("，把记忆拉回来");
    expect(thin.className).toContain("text-graphite");
    expect(thin.className).toContain("font-normal");

    expect(container.querySelector(".rule-line")).toBeTruthy();
  });
});

describe("批注块（今日一练）", () => {
  it("到期词：大号衬线数字（pine）+ 说明 + CTA 链到 /words?practice=1", async () => {
    vi.mocked(findDueWords).mockResolvedValue([wordOf(1), wordOf(2)]);
    renderHome();

    await waitFor(() => expect(screen.getByText("2 个词")).toBeTruthy());
    const big = screen.getByText("2 个词");
    expect(big.className).toContain("text-pine");
    expect(big.className).toContain("font-serif");
    expect(big.closest(".margin-note")).toBeTruthy();
    expect(screen.getByText(/今天到点 —— 到期复习与新词都在里面/)).toBeTruthy();

    const link = screen.getByRole("link", { name: "开始今日练习" });
    expect(link.getAttribute("href")).toBe("/words?practice=1");
  });

  it("零态：没有到期复习时引导去学新东西，CTA 链到 /add", async () => {
    renderHome();

    await waitFor(() => expect(screen.getByText("今天没有到期复习，去学点新东西吧")).toBeTruthy());
    const link = screen.getByRole("link", { name: "添加学习内容" });
    expect(link.getAttribute("href")).toBe("/add");
  });

  it("dueCount 数不出来时批注块整体隐藏", async () => {
    vi.mocked(findDueWords).mockImplementation(async () => {
      throw new Error("db down");
    });
    renderHome();

    await waitFor(() => expect(vi.mocked(findDueWords)).toHaveBeenCalled());
    expect(screen.queryByText(/个词/)).toBeNull();
    expect(screen.queryByRole("link", { name: "开始今日练习" })).toBeNull();
    expect(screen.queryByText("今天没有到期复习，去学点新东西吧")).toBeNull();
  });
});

describe("目录（点线目录行）", () => {
  it("目录行：汉字序数 + 衬线名称 + 「N 则 · 相对时间」小字，整行链到教学页", async () => {
    vi.mocked(listTracks).mockResolvedValue([
      trackOf(1, "高等数学（一）", Date.now() - DAY),
      trackOf(2, "线性代数", Date.now() - DAY),
    ]);
    vi.mocked(listSessions).mockImplementation(async (trackId?: number) =>
      trackId === 1 ? [sessionOf("s1", Date.now() - DAY), sessionOf("s2", Date.now() - 3 * DAY)] : [],
    );
    renderHome();

    const row1 = await screen.findByRole("link", { name: /高等数学（一）/ });
    expect(row1.getAttribute("href")).toBe("/track/1/teach");
    const row2 = screen.getByRole("link", { name: /线性代数/ });
    expect(row2.getAttribute("href")).toBe("/track/2/teach");

    // 汉字序数
    expect(screen.getByText("壹")).toBeTruthy();
    expect(screen.getByText("贰")).toBeTruthy();
    // 右侧灰色小字：有记录「N 则 · 相对时间」，没记录「未启」
    await waitFor(() => expect(screen.getByText("2 则 · 昨天")).toBeTruthy());
    expect(screen.getByText("未启")).toBeTruthy();
    // 整行可点、hover 变色、点线连接
    expect(row1.className).toContain("rule-dot");
    expect(row1.className).toContain("hover:text-pine");
  });

  it("空态：没有学习内容时给空态文案与「＋ 添加新内容」入口", async () => {
    renderHome();

    await waitFor(() =>
      expect(screen.getByText(/还没有学习内容。点「添加学习内容」/)).toBeTruthy(),
    );
    const add = screen.getByRole("link", { name: /添加新内容/ });
    expect(add.getAttribute("href")).toBe("/add");
  });
});

describe("页边（续读 / 批注）", () => {
  it("续读块：lastSessionId 命中会话时给「上次学到哪」一句话与「回到这节课」", async () => {
    vi.mocked(getSetting).mockResolvedValue("sess-1");
    vi.mocked(getSession).mockResolvedValue(lastSessionRecord);
    renderHome();

    const link = await screen.findByRole("link", { name: "回到这节课" });
    expect(link.getAttribute("href")).toBe("/session/sess-1");
    expect(screen.getByText("因式分解入门")).toBeTruthy();
    expect(screen.getByText("先提公因式，再用平方差公式。")).toBeTruthy();
    expect(screen.getByRole("heading", { name: /续\s*读/ })).toBeTruthy();
  });

  it("「批　注」小字说明常驻页边", () => {
    renderHome();

    expect(screen.getByRole("heading", { name: /批\s*注/ })).toBeTruthy();
    expect(screen.getByText(/书卷感设计/)).toBeTruthy();
  });

  it("窄屏：页边栏折到目录下方（flex-col md:flex-row）", () => {
    const { container } = renderHome();

    const aside = container.querySelector("aside");
    expect(aside).toBeTruthy();
    expect(aside?.parentElement?.className ?? "").toContain("flex-col");
    expect(aside?.parentElement?.className ?? "").toContain("md:flex-row");
    expect(aside?.className ?? "").toContain("md:border-l");
  });
});

describe("新手引导（书签小条）", () => {
  it("三步引导可关闭，关闭后落盘不再显示", () => {
    renderHome();

    expect(screen.getByText("1. 添加学习内容")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(screen.queryByText("1. 添加学习内容")).toBeNull();
    expect(localStorage.getItem("studyup-onboarded")).toBe("1");
  });
});
