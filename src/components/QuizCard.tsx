/**
 * 检验题卡片：AI 通过 emit_question 出题，学习者在此作答。
 * 题型：选择 / 填空 / 打字拼写（自动判分）/ 解答步骤题（对照解析自评）。
 * 作答状态可持久化恢复（刷新不丢）；支持「不会」；答案支持多候选（/ 分隔的同义表达）。
 * 作答前可选信心档（25/50/75/100，校准自信度）随答案回流；答错后可补「我当时的想法」转给老师。
 * 输入框非受控——按键不触发组件树重渲染（性能红线）。
 */
import { memo, useRef, useState } from "react";
import type { QuizQuestion } from "../ai/teaching";
import { answersMatch, normalizeAnswer } from "../practice/check";
import { SymbolPad } from "./SymbolPad";

export interface QuizAnswerState {
  given?: string;
  correct?: boolean;
  skipped?: boolean;
  answeredAt?: number;
  /** 作答时选中的信心档（25/50/75/100）；没选则无 */
  confidence?: number;
  /** 答错后补写的「我当时的想法」 */
  thoughts?: string;
}

/** 答案可能是 "a lot of / lots of" 这类多候选；数字/分数（2/3）不当分隔 */
function acceptedAnswers(answer: string): string[] {
  const trimmed = answer.trim();
  if (/^[\d./\s%]+$/.test(trimmed)) return [trimmed]; // 数字/分数保护
  return trimmed
    .split(/\s*[/|｜；;、]\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function isCorrect(given: string, answer: string): boolean {
  if (normalizeAnswer(given).length === 0) return false;
  // 先整体匹配（数学式如 "x/2" 不能被斜杠误拆），再试多候选
  if (answersMatch(given, answer)) return true;
  return acceptedAnswers(answer).some((a) => answersMatch(given, a));
}

/** 信心档（校准自信度）：不选也行，选了可以改 */
const CONFIDENCE_LEVELS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 25, label: "没把握" },
  { value: 50, label: "有点把握" },
  { value: 75, label: "比较确定" },
  { value: 100, label: "很确定" },
];

export const QuizCard = memo(function QuizCard({
  quiz,
  answered,
  onAnswered,
  onThoughts,
}: {
  quiz: QuizQuestion;
  /** 已持久化的作答状态（有值 = 已答，只读展示，不再回流 AI） */
  answered?: QuizAnswerState;
  /** 作答后回调（答案与信心档回流给 AI）；已答过的题不会重复触发；旧的三参调用方不受影响 */
  onAnswered?: (given: string, correct: boolean, skipped: boolean, confidence?: number) => void;
  /** 答错后把「我当时的想法」转给老师（可选） */
  onThoughts?: (text: string) => void;
}) {
  const [result, setResult] = useState<{ given: string; correct: boolean; skipped?: boolean } | null>(
    answered && (answered.given !== undefined || answered.skipped)
      ? { given: answered.given ?? "", correct: answered.correct === true, skipped: answered.skipped }
      : null,
  );
  // 解答题：先亮答案，再自评
  const [solutionGiven, setSolutionGiven] = useState<string | null>(null);
  const [confidence, setConfidence] = useState<number | null>(null);
  // 「我当时的想法」：折叠面板 + 本地已发送态（恢复已答时有 thoughts 即视为已发送）
  const restoredThoughts = answered?.thoughts?.trim();
  const [sentThoughts, setSentThoughts] = useState<string | null>(
    restoredThoughts && restoredThoughts.length > 0 ? restoredThoughts : null,
  );
  const [thoughtsOpen, setThoughtsOpen] = useState<boolean>(Boolean(sentThoughts));
  const inputRef = useRef<HTMLInputElement>(null);
  const thoughtsRef = useRef<HTMLTextAreaElement>(null);
  const firedRef = useRef(result !== null); // 已答过的不再回流

  const finish = (given: string, correct: boolean, skipped: boolean): void => {
    setResult({ given, correct, skipped });
    if (!firedRef.current) {
      firedRef.current = true;
      onAnswered?.(given, correct, skipped, confidence ?? undefined);
    }
  };

  /** 空文本不发；500 字封顶；发送后进入已发送态 */
  const sendThoughts = (): void => {
    const text = (thoughtsRef.current?.value ?? "").trim().slice(0, 500);
    if (text.length === 0 || sentThoughts !== null) return;
    setSentThoughts(text);
    onThoughts?.(text);
  };

  const submit = (given: string): void => {
    if (quiz.type === "solution") {
      setSolutionGiven(given.trim());
      return;
    }
    finish(given, isCorrect(given, quiz.answer), false);
  };

  const awaitingSelfGrade = quiz.type === "solution" && solutionGiven !== null && result === null;
  const typeLabel =
    quiz.type === "choice"
      ? "选择题"
      : quiz.type === "fill"
        ? "填空题"
        : quiz.type === "solution"
          ? "解答题"
          : "打字拼写";

  // 信心选择行：作答区下方（解答题自评前也问一次），默认不选
  const confidenceRow = (
    <div className="mt-3">
      <p className="mb-1.5 text-xs text-faint">这题你有多大把握？</p>
      <div className="flex flex-wrap gap-2">
        {CONFIDENCE_LEVELS.map(({ value, label }) => {
          const selected = confidence === value;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={selected}
              onClick={() => setConfidence(selected ? null : value)}
              className={
                selected
                  ? "rounded-full border border-pine bg-pine-soft px-3.5 py-1.5 text-sm text-pine"
                  : "rounded-full border border-hair bg-surface px-3.5 py-1.5 text-sm text-graphite transition-colors hover:border-graphite/40"
              }
            >
              {label}
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="mt-4 rounded-lg border border-hair border-l-[3px] border-l-pine bg-pine-soft/50 p-4">
      <div className="mb-2 flex items-baseline gap-2.5">
        <span className="text-[11px] font-medium tracking-[0.32em] text-pine">检　验</span>
        <span className="text-xs text-faint">{typeLabel}</span>
      </div>

      <p className="select-text font-serif text-[17px] font-semibold leading-relaxed text-ink">{quiz.prompt}</p>

      {!result && !awaitingSelfGrade ? (
        <div className="mt-3">
          {quiz.type === "choice" ? (
            <div className="flex flex-wrap gap-2">
              {(quiz.options ?? []).map((opt) => (
                <button
                  key={opt}
                  onClick={() => submit(opt)}
                  className="rounded-full border border-hair bg-surface px-4 py-1.5 text-sm text-graphite transition-colors hover:border-pine hover:text-pine"
                >
                  {opt}
                </button>
              ))}
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submit(inputRef.current?.value ?? "");
              }}
              className="flex items-end gap-3"
            >
              <div className="field-line flex-1">
                <input
                  ref={inputRef}
                  autoFocus
                  placeholder={
                    quiz.type === "typing" ? "拼写英文…" : quiz.type === "solution" ? "写出你的解答…" : "填入答案…"
                  }
                  className="w-full bg-transparent py-1 text-[15px] text-ink outline-none placeholder:text-faint"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <button
                type="submit"
                className="rounded-full bg-pine px-4 py-1.5 text-sm font-medium text-white transition-colors hover:bg-pine-deep"
              >
                作答
              </button>
            </form>
          )}
          {/* 数学符号垫：键盘打不出 ²、√、× 就点这里 */}
          {quiz.type !== "choice" ? (
            <SymbolPad getTarget={() => inputRef.current} className="mt-2" />
          ) : null}
          {confidenceRow}
          <button onClick={() => finish("", false, true)} className="mt-2 text-xs text-faint transition-colors hover:text-graphite">
            不会，看答案
          </button>
        </div>
      ) : null}

      {awaitingSelfGrade ? (
        <div className="mt-3 space-y-1.5">
          <p className="text-sm text-graphite">
            你的解答：<span className="text-ink">{solutionGiven || "（空）"}</span>
          </p>
          <p className="text-sm text-graphite">
            参考答案：<span className="font-medium text-ink">{quiz.answer}</span>
          </p>
          {quiz.explanation ? <p className="text-sm text-graphite">{quiz.explanation}</p> : null}
          {confidenceRow}
          <div className="flex gap-2 pt-1">
            <button
              onClick={() => finish(solutionGiven ?? "", true, false)}
              className="rounded-full border border-pine/30 bg-surface px-4 py-1.5 text-sm text-pine transition-colors hover:bg-pine-soft"
            >
              ✓ 我做对了
            </button>
            <button
              onClick={() => finish(solutionGiven ?? "", false, false)}
              className="rounded-full border border-clay/30 bg-surface px-4 py-1.5 text-sm text-clay transition-colors hover:bg-clay-soft"
            >
              ✗ 还没掌握
            </button>
          </div>
        </div>
      ) : null}

      {result ? (
        <div className="fade-in mt-3 space-y-1.5">
          <p
            className={
              result.skipped
                ? "text-sm font-medium text-graphite"
                : result.correct
                  ? "text-sm font-medium text-pine"
                  : "text-sm font-medium text-clay"
            }
          >
            {result.skipped
              ? "已跳过。先看答案，下次试着自己写。"
              : result.correct
                ? "✓ 正确！"
                : `✗ 答错了，你写的是：${result.given || "（空）"}`}
          </p>
          {!result.correct ? (
            <p className="text-sm text-graphite">
              正确答案：<span className="font-medium text-ink">{quiz.answer}</span>
            </p>
          ) : null}
          {quiz.explanation ? <p className="text-sm text-graphite">{quiz.explanation}</p> : null}
          {!result.correct && !result.skipped ? (
            <div className="pt-1">
              <button
                type="button"
                aria-expanded={thoughtsOpen}
                onClick={() => setThoughtsOpen((open) => !open)}
                className="text-xs text-graphite transition-colors hover:text-ink"
              >
                说说你刚才是怎么想的？（可选，帮老师找到你卡住的地方）
              </button>
              {thoughtsOpen ? (
                <div className="mt-2 space-y-2">
                  <textarea
                    ref={thoughtsRef}
                    rows={3}
                    maxLength={500}
                    defaultValue={sentThoughts ?? undefined}
                    placeholder="比如：我把题意理解成了…"
                    className="w-full resize-y rounded-lg border border-faint bg-surface px-3 py-2 text-sm text-ink transition-colors placeholder:text-faint hover:border-graphite"
                  />
                  {sentThoughts !== null ? (
                    <button
                      type="button"
                      disabled
                      className="rounded-full border border-pine/30 bg-pine-soft px-3.5 py-1.5 text-sm text-pine"
                    >
                      已告诉老师 ✓
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={sendThoughts}
                      className="rounded-full bg-pine px-3.5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-pine-deep"
                    >
                      告诉老师
                    </button>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}
          {!result.correct && quiz.type !== "solution" && !result.skipped ? (
            <button
              onClick={() => {
                setResult(null);
                firedRef.current = false;
                if (inputRef.current) inputRef.current.value = "";
              }}
              className="text-xs text-pine transition-colors hover:text-pine-deep hover:underline"
            >
              再试一次
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});
