import { afterEach, describe, expect, it, vi } from "vitest";
import {
  runTeachingTurn,
  phaseDirective,
  type PropositionInput,
  type QuizQuestion,
  type WordInput,
} from "../src/ai/teaching";
import type { ChatMessage } from "../src/ai/types";

function sse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
  return new Response(stream, { status: 200 });
}

function textReply(text: string): Response {
  return sse([`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n`, "data: [DONE]\n"]);
}

function toolReply(id: string, name: string, args: string): Response {
  const delta = { tool_calls: [{ index: 0, id, function: { name, arguments: args } }] };
  return sse([`data: ${JSON.stringify({ choices: [{ delta }] })}\n`, "data: [DONE]\n"]);
}

const config = { baseUrl: "http://x/v1", apiKey: "", model: "m" };
const deps = {
  savePropositions: async (_items: PropositionInput[]) => {},
  saveWords: async (_words: WordInput[]) => {},
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("phaseDirective", () => {
  it("每个阶段都有指令", () => {
    for (const p of ["measure", "plan", "teach", "practice", "done"] as const) {
      expect(phaseDirective(p)).toContain("阶段指令");
    }
  });
});

describe("runTeachingTurn", () => {
  it("纯文本回复直接结束回合", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => textReply("你好，我们开始吧。")));
    const appended = await runTeachingTurn(config, [{ role: "user", content: "hi" }], deps);
    expect(appended).toHaveLength(1);
    expect(appended[0].role).toBe("assistant");
    expect(appended[0].content).toBe("你好，我们开始吧。");
  });

  it("工具调用 → 结果回填 → 最终文本的完整链路", async () => {
    const responses = [
      toolReply("c1", "emit_question", JSON.stringify({
        question: { type: "typing", prompt: "拼写：苹果", answer: "apple", explanation: "名词" },
      })),
      textReply("很好，进入下一步。"),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => responses.shift()!));

    const questions: QuizQuestion[] = [];
    const appended = await runTeachingTurn(config, [{ role: "user", content: "hi" }], deps, {
      onQuestion: (q) => questions.push(q),
    });

    expect(questions).toEqual([
      { type: "typing", prompt: "拼写：苹果", answer: "apple", explanation: "名词", options: undefined },
    ]);
    expect(appended.map((m) => m.role)).toEqual(["assistant", "tool", "assistant"]);
    expect(appended[1].toolCallId).toBe("c1");
    expect(appended[1].content).toContain("已展示");
    expect(appended[2].content).toBe("很好，进入下一步。");
  });

  it("save_propositions 保存知识点并回成功文本", async () => {
    const saved: PropositionInput[][] = [];
    const responses = [
      toolReply("c1", "save_propositions", JSON.stringify({
        items: [{ text: "apply for 申请（工作/职位）", kind: "vocabulary", dependsOn: ["apply"] }],
      })),
      textReply("已记录。"),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => responses.shift()!));

    await runTeachingTurn(config, [{ role: "user", content: "hi" }], {
      ...deps,
      savePropositions: async (items) => { saved.push(items); },
    });
    expect(saved).toHaveLength(1);
    expect(saved[0][0]).toMatchObject({ text: "apply for 申请（工作/职位）", kind: "vocabulary" });
  });

  it("save_words 保存单词与使用场景并过滤坏条目", async () => {
    const savedWords: WordInput[][] = [];
    const responses = [
      toolReply("c1", "save_words", JSON.stringify({
        words: [
          { word: "Apply", meaning: "申请", usage: [{ en: "apply for a job", zh: "求职" }] },
          { word: "  ", meaning: "坏条目", usage: [{ en: "x" }] },
          { word: "noUsage", meaning: "坏条目2", usage: [] },
        ],
      })),
      textReply("词已入库。"),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => responses.shift()!));

    const appended = await runTeachingTurn(config, [{ role: "user", content: "hi" }], {
      ...deps,
      saveWords: async (words) => { savedWords.push(words); },
    });
    expect(savedWords).toHaveLength(1);
    expect(savedWords[0]).toHaveLength(1);
    expect(savedWords[0][0].word).toBe("Apply");
    expect(appended[1].content).toContain("已保存 1 个单词");
  });

  it("save_words 全部非法时回错误提示", async () => {
    const responses = [
      toolReply("c1", "save_words", JSON.stringify({ words: [{ word: "x" }] })),
      textReply("好的。"),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => responses.shift()!));
    const appended = await runTeachingTurn(config, [{ role: "user", content: "hi" }], deps);
    expect(appended[1].content).toContain("没有合法的词条");
  });

  it("工具参数非法时回错误文本而不是崩溃", async () => {
    const responses = [
      toolReply("c1", "emit_question", "{bad json"),
      textReply("我重新出题。"),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => responses.shift()!));
    const appended = await runTeachingTurn(config, [{ role: "user", content: "hi" }], deps);
    expect(appended[1].role).toBe("tool");
    expect(appended[1].content).toContain("JSON");
  });

  it("选择题缺 options 被拒绝并提示", async () => {
    const responses = [
      toolReply("c1", "emit_question", JSON.stringify({
        question: { type: "choice", prompt: "选一个", answer: "a" },
      })),
      textReply("好的。"),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => responses.shift()!));
    const appended = await runTeachingTurn(config, [{ role: "user", content: "hi" }], deps);
    expect(appended[1].content).toContain("options");
  });

  it("工具轮次达上限后强制收尾", async () => {
    // 每轮都调用工具 → 触发上限 → 最后一次纯文本
    const toolResponses = Array.from({ length: 6 }, () =>
      toolReply("c", "emit_question", JSON.stringify({
        question: { type: "fill", prompt: "p", answer: "a" },
      })),
    );
    const responses = [...toolResponses, textReply("总结：今天到此为止。")];
    vi.stubGlobal("fetch", vi.fn(async () => responses.shift()!));

    const appended = await runTeachingTurn(config, [{ role: "user", content: "hi" }], deps);
    const last = appended[appended.length - 1];
    expect(last.role).toBe("assistant");
    expect(last.content).toBe("总结：今天到此为止。");
    // 6 轮 ×（assistant+tool）+ 最终 assistant
    expect(appended).toHaveLength(13);
  });

  it("set_phase 推进阶段并回调 onPhaseChange", async () => {
    const phases: string[] = [];
    const responses = [
      toolReply("c1", "set_phase", JSON.stringify({ phase: "plan", reason: "摸底够了" })),
      textReply("我们进入规划。"),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => responses.shift()!));

    const appended = await runTeachingTurn(config, [{ role: "user", content: "hi" }], {
      ...deps,
      onPhaseChange: (p) => {
        phases.push(p);
      },
    });
    expect(phases).toEqual(["plan"]);
    expect(appended[1].content).toContain("阶段已切换为 plan");
  });

  it("set_phase 非法阶段被拒绝", async () => {
    const responses = [
      toolReply("c1", "set_phase", JSON.stringify({ phase: "hack" })),
      textReply("好的。"),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => responses.shift()!));
    const appended = await runTeachingTurn(config, [{ role: "user", content: "hi" }], deps);
    expect(appended[1].content).toContain("phase 取值不合法");
  });

  it("save_plan 保存学习计划并回执", async () => {
    const savedPlans: unknown[] = [];
    const responses = [
      toolReply("c1", "save_plan", JSON.stringify({
        nodes: [{ id: "vocab", title: "基础词汇" }, { id: "expr", title: "面试表达" }],
        edges: [{ from: "vocab", to: "expr" }],
      })),
      textReply("计划已定。"),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => responses.shift()!));

    const appended = await runTeachingTurn(config, [{ role: "user", content: "hi" }], {
      ...deps,
      onPlanSave: (p) => {
        savedPlans.push(p);
      },
    });
    expect(savedPlans).toHaveLength(1);
    expect(appended[1].content).toContain("2 个节点");
  });

  it("save_plan 非法计划（循环）被打回", async () => {
    const responses = [
      toolReply("c1", "save_plan", JSON.stringify({
        nodes: [{ id: "a", title: "x" }, { id: "b", title: "y" }],
        edges: [{ from: "a", to: "b" }, { from: "b", to: "a" }],
      })),
      textReply("我修正计划。"),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => responses.shift()!));
    const appended = await runTeachingTurn(config, [{ role: "user", content: "hi" }], deps);
    expect(appended[1].content).toContain("计划不合法");
  });

  it("出题带 nodeId 时校验计划节点（坏 id 打回）", async () => {
    const responses = [
      toolReply("c1", "emit_question", JSON.stringify({
        question: { type: "fill", prompt: "p", answer: "a", nodeId: "ghost" },
      })),
      textReply("好的。"),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => responses.shift()!));
    const appended = await runTeachingTurn(
      config,
      [{ role: "user", content: "hi" }],
      deps,
      {},
      undefined,
      { initialPlan: { nodes: [{ id: "vocab", title: "词汇" }], edges: [] } },
    );
    expect(appended[1].content).toContain("不在计划中");
  });

  it("出题带 nodeId 且匹配计划时正常出题（进度可派生）", async () => {
    const questions: { nodeId?: string }[] = [];
    const responses = [
      toolReply("c1", "emit_question", JSON.stringify({
        question: { type: "typing", prompt: "p", answer: "a", nodeId: "vocab" },
      })),
      textReply("继续。"),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => responses.shift()!));
    await runTeachingTurn(
      config,
      [{ role: "user", content: "hi" }],
      deps,
      { onQuestion: (q) => questions.push(q) },
      undefined,
      { initialPlan: { nodes: [{ id: "vocab", title: "词汇" }], edges: [] } },
    );
    expect(questions[0].nodeId).toBe("vocab");
  });

  it("没有计划时出教学题被打回（先 save_plan）", async () => {
    const responses = [
      toolReply("c1", "emit_question", JSON.stringify({
        question: { type: "fill", prompt: "p", answer: "a", nodeId: "x" },
      })),
      textReply("好的。"),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => responses.shift()!));
    const appended = await runTeachingTurn(config, [{ role: "user", content: "hi" }], deps);
    expect(appended[1].content).toContain("还没有学习计划");
  });

  it("一题一框：多道小题塞一个题目被打回", async () => {
    const responses = [
      toolReply("c1", "emit_question", JSON.stringify({
        question: {
          type: "fill",
          prompt: "1. 一加一等于？\n2. 二加二等于？\n3. 三加三等于？",
          answer: "2",
        },
      })),
      textReply("我拆开重出。"),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => responses.shift()!));
    const appended = await runTeachingTurn(config, [{ role: "user", content: "hi" }], deps);
    expect(appended[1].content).toContain("只能有一道题");
  });

  it("未知工具得到提示文本", async () => {
    const responses = [
      toolReply("c1", "hack_tool", "{}"),
      textReply("明白。"),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => responses.shift()!));
    const appended = await runTeachingTurn(config, [{ role: "user", content: "hi" }], deps);
    expect(appended[1].content).toContain("未知工具");
  });
});

describe("消息历史", () => {
  it("system 提示词置于历史最前", async () => {
    const fetchMock = vi.fn(async () => textReply("ok"));
    vi.stubGlobal("fetch", fetchMock);
    const history: ChatMessage[] = [{ role: "user", content: "hi" }];
    await runTeachingTurn(config, history, deps);
    const init = (fetchMock.mock.calls[0] as unknown[])[1] as RequestInit;
    const body = JSON.parse(String(init.body)) as {
      messages: { role: string; content?: string | null }[];
    };
    expect(body.messages[0].role).toBe("system");
    expect(body.messages[body.messages.length - 1].content).toBe("hi");
  });
});
