// @vitest-environment jsdom
/**
 * 教学会话交互回归测试：
 * 1) 回车后输入框立即清空（不等 AI 回完）；
 * 2) 用户消息可「修改」并让 AI 重新回答（历史截断）；
 * 3) 检验题作答自动回流给 AI（对话不断流）。
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sessionFixture = {
  id: "s1",
  title: "面试英语",
  goal: "掌握求职面试常用的英语词汇与表达",
  phase: "measure" as const,
  messages: [
    { role: "user" as const, content: "第一句发言" },
    { role: "assistant" as const, content: "最早的回复。" },
    { role: "user" as const, content: "我想学面试英语" },
    { role: "assistant" as const, content: "好的，先摸个底。" },
  ],
  createdAt: 1,
  updatedAt: 1,
};

vi.mock("../src/store/db", () => ({
  getSession: vi.fn(async () => structuredClone(sessionFixture)),
  saveSession: vi.fn(async () => {}),
  addWord: vi.fn(async () => 1),
  addPropositions: vi.fn(async () => []),
  getSetting: vi.fn(async () => ({ baseUrl: "http://x/v1", apiKey: "", model: "m" })),
  setSetting: vi.fn(async () => {}),
  deleteSetting: vi.fn(async () => {}),
  getTrack: vi.fn(async () => ({ id: 1, title: "英语", kind: "english", goal: "", createdAt: 1, updatedAt: 1 })),
  listMaterials: vi.fn(async () => []),
}));

// 可编程的 runTeachingTurn：记录调用参数，可选地出一道题
const turnCalls: { history: { role: string; content: string }[] }[] = [];
let emitQuiz = false;

vi.mock("../src/ai/teaching", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/ai/teaching")>();
  return {
    ...actual,
    runTeachingTurn: vi.fn(
      async (
        _cfg: unknown,
        history: { role: string; content: string }[],
        _deps: unknown,
        events: { onQuestion?: (q: unknown) => void } = {},
      ) => {
        turnCalls.push({ history: history.map((m) => ({ role: m.role, content: m.content })) });
        if (emitQuiz) {
          events.onQuestion?.({
            type: "choice",
            prompt: "选一下试试，选对了咱们就往下走",
            options: ["A", "B"],
            answer: "A",
          });
        }
        return [{ role: "assistant" as const, content: "这是回复。" }];
      },
    ),
  };
});

import SessionPage from "../src/pages/SessionPage";
import { ConfigProvider } from "../src/config-context";
import { saveSession as saveSessionMock } from "../src/store/db";
import { runTeachingTurn } from "../src/ai/teaching";

async function setup() {
  render(
    <MemoryRouter initialEntries={["/session/s1"]}>
      <ConfigProvider>
        <Routes>
          <Route path="/session/:id" element={<SessionPage />} />
        </Routes>
      </ConfigProvider>
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.getByPlaceholderText(/输入你的回答/)).toBeTruthy());
  await waitFor(() => expect(screen.getByRole("heading", { name: "面试英语" })).toBeTruthy());
}

describe("会话交互", () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    window.confirm = vi.fn(() => true); // jsdom 默认未实现
    turnCalls.length = 0;
    emitQuiz = false;
  });
  afterEach(cleanup);

  it("回车发送后输入框立即清空", async () => {
    await setup();
    const textarea = screen.getByPlaceholderText(/输入你的回答/) as HTMLTextAreaElement;
    fireEvent.input(textarea, { target: { value: "第一句" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    // 同步清空，不等 AI 回复结束
    expect(textarea.value).toBe("");
  });

  it("修改历史发言后截断并重新回答（索引不因折叠错位）", async () => {
    await setup();
    // 4 条消息里改第 3 条（index 2）：其前 2 条必须保留
    const editButtons = screen.getAllByText("修改");
    fireEvent.click(editButtons[editButtons.length - 1]);
    const editBox = screen.getByDisplayValue("我想学面试英语");
    fireEvent.change(editBox, { target: { value: "我想学商务英语" } });
    fireEvent.click(screen.getByText("保存并重新回答"));

    await waitFor(() => expect(turnCalls.length).toBe(1));
    // 重新回答的输入是「前 2 条 + 替换后的用户消息」
    expect(turnCalls[0].history).toEqual([
      { role: "user", content: "第一句发言" },
      { role: "assistant", content: "最早的回复。" },
      { role: "user", content: "我想学商务英语" },
    ]);
    await waitFor(() => expect(screen.getByText("这是回复。")).toBeTruthy());
  });

  it("修改历史发言：不确认则不截断不重答（R5 防误删）", async () => {
    await setup();
    window.confirm = vi.fn(() => false); // 用户取消
    const editButtons = screen.getAllByText("修改");
    fireEvent.click(editButtons[editButtons.length - 1]);
    const editBox = screen.getByDisplayValue("我想学面试英语");
    fireEvent.change(editBox, { target: { value: "我想学商务英语" } });
    fireEvent.click(screen.getByText("保存并重新回答"));
    // 未确认：不发新回合、原消息保持
    await new Promise((r) => setTimeout(r, 50));
    expect(turnCalls.length).toBe(0);
    expect(screen.getByText("我想学面试英语")).toBeTruthy();
  });

  it("等 AI 回复时回答框上方出现趣味等待提示，回完消失", async () => {
    await setup();
    // 可控的慢回合：先挂着不返回
    let resolveTurn!: (v: unknown) => void;
    (runTeachingTurn as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () => new Promise((r) => { resolveTurn = r; }),
    );
    const textarea = screen.getByPlaceholderText(/输入你的回答/) as HTMLTextAreaElement;
    fireEvent.input(textarea, { target: { value: "在吗" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    await waitFor(() => expect(screen.getByRole("status")).toBeTruthy());

    resolveTurn([{ role: "assistant", content: "在的。" }]);
    await waitFor(() => expect(screen.getByText("在的。")).toBeTruthy());
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("检验题作答自动回流给 AI（对话不断流）", async () => {
    emitQuiz = true;
    await setup();
    const textarea = screen.getByPlaceholderText(/输入你的回答/) as HTMLTextAreaElement;
    fireEvent.input(textarea, { target: { value: "开始摸底" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    // 第一轮：AI 出题
    await waitFor(() => expect(turnCalls.length).toBe(1));
    await waitFor(() => expect(screen.getByText(/选一下试试/)).toBeTruthy());

    // 作答 → 第二轮自动发出
    fireEvent.click(screen.getByText("A"));
    await waitFor(() => expect(turnCalls.length).toBe(2));
    const sent = turnCalls[1].history[turnCalls[1].history.length - 1];
    expect(sent.role).toBe("user");
    expect(sent.content).toContain("[作答]");
    expect(sent.content).toContain("我的答案：A");
    expect(sent.content).toContain("请继续");

    // 回合保存不得覆盖已记录的作答（第二轮走查 #1 回归）
    await waitFor(() => expect(saveSessionMock).toHaveBeenCalled());
    const lastSave = (saveSessionMock as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as {
      messages: { quizzes?: { given?: string }[] }[];
    };
    const answered = lastSave.messages.flatMap((m) => m.quizzes ?? []);
    expect(answered.some((q) => q.given === "A")).toBe(true);
  });
});
