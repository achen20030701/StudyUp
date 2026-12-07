/**
 * 教学会话回合循环：流式调用 → 工具执行 → 结果回填 → 直到纯文本回复。
 * 与 UI/存储解耦：知识沉淀通过 deps 注入。
 */
import { AiError, streamChat } from "./client";
import { validatePlan, type PlanData } from "./plan";
import { validateDiagram, type StoredDiagram } from "../diagram/schema";
import type { NativeSearchSpec } from "../providers";
import { teachingTools, TEACHING_SYSTEM_PROMPT } from "./prompts";
import type { SearchHit } from "./search";
import type { ChatMessage, ProviderConfig, ToolCall, ToolSpec } from "./types";

/** 检验题（UI 渲染作答） */
export interface QuizQuestion {
  type: "choice" | "fill" | "typing" | "solution";
  prompt: string;
  options?: string[];
  answer: string;
  explanation?: string;
  /** 所属学习计划节点 id（教学阶段出题携带，进度由它派生） */
  nodeId?: string;
}

/** 知识点输入（save_propositions 的条目）：类别随学科自适应 */
export type PropositionKind =
  | "vocabulary"
  | "grammar"
  | "usage"
  | "concept"
  | "formula"
  | "method"
  | "pitfall";

export interface PropositionInput {
  text: string;
  kind: PropositionKind;
  dependsOn?: string[];
}

/** 单词输入（save_words 的条目）：单词 + 使用场景 */
export interface WordInput {
  word: string;
  phonetic?: string;
  meaning: string;
  usage: { en: string; zh?: string; note?: string }[];
}

/** 教学阶段 */
export type Phase = "measure" | "plan" | "teach" | "practice" | "done";

export interface TeachingDeps {
  savePropositions: (items: PropositionInput[]) => Promise<void>;
  saveWords: (words: WordInput[]) => Promise<void>;
  /** AI 调用 set_phase 时同步阶段（UI 更新会话阶段） */
  onPhaseChange?: (phase: Phase) => Promise<void> | void;
  /** AI 调用 save_plan 时持久化学习计划 */
  onPlanSave?: (plan: PlanData) => Promise<void> | void;
  /** 检索导入资料（提供后 AI 可调用 search_materials） */
  searchMaterials?: (query: string) => Promise<string>;
  /** 可选联网搜索（配置了搜索 key 才提供；提供后 AI 可调用 web_search 工具） */
  search?: (query: string) => Promise<string>;
}

/** 回合选项 */
export interface TurnOptions {
  /** 覆盖系统提示词（按学习内容参数化，见 buildTeachingPrompt） */
  systemPrompt?: string;
  /** 学习内容类型：english 启用 save_words 工具，默认 general */
  kind?: "general" | "english";
  /** 本回合开始时的既有学习计划（用于出题 nodeId 校验） */
  initialPlan?: PlanData | null;
  /** 模型原生联网能力（route=native 且预设支持时传入）：参数随请求透传，引文经 events.onSearchHits 回传 */
  nativeSearch?: NativeSearchSpec | null;
}

export interface TeachingEvents {
  /** 流式文本增量 */
  onText?: (delta: string) => void;
  /** AI 出题（在工具执行时触发，UI 挂到当前消息下渲染） */
  onQuestion?: (q: QuizQuestion) => void;
  /** AI 画图（分步白板，挂到当前消息下渲染） */
  onDiagram?: (d: StoredDiagram) => void;
  /** 原生联网搜索引文（转成 SearchHit 形状，UI 落库为来源卡片） */
  onSearchHits?: (hits: SearchHit[]) => void;
}

/** 单轮最大工具往返次数，防止失控循环 */
const MAX_TOOL_ROUNDS = 6;

/** 历史上下文上限：超出只带最近 N 条（长会话防 API 溢出，R7） */
const HISTORY_LIMIT = 40;

/** 阶段切换指令（UI 按钮触发，显式推进状态机，避免脆弱的自动识别） */
export function phaseDirective(phase: Phase): string {
  switch (phase) {
    case "measure":
      return "[阶段指令] 现在进入「测量」阶段：诊断我的当前水平，确定教学起点。";
    case "plan":
      return "[阶段指令] 现在进入「规划」阶段：根据已了解的情况给出学习计划。";
    case "teach":
      return "[阶段指令] 现在进入「教学」阶段：按计划逐步教学，每步预测-讲解-检验。";
    case "practice":
      return "[阶段指令] 现在进入「练习」阶段：总结今天的词与用法，给我练习指引。";
    case "done":
      return "[阶段指令] 结束本次学习。";
  }
}

/** 解析工具参数；失败返回 null 并给模型回错误文本 */
function parseToolArgs<T>(call: ToolCall): { ok: true; data: T } | { ok: false; error: string } {
  try {
    return { ok: true, data: JSON.parse(call.arguments || "{}") as T };
  } catch {
    return { ok: false, error: "参数不是合法 JSON，请重新调用该工具。" };
  }
}

/** 执行单个工具调用，返回给模型的工具结果文本 */
async function executeTool(
  call: ToolCall,
  deps: TeachingDeps,
  events: TeachingEvents,
  ctx: { plan: PlanData | null },
): Promise<string> {
  if (call.name === "emit_question") {
    const parsed = parseToolArgs<{ question?: QuizQuestion }>(call);
    if (!parsed.ok) return parsed.error;
    const q = parsed.data.question;
    if (!q || typeof q.prompt !== "string" || typeof q.answer !== "string" || !["choice", "fill", "typing", "solution"].includes(q.type)) {
      return "题目缺少必要字段（type/prompt/answer），请重新调用。";
    }
    if (q.type === "choice" && (!Array.isArray(q.options) || q.options.length < 2)) {
      return "选择题需要至少 2 个 options，请重新调用。";
    }
    // 一题一框：出现多个题号/问号即视为多题合框，打回重出（用户反馈：几道题挤一框没法作答）
    const multiQuestionMarks = (q.prompt.match(/\n\s*\d+[.、)]\s/g) ?? []).length;
    if (multiQuestionMarks >= 2 || (q.prompt.match(/？|\?/g) ?? []).length > 2) {
      return "题目框里只能有一道题：请拆成多次 emit_question，每次一道，不要用编号把几道题拼在一起。";
    }
    // nodeId 校验（借鉴 LearnHarness：坏题在工具边界打回，到不了学习者）
    const nodeId = typeof q.nodeId === "string" ? q.nodeId.trim() : undefined;
    if (nodeId) {
      if (!ctx.plan) {
        return "还没有学习计划：教学出题前请先用 save_plan 保存计划。";
      }
      if (!ctx.plan.nodes.some((n) => n.id === nodeId)) {
        return `nodeId「${nodeId}」不在计划中，可用节点：${ctx.plan.nodes.map((n) => n.id).join(", ")}`;
      }
    }
    events.onQuestion?.({
      type: q.type,
      prompt: q.prompt,
      options: q.options,
      answer: q.answer,
      explanation: q.explanation,
      nodeId,
    });
    return "题目已展示给学习者。";
  }

  if (call.name === "save_words") {
    const parsed = parseToolArgs<{ words?: WordInput[] }>(call);
    if (!parsed.ok) return parsed.error;
    const words = parsed.data.words;
    if (!Array.isArray(words) || words.length === 0) return "words 不能为空，请重新调用。";
    const valid = words.filter(
      (w): w is WordInput =>
        w != null &&
        typeof w.word === "string" &&
        w.word.trim().length > 0 &&
        typeof w.meaning === "string" &&
        w.meaning.trim().length > 0 &&
        Array.isArray(w.usage) &&
        w.usage.some((u) => typeof u?.en === "string" && u.en.trim().length > 0),
    );
    if (valid.length === 0) {
      return "没有合法的词条（需要 word、meaning 与至少一条 usage.en），请重新调用。";
    }
    await deps.saveWords(
      valid.map((w) => ({
        word: w.word.trim(),
        phonetic: typeof w.phonetic === "string" ? w.phonetic : undefined,
        meaning: w.meaning.trim(),
        usage: w.usage
          .filter((u) => typeof u?.en === "string" && u.en.trim().length > 0)
          .map((u) => ({
            en: u.en.trim(),
            zh: typeof u.zh === "string" ? u.zh : undefined,
            note: typeof u.note === "string" ? u.note : undefined,
          })),
      })),
    );
    return `已保存 ${valid.length} 个单词到词本。`;
  }

  if (call.name === "save_propositions") {
    const parsed = parseToolArgs<{ items?: PropositionInput[] }>(call);
    if (!parsed.ok) return parsed.error;
    const items = parsed.data.items;
    if (!Array.isArray(items) || items.length === 0) return "items 不能为空，请重新调用。";
    const valid = items.filter(
      (it): it is PropositionInput =>
        it != null &&
        typeof it.text === "string" &&
        it.text.trim().length > 0 &&
        ["vocabulary", "grammar", "usage", "concept", "formula", "method", "pitfall"].includes(it.kind),
    );
    if (valid.length === 0) return "没有合法的知识点条目（需要 text 与 kind），请重新调用。";
    await deps.savePropositions(valid.map((it) => ({
      text: it.text.trim(),
      kind: it.kind,
      dependsOn: Array.isArray(it.dependsOn) ? it.dependsOn : [],
    })));
    return `已保存 ${valid.length} 个知识点。`;
  }

  if (call.name === "draw_diagram") {
    const parsed = parseToolArgs<Record<string, unknown>>(call);
    if (!parsed.ok) return parsed.error;
    try {
      const diagram = validateDiagram(parsed.data);
      events.onDiagram?.(diagram);
      return "图已展示给学习者。";
    } catch (e) {
      return `图不合法：${(e as Error).message}，请修正后重新调用。`;
    }
  }

  if (call.name === "save_plan") {
    const parsed = parseToolArgs<{ nodes?: unknown; edges?: unknown }>(call);
    if (!parsed.ok) return parsed.error;
    try {
      const plan = validatePlan(parsed.data);
      ctx.plan = plan;
      await deps.onPlanSave?.(plan);
      return `计划已保存：${plan.nodes.length} 个节点、${plan.edges.length} 条依赖。`;
    } catch (e) {
      return `计划不合法：${(e as Error).message}，请修正后重新调用。`;
    }
  }

  if (call.name === "set_phase") {
    const parsed = parseToolArgs<{ phase?: string; reason?: string }>(call);
    if (!parsed.ok) return parsed.error;
    const p = parsed.data.phase;
    if (!["measure", "plan", "teach", "practice", "done"].includes(p ?? "")) {
      return "phase 取值不合法（measure/plan/teach/practice/done），请重新调用。";
    }
    await deps.onPhaseChange?.(p as Phase);
    return `阶段已切换为 ${p}。`;
  }

  if (call.name === "search_materials") {
    const parsed = parseToolArgs<{ query?: string }>(call);
    if (!parsed.ok) return parsed.error;
    const q = parsed.data.query;
    if (typeof q !== "string" || q.trim().length === 0) return "query 不能为空，请重新调用。";
    if (!deps.searchMaterials) return "当前没有导入任何学习资料。";
    try {
      return (await deps.searchMaterials(q.trim())).slice(0, 6000);
    } catch (e) {
      return `资料检索失败：${(e as Error).message}`;
    }
  }

  if (call.name === "web_search") {
    const parsed = parseToolArgs<{ query?: string }>(call);
    if (!parsed.ok) return parsed.error;
    const q = parsed.data.query;
    if (typeof q !== "string" || q.trim().length === 0) return "query 不能为空，请重新调用。";
    if (!deps.search) return "当前未配置联网搜索，请用已有知识回答。";
    try {
      return (await deps.search(q.trim())).slice(0, 6000);
    } catch (e) {
      return `搜索失败：${(e as Error).message}`;
    }
  }

  return `未知工具 ${call.name}，请只使用提供的工具。`;
}

/**
 * 运行一个教学回合：
 * 入参 history 应包含完整对话（含本次用户输入在末尾）。
 * 返回本轮新增的消息（assistant 回复 + 工具结果），调用方负责持久化。
 */
export async function runTeachingTurn(
  config: ProviderConfig,
  history: ChatMessage[],
  deps: TeachingDeps,
  events: TeachingEvents = {},
  signal?: AbortSignal,
  options: TurnOptions = {},
): Promise<ChatMessage[]> {
  const systemPrompt = options.systemPrompt ?? TEACHING_SYSTEM_PROMPT;
  // 方案一（自动双轨）：模型原生联网优先，web_search 工具只在降级后启用；
  // 开关关闭/无能力时 options.nativeSearch 为空，行为等同现状
  let nativeActive = options.nativeSearch != null;
  const makeTools = (): ToolSpec[] =>
    teachingTools({
      kind: options.kind ?? "general",
      withSearch: typeof deps.search === "function" && !nativeActive,
      withMaterials: typeof deps.searchMaterials === "function",
    });
  let tools = makeTools();
  /** 调一次模型：原生搜索请求报错不砸教学——去掉参数重试一次并降级（重试仍失败照常抛 AiError） */
  const callModel = async (msgs: ChatMessage[], callTools: ToolSpec[]): Promise<ChatMessage> => {
    if (!nativeActive) return streamChat(config, msgs, callTools, events, signal);
    try {
      return await streamChat(config, msgs, callTools, events, signal, options.nativeSearch);
    } catch (e) {
      const partialDone = e instanceof AiError && (e.partialContent?.length ?? 0) > 0;
      if (signal?.aborted || partialDone) throw e; // 用户中止/断流续写不降级
      // 降级：去掉原生搜索参数重试一次；有搜索 key 时 web_search 工具从本次起可用
      nativeActive = false;
      tools = makeTools();
      return streamChat(config, msgs, tools, events, signal);
    }
  };
  // 本回合的计划上下文：save_plan 可整体重写；emit_question 据此校验 nodeId
  const ctx: { plan: PlanData | null } = { plan: options.initialPlan ?? null };
  // 超长历史：前段压缩成摘要（一次轻量调用），再带最近 N 条（S23 摘要记忆，替代硬截断）
  let trimmed = history;
  let trimmedNote: ChatMessage[] = [];
  if (history.length > HISTORY_LIMIT) {
    const head = history.slice(0, history.length - HISTORY_LIMIT);
    const recent = history.slice(-HISTORY_LIMIT);
    let digest = "";
    try {
      const summary = await streamChat(
        { ...config, temperature: 0 },
        [
          {
            role: "system",
            content:
              "把下面的教学对话压缩成简短要点（保留：学习目标、已掌握要点、未解决的疑问、学习者的特点），中文，10 句以内，只输出要点。",
          },
          {
            role: "user",
            content: head
              .map((m) => `${m.role}: ${m.content}`)
              .join("\n")
              .slice(0, 12000),
          },
        ],
        [],
        {},
        signal,
      );
      digest = summary.content.trim();
    } catch {
      // 摘要失败退化为前段片段，绝不因此中断教学
      digest = head.map((m) => m.content).join(" ").slice(0, 600);
    }
    trimmedNote = [{ role: "user", content: `（此前较早的对话摘要：${digest}）` }];
    trimmed = recent;
  }
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    ...trimmedNote,
    ...trimmed,
  ];
  const appended: ChatMessage[] = [];

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const reply = await callModel(messages, tools);
    messages.push(reply);
    appended.push(reply);

    const calls = reply.toolCalls ?? [];
    if (calls.length === 0) return appended; // 纯文本回复：回合结束

    for (const call of calls) {
      const result = await executeTool(call, deps, events, ctx);
      const toolMsg: ChatMessage = {
        role: "tool",
        content: result,
        toolCallId: call.id,
        name: call.name,
      };
      messages.push(toolMsg);
      appended.push(toolMsg);
    }
  }

  // 达到工具轮次上限：让模型给出收尾文本
  const final = await streamChat(
    config,
    [...messages, { role: "user", content: "[系统] 工具调用已达上限，请直接用文字总结当前进度并结束本轮。" }],
    [],
    events,
    signal,
  );
  appended.push(final);
  return appended;
}
