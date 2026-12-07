// @vitest-environment jsdom
/**
 * QuizCard 体验增强回归：
 * 1) 信心四档默认不高亮、可选中可改选，作答时把档位值（25/50/75/100）随 onAnswered 传出；
 * 2) 不选信心直接作答，onAnswered 第 4 参数为 undefined；
 * 3) 答错后展开「我当时的想法」：空文本不发送，填了点「告诉老师」触发 onThoughts 并转已发送态；
 * 4) 答对不显示想法区；
 * 5) 恢复已持久化作答且已有 thoughts 时，直接显示已发送态；
 * 6) 「不会，看答案」跳过路径不受影响（skipped=true、不显示想法区）；
 * 7) 旧的三参 onAnswered 调用方照常工作（向后兼容）。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { QuizQuestion } from "../src/ai/teaching";
import { QuizCard, type QuizAnswerState } from "../src/components/QuizCard";

afterEach(cleanup);

const fillQuiz: QuizQuestion = {
  type: "fill",
  prompt: "法国的首都是哪座城市？",
  answer: "Paris",
  explanation: "巴黎是法国首都。",
};

type AnsweredFn = (given: string, correct: boolean, skipped: boolean, confidence?: number) => void;
type ThoughtsFn = (text: string) => void;

const TIERS: ReadonlyArray<[string, number]> = [
  ["没把握", 25],
  ["有点把握", 50],
  ["比较确定", 75],
  ["很确定", 100],
];

/** 填答案并点「作答」 */
function submitAnswer(given: string): void {
  const input = screen.getByPlaceholderText("填入答案…");
  fireEvent.change(input, { target: { value: given } });
  fireEvent.click(screen.getByText("作答"));
}

describe("QuizCard 信心档与「我当时的想法」", () => {
  it("信心四档默认不高亮，可选中可改选，作答时把档位值传给 onAnswered", () => {
    const initial = render(<QuizCard quiz={fillQuiz} onAnswered={vi.fn<AnsweredFn>()} />);
    for (const [label] of TIERS) {
      expect(screen.getByText(label).getAttribute("aria-pressed")).toBe("false");
    }
    initial.unmount();

    // 每一档选中后作答，onAnswered 都收到对应数值
    for (const [label, value] of TIERS) {
      const onAnswered = vi.fn<AnsweredFn>();
      const view = render(<QuizCard quiz={fillQuiz} onAnswered={onAnswered} />);
      fireEvent.click(screen.getByText(label));
      expect(screen.getByText(label).getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByText(label).className).toContain("border-pine");
      expect(screen.getByText(label).className).toContain("bg-pine-soft");
      submitAnswer("Paris");
      expect(onAnswered).toHaveBeenCalledWith("Paris", true, false, value);
      view.unmount();
    }

    // 可点改：换了档位，旧档熄灭、新档点亮
    const onAnswered = vi.fn<AnsweredFn>();
    const view = render(<QuizCard quiz={fillQuiz} onAnswered={onAnswered} />);
    fireEvent.click(screen.getByText("没把握"));
    fireEvent.click(screen.getByText("很确定"));
    expect(screen.getByText("没把握").getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByText("很确定").getAttribute("aria-pressed")).toBe("true");
    submitAnswer("Paris");
    expect(onAnswered).toHaveBeenCalledWith("Paris", true, false, 100);
    view.unmount();
  });

  it("不选信心直接作答，onAnswered 第 4 参数为 undefined", () => {
    const onAnswered = vi.fn<AnsweredFn>();
    render(<QuizCard quiz={fillQuiz} onAnswered={onAnswered} />);
    submitAnswer("Paris");
    expect(onAnswered).toHaveBeenCalledTimes(1);
    const call = onAnswered.mock.calls[0];
    expect(call?.[0]).toBe("Paris");
    expect(call?.[1]).toBe(true);
    expect(call?.[2]).toBe(false);
    expect(call?.[3]).toBeUndefined();
  });

  it("答错后可补「我当时的想法」：空文本不发送，填了发送触发 onThoughts 并转已发送态", () => {
    const onAnswered = vi.fn<AnsweredFn>();
    const onThoughts = vi.fn<ThoughtsFn>();
    render(<QuizCard quiz={fillQuiz} onAnswered={onAnswered} onThoughts={onThoughts} />);
    submitAnswer("London");

    expect(onAnswered).toHaveBeenCalledWith("London", false, false, undefined);
    // 想法区出现，默认折叠，点开是多行输入框
    fireEvent.click(screen.getByText(/说说你刚才是怎么想的/));
    const textarea = screen.getByPlaceholderText(/比如/);
    expect(textarea.tagName).toBe("TEXTAREA");
    expect(textarea.getAttribute("maxlength")).toBe("500");

    // 空文本点按钮不发送
    fireEvent.click(screen.getByText("告诉老师"));
    expect(onThoughts).not.toHaveBeenCalled();
    expect(screen.getByText("告诉老师")).toBeTruthy();

    fireEvent.change(textarea, { target: { value: "  我把伦敦当成了法国首都  " } });
    fireEvent.click(screen.getByText("告诉老师"));
    expect(onThoughts).toHaveBeenCalledTimes(1);
    expect(onThoughts).toHaveBeenCalledWith("我把伦敦当成了法国首都");
    expect(screen.getByText("已告诉老师 ✓")).toBeTruthy();
    expect(screen.queryByText("告诉老师")).toBeNull();
  });

  it("答对不显示想法区", () => {
    render(<QuizCard quiz={fillQuiz} onAnswered={vi.fn<AnsweredFn>()} />);
    submitAnswer("Paris");
    expect(screen.getByText("✓ 正确！")).toBeTruthy();
    expect(screen.queryByText(/说说你刚才是怎么想的/)).toBeNull();
  });

  it("恢复已答状态且已有 thoughts 时，直接显示已发送态", () => {
    const onAnswered = vi.fn<AnsweredFn>();
    const onThoughts = vi.fn<ThoughtsFn>();
    const answered: QuizAnswerState = {
      given: "London",
      correct: false,
      skipped: false,
      answeredAt: 1,
      confidence: 25,
      thoughts: "我把伦敦当成了法国首都",
    };
    render(<QuizCard quiz={fillQuiz} answered={answered} onAnswered={onAnswered} onThoughts={onThoughts} />);
    expect(screen.getByText(/说说你刚才是怎么想的/)).toBeTruthy();
    expect(screen.getByText("已告诉老师 ✓")).toBeTruthy();
    expect(screen.queryByText("告诉老师")).toBeNull();
    expect(screen.getByDisplayValue("我把伦敦当成了法国首都")).toBeTruthy();
    // 已答过的题不再回流
    expect(onAnswered).not.toHaveBeenCalled();
  });

  it("「不会，看答案」跳过路径不受影响", () => {
    const onAnswered = vi.fn<AnsweredFn>();
    render(<QuizCard quiz={fillQuiz} onAnswered={onAnswered} />);
    fireEvent.click(screen.getByText("不会，看答案"));
    expect(onAnswered).toHaveBeenCalledWith("", false, true, undefined);
    expect(screen.getByText(/已跳过/)).toBeTruthy();
    expect(screen.queryByText(/说说你刚才是怎么想的/)).toBeNull();
  });

  it("旧的三参 onAnswered 调用方不受影响（向后兼容）", () => {
    const calls: Array<{ given: string; correct: boolean; skipped: boolean }> = [];
    const legacy = (given: string, correct: boolean, skipped: boolean): void => {
      calls.push({ given, correct, skipped });
    };
    render(<QuizCard quiz={fillQuiz} onAnswered={legacy} />);
    fireEvent.click(screen.getByText("比较确定"));
    submitAnswer("Paris");
    expect(calls).toEqual([{ given: "Paris", correct: true, skipped: false }]);
  });
});
