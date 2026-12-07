// @vitest-environment jsdom
/**
 * 性能回归测试（红线）：在教学输入框打字不得触发页面级重渲染。
 * 这是 LearnHarness 的教训（tests/chat-input-performance.test.tsx）——
 * 那里每次按键重渲染整个聊天树导致卡顿，这里用 Profiler 固化防线。
 */
import { Profiler, type ProfilerOnRenderCallback } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// —— 模拟数据层与教学回合（本测试只关心渲染行为）——
const sessionFixture = {
  id: "s1",
  title: "面试英语",
  goal: "掌握求职面试常用的英语词汇与表达",
  phase: "teach" as const,
  messages: [
    { role: "user" as const, content: "我想学面试英语" },
    {
      role: "assistant" as const,
      content: "好的，我们先从自我介绍开始。\n\n**重点**：动词 apply 的用法。",
    },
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
}));

const runTeachingTurn = vi.fn(async () => [
  { role: "assistant" as const, content: "这是回复。" },
]);

vi.mock("../src/ai/teaching", () => ({
  runTeachingTurn: (...args: unknown[]) => runTeachingTurn(...(args as [])),
  phaseDirective: (p: string) => `[阶段指令] ${p}`,
}));

import SessionPage from "../src/pages/SessionPage";
import { ConfigProvider } from "../src/config-context";

let renderCount = 0;
const onRender: ProfilerOnRenderCallback = () => {
  renderCount += 1;
};

async function setup() {
  render(
    <Profiler id="session-page" onRender={onRender}>
      <MemoryRouter initialEntries={["/session/s1"]}>
        <ConfigProvider>
          <Routes>
            <Route path="/session/:id" element={<SessionPage />} />
          </Routes>
        </ConfigProvider>
      </MemoryRouter>
    </Profiler>,
  );
  await waitFor(() => expect(screen.getByPlaceholderText(/输入你的回答/)).toBeTruthy());
  // 等加载完成后的初始渲染稳定
  await waitFor(() => expect(screen.getByRole("heading", { name: "面试英语" })).toBeTruthy());
}

describe("性能红线：打字零页面级渲染", () => {
  beforeEach(() => {
    renderCount = 0;
    runTeachingTurn.mockClear();
    // jsdom 没有 scrollIntoView
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(cleanup);

  it("在输入框连续输入 20 个字符不触发任何重渲染", async () => {
    await setup();
    const before = renderCount;

    const textarea = screen.getByPlaceholderText(/输入你的回答/) as HTMLTextAreaElement;
    for (let i = 0; i < 20; i += 1) {
      // 非受控输入：input 事件不应产生渲染
      fireEvent.input(textarea, { target: { value: "x".repeat(i + 1) } });
      fireEvent.keyDown(textarea, { key: "x" });
    }

    expect(renderCount).toBe(before);
    // 输入值确实进去了（非受控读取）
    expect(textarea.value).toBe("x".repeat(20));
  });

  it("发送消息后确实会渲染（证明上面的测试不是无效断言）", async () => {
    await setup();
    const before = renderCount;

    const textarea = screen.getByPlaceholderText(/输入你的回答/) as HTMLTextAreaElement;
    fireEvent.input(textarea, { target: { value: "测试发送" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    await waitFor(() => expect(runTeachingTurn).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText("这是回复。")).toBeTruthy());
    expect(renderCount).toBeGreaterThan(before);
  });

  it("阶段切换按钮渲染不被输入影响（消息内容保持不变）", async () => {
    await setup();
    expect(screen.getByRole("heading", { name: "面试英语" })).toBeTruthy();
    const textarea = screen.getByPlaceholderText(/输入你的回答/) as HTMLTextAreaElement;
    fireEvent.input(textarea, { target: { value: "typing..." } });
    fireEvent.keyDown(textarea, { key: "t" });
    // 消息区内容保持渲染（memo 生效，不因输入卸载/重建）
    expect(screen.getByText(/动词 apply 的用法/)).toBeTruthy();
  });
});
