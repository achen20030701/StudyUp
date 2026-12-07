/**
 * 教学会话页：测量 → 规划 → 教学 → 练习 四阶段教学闭环。
 * 性能红线：输入框非受控，按键不触发页面级渲染；流式文本 80ms 批渲染。
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { AiError } from "../ai/client";
import { formatHits, planSearch, resolveSearchSettings, webSearchHits, type SearchConfig } from "../ai/search";
import {
  phaseDirective,
  runTeachingTurn,
  type Phase,
  type PropositionInput,
  type QuizQuestion,
  type WordInput,
} from "../ai/teaching";
import { buildTeachingPrompt } from "../ai/prompts";
import type { PlanData } from "../ai/plan";
import type { StoredDiagram } from "../diagram/schema";
import { DiagramView } from "../components/DiagramView";
import { formatMaterialHits, searchMaterials as searchMaterialChunks } from "../materials/search";
import { MarkdownLite } from "../components/MarkdownLite";
import { PlanPanel, collectTaggedNodeIds } from "../components/PlanPanel";
import { QuizCard } from "../components/QuizCard";
import { SpeechInput } from "../components/SpeechInput";
import { SymbolPad, insertAtCaret } from "../components/SymbolPad";
import { Tag } from "../components/ui";
import { useConfig } from "../config-context";
import {
  addModel,
  addPropositions,
  addWord,
  getSetting,
  getSession,
  getTrack,
  listMaterials,
  listNotes,
  listSessions,
  listWords,
  saveSession,
  setSetting,
  type MaterialRecord,
  type SearchSettings,
  type SessionRecord,
  type StoredMessage,
  type StoredQna,
  type StoredSource,
  type TrackRecord,
} from "../store/db";

/** 消息 + 挂载的检验题（含作答状态） */
type MsgQuiz = QuizQuestion & {
  given?: string;
  correct?: boolean;
  skipped?: boolean;
  answeredAt?: number;
  confidence?: number;
  thoughts?: string;
};
type Msg = Omit<StoredMessage, "quizzes"> & { quizzes?: MsgQuiz[] };

/** 快捷指令（方案一）：收纳为分组菜单，主界面保持安静 */
const QUICK_ACTION_GROUPS: {
  label: string;
  icon: "adjust" | "clock" | "check";
  items: { label: string; message: string }[];
}[] = [
  {
    label: "调整讲法",
    icon: "adjust",
    items: [
      { label: "太难了", message: "[太难了] 这个太难了，退一步，用更基础的例子讲。" },
      { label: "太简单", message: "[太简单] 这个太简单了，上一层难度，出个更综合的问题。" },
      { label: "换个例子", message: "[换个例子] 用生活里的场景把这个道理再讲一遍。" },
      { label: "苏格拉底模式", message: "[苏格拉底] 改用提问引导我，不要直接给答案。" },
      { label: "讲给我听", message: "[讲给我听] 让我用自己的话讲讲本节要点。" },
      { label: "变式重考", message: "[变式重考] 对我做错的题，换数字或换场景出一道新题。" },
    ],
  },
  {
    label: "时间安排",
    icon: "clock",
    items: [
      { label: "只有 15 分钟", message: "[时间预算] 我今天只有 15 分钟：把内容切成小步，讲到一个合适的停点就收，结尾告诉我下次从哪继续。" },
      { label: "30 分钟", message: "[时间预算] 我今天有 30 分钟：按这个时长安排这节课的节奏。" },
    ],
  },
  {
    label: "测评复盘",
    icon: "check",
    items: [
      { label: "周测", message: "[周测] 请出一份综合测验，覆盖我在这个学习内容里已学的要点，5 道题，一题一框，难度混合。" },
    ],
  },
];

const GROUP_ICONS: Record<"adjust" | "clock" | "check", ReactNode> = {
  adjust: (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
      <path d="M2 3h9M2 6.5h9M2 10h9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <circle cx="5" cy="3" r="1.5" fill="currentColor" />
      <circle cx="8.5" cy="6.5" r="1.5" fill="currentColor" />
      <circle cx="4" cy="10" r="1.5" fill="currentColor" />
    </svg>
  ),
  clock: (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
      <circle cx="6.5" cy="6.5" r="5" stroke="currentColor" strokeWidth="1.3" />
      <path d="M6.5 3.8v3l2 1.4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  ),
  check: (
    <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
      <rect x="1.5" y="1.5" width="10" height="10" rx="2.5" stroke="currentColor" strokeWidth="1.3" />
      <path d="M4 6.6l1.8 1.8L9 5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ),
};

function QuickActionsMenu({
  onSend,
  onWeekly,
}: {
  onSend: (message: string) => void;
  onWeekly: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  // 点外面 / Esc 收起
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex items-center gap-1.5 rounded-full border border-hair bg-surface px-3 py-1 text-xs text-graphite transition-colors hover:border-pine hover:text-pine"
      >
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="M2 3h8M2 6h8M2 9h8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          <circle cx="4.5" cy="3" r="1.3" fill="currentColor" />
          <circle cx="8" cy="6" r="1.3" fill="currentColor" />
          <circle cx="5.5" cy="9" r="1.3" fill="currentColor" />
        </svg>
        快捷指令
        <span className={`transition-transform ${open ? "rotate-180" : ""}`}>▾</span>
      </button>

      {open ? (
        <div className="absolute bottom-full left-0 z-20 mb-2 w-64 rounded-lg border border-hair bg-surface p-2 shadow-md">
          {QUICK_ACTION_GROUPS.map((group) => (
            <div key={group.label} className="mb-1 last:mb-0">
              <div className="flex items-center gap-1.5 px-2 pb-1 pt-1.5 text-xs text-faint">
                {GROUP_ICONS[group.icon]}
                {group.label}
              </div>
              {group.items.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onSend(item.message);
                  }}
                  className="block w-full rounded-md px-2.5 py-1.5 text-left text-sm text-ink transition-colors hover:bg-paper"
                >
                  {item.label}
                </button>
              ))}
            </div>
          ))}
          <div>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onWeekly();
              }}
              className="flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left text-sm text-ink transition-colors hover:bg-paper"
            >
              {GROUP_ICONS.check}
              周报（用我的学习数据复盘）
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * 把消息上的备注追问展开成对话序列（供 AI 读上下文）。
 * 追问不占主对话流，但模型要知道问答过什么。
 */
function flattenQna(messages: Msg[]): Msg[] {
  const out: Msg[] = [];
  for (const m of messages) {
    out.push(m);
    for (const q of m.qna ?? []) {
      out.push({ role: "user", content: `[追问] 关于「${q.anchor ?? ""}」：${q.question}` });
      out.push({ role: "assistant", content: q.answer ?? "" });
    }
  }
  return out;
}

const PHASES: { key: Phase; label: string }[] = [
  { key: "measure", label: "测量" },
  { key: "plan", label: "规划" },
  { key: "teach", label: "教学" },
  { key: "practice", label: "练习" },
  { key: "done", label: "完成" },
];

/** 线性步进：测量→规划→教学→练习，走过的步骤不可回退（纯状态显示，不承载点击） */
function PhaseStepper({ phase }: { phase: Phase }) {
  const steps = PHASES.filter((p) => p.key !== "done");
  const currentIndex = phase === "done" ? steps.length : steps.findIndex((p) => p.key === phase);
  return (
    <div className="flex items-center gap-1.5">
      {steps.map((p, i) => {
        const isDone = i < currentIndex;
        const isCurrent = i === currentIndex;
        return (
          <div key={p.key} className="flex items-center gap-1.5">
            {i > 0 ? <span className="h-px w-5 bg-hair" /> : null}
            <span
              className={`rounded-full px-2.5 py-1 text-xs ${
                isCurrent ? "bg-pine font-medium text-white" : isDone ? "text-graphite" : "text-faint"
              }`}
            >
              {isDone ? "✓ " : ""}
              {p.label}
            </span>
          </div>
        );
      })}
    </div>
  );
}

const STREAM_FLUSH_MS = 80;

/** 书卷正文：讲解的小节标题前加松绿短线（视觉稿 h2::before 形制），衬线标题由 MarkdownLite 提供 */
const BOOK_PROSE =
  "[&_h3]:before:mr-2.5 [&_h3]:before:inline-block [&_h3]:before:h-[3px] [&_h3]:before:w-[22px] [&_h3]:before:bg-pine [&_h3]:before:align-middle [&_h3]:before:content-['']";

/** 等待小话：AI 回复中轮播的一句轻松提示（独立组件，定时换句不打扰输入渲染） */
const WAITING_LINES = [
  "老师正在白板上画图，粉笔拿稳了…",
  "正在组织语言，马上就好…",
  "翻书找例子呢，稍等一下…",
  "正在把知识点嚼碎了喂给你…",
  "思考中……它是真的在想",
  "别急，好答案值得多等两秒…",
  "脑子里的草稿纸快写满了…",
  "正在校对例子，不让它糊弄你…",
  "思路跑到嘴边了，马上落笔…",
  "正把复杂的东西讲简单，这最费时间…",
];

function WaitingBar() {
  const [idx, setIdx] = useState(() => Math.floor(Math.random() * WAITING_LINES.length));
  useEffect(() => {
    const t = window.setInterval(() => setIdx((i) => (i + 1) % WAITING_LINES.length), 2600);
    return () => window.clearInterval(t);
  }, []);
  return (
    <div
      role="status"
      className="mb-2 flex items-center gap-2.5 rounded-lg border border-hair/70 bg-pine-soft/40 px-3 py-2 text-xs text-graphite"
    >
      <span className="flex gap-1" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="h-1.5 w-1.5 animate-pulse rounded-full bg-pine"
            style={{ animationDelay: `${i * 240}ms` }}
          />
        ))}
      </span>
      <span>{WAITING_LINES[idx]}</span>
    </div>
  );
}

/** 生成导入资料的提示词摘要（书名 + 首段预览，控制 token） */
function buildMaterialExcerpt(mats: MaterialRecord[]): string | undefined {
  if (mats.length === 0) return undefined;
  return mats
    .map((m) => {
      const first = (m.chunks[0]?.text ?? "").slice(0, 300);
      return `《${m.title}》（${m.format.toUpperCase()}，共 ${m.chunks.length} 段）：\n${first}…`;
    })
    .join("\n\n")
    .slice(0, 1500);
}

/** 消息下的操作行：复制 / 修改 / 重新生成 / 删除（文字可选中，这里是快捷方式） */
function MessageActions({
  text,
  align,
  onEdit,
  onDelete,
  onRegenerate,
}: {
  text: string;
  align: "left" | "right";
  onEdit?: () => void;
  onDelete?: () => void;
  onRegenerate?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={`mt-1.5 flex items-center gap-3 text-[11px] text-faint ${align === "right" ? "justify-end" : ""}`}>
      <button
        className="transition-colors hover:text-graphite"
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1200);
          });
        }}
      >
        {copied ? "已复制" : "复制"}
      </button>
      {onEdit ? (
        <button className="transition-colors hover:text-graphite" onClick={onEdit}>
          修改
        </button>
      ) : null}
      {onRegenerate ? (
        <button className="transition-colors hover:text-graphite" onClick={onRegenerate}>
          重新生成
        </button>
      ) : null}
      {onDelete ? (
        <button className="transition-colors hover:text-clay" onClick={onDelete}>
          删除
        </button>
      ) : null}
    </div>
  );
}

/** 图卡：白板图 + 复述/收藏操作 */
function DiagramBlock({
  diagram,
  onRetell,
  onSave,
}: {
  diagram: StoredDiagram;
  onRetell: (d: StoredDiagram) => void;
  onSave: (d: StoredDiagram) => void;
}) {
  return (
    <div className="mt-3">
      <DiagramView diagram={diagram} onRetell={() => onRetell(diagram)} />
      <div className="mt-1.5 flex gap-3 text-[11px] text-faint">
        <button className="hover:text-graphite" onClick={() => onSave(diagram)}>
          收进思维模型
        </button>
      </div>
    </div>
  );
}

interface MessageItemProps {
  msg: Msg;
  index: number;
  editing: boolean;
  onEdit: (index: number) => void;
  onSaveEdit: (index: number, text: string) => void;
  onCancelEdit: () => void;
  onDelete: (index: number) => void;
  onRegenerate: (index: number) => void;
  onQuizAnswered: (quiz: MsgQuiz, given: string, correct: boolean, skipped: boolean, confidence?: number) => void;
  onThoughts: (quiz: MsgQuiz, text: string) => void;
  onAsk: (index: number, anchor: string, question: string) => void;
  onCitation: (title: string, chunk: number) => void;
  onRetell: (d: StoredDiagram) => void;
  onSaveModel: (d: StoredDiagram) => void;
}

const MessageItem = memo(function MessageItem({
  msg,
  index,
  editing,
  onEdit,
  onSaveEdit,
  onCancelEdit,
  onDelete,
  onRegenerate,
  onQuizAnswered,
  onThoughts,
  onAsk,
  onRetell,
  onSaveModel,
  onCitation,
}: MessageItemProps) {
  const [draft, setDraft] = useState(msg.content);
  const [sel, setSel] = useState<string | null>(null); // 选中待追问的文字
  const askRef = useRef<HTMLInputElement>(null);

  // 控制消息（阶段指令）不进对话流，只体现为步进器状态
  if (msg.role === "user" && msg.content.startsWith("[阶段指令]")) return null;

  if (msg.role === "user") {
    return (
      <div className="flex flex-col items-end">
        {msg.images && msg.images.length > 0 ? (
          <div className="mb-1.5 flex max-w-[78%] flex-wrap justify-end gap-1.5">
            {msg.images.map((src, i) => (
              <img
                key={i}
                src={src}
                alt={`附图 ${i + 1}`}
                className="max-h-40 rounded-lg border border-hair object-cover"
              />
            ))}
          </div>
        ) : null}
        <div className="max-w-[78%] whitespace-pre-wrap rounded-xl rounded-br-md border border-hair bg-paper px-4 py-2.5 text-[15px] leading-relaxed text-ink select-text">
          {msg.content}
        </div>
        {editing ? (
          <div className="mt-2 w-[78%] rounded-lg border border-pine/40 bg-surface p-2">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={3}
              autoFocus
              className="w-full resize-none rounded-md border-0 bg-transparent px-1 py-1 text-[15px] leading-relaxed text-ink outline-none"
            />
            <div className="mt-1 flex justify-end gap-2">
              <button onClick={onCancelEdit} className="rounded-full px-2.5 py-1 text-xs text-graphite hover:bg-paper">
                取消
              </button>
              <button
                onClick={() => onSaveEdit(index, draft)}
                className="rounded-full bg-pine px-3 py-1 text-xs font-medium text-white hover:bg-pine-deep"
              >
                保存并重新回答
              </button>
            </div>
          </div>
        ) : (
          <MessageActions
            text={msg.content}
            align="right"
            onEdit={() => onEdit(index)}
            onDelete={() => onDelete(index)}
          />
        )}
      </div>
    );
  }

  if (msg.role !== "assistant") return null; // tool 结果不直接展示
  return (
    <div className="flex flex-col items-start">
      <div
        className={`w-full select-text ${BOOK_PROSE}`}
        onMouseUp={() => {
          const s = (window.getSelection()?.toString() ?? "").trim();
          setSel(s.length >= 2 && s.length <= 200 ? s : null);
        }}
      >
        {msg.content ? (
          <MarkdownLite text={msg.content} onCitation={onCitation} />
        ) : null}
      </div>

      {/* 选中文字 → 追问（vibe-learning 备注卡片） */}
      {sel ? (
        <div className="mt-2 flex w-full max-w-xl items-center gap-2 rounded-lg border border-hair bg-paper p-2">
          <span className="shrink-0 text-xs text-faint">追问「{sel.length > 24 ? `${sel.slice(0, 24)}…` : sel}」</span>
          <input
            ref={askRef}
            placeholder="想问什么…"
            className="flex-1 rounded-lg border border-faint bg-surface px-2 py-1 text-sm text-ink placeholder:text-faint"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                const q = askRef.current?.value.trim() ?? "";
                if (q) onAsk(index, sel, q);
                setSel(null);
              }
            }}
          />
          <button
            className="rounded-full bg-pine px-2.5 py-1 text-xs text-white transition-colors hover:bg-pine-deep"
            onClick={() => {
              const q = askRef.current?.value.trim() ?? "";
              if (q) onAsk(index, sel, q);
              setSel(null);
            }}
          >
            问
          </button>
          <button className="text-xs text-faint hover:text-graphite" onClick={() => setSel(null)}>
            取消
          </button>
        </div>
      ) : null}

      {(msg.diagrams ?? []).map((d, i) => (
        <DiagramBlock key={`d${i}`} diagram={d} onRetell={onRetell} onSave={onSaveModel} />
      ))}

      {/* 来源卡片（D6）：联网检索的出处可点开 */}
      {msg.sources && msg.sources.length > 0 ? (
        <details className="mt-3 w-full border-t border-hair pt-2">
          <summary className="cursor-pointer text-xs text-graphite">来源（{msg.sources.length} 条）</summary>
          <ul className="mt-2 space-y-1.5">
            {msg.sources.map((s, i) => (
              <li key={i} className="text-xs">
                {s.url ? (
                  <a href={s.url} target="_blank" rel="noreferrer" className="text-pine hover:underline">
                    {s.title || s.url}
                  </a>
                ) : (
                  <span className="text-ink">{s.title}</span>
                )}
                {s.snippet ? <span className="ml-2 text-faint">{s.snippet.slice(0, 80)}</span> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {(msg.quizzes ?? []).map((q, i) => (
        <QuizCard
          key={i}
          quiz={q}
          answered={{ given: q.given, correct: q.correct, skipped: q.skipped, answeredAt: q.answeredAt, confidence: q.confidence, thoughts: q.thoughts }}
          onAnswered={(given, correct, skipped, confidence) => onQuizAnswered(q, given, correct, skipped, confidence)}
          onThoughts={(text) => onThoughts(q, text)}
        />
      ))}

      {/* 备注卡片：这条消息上的追问与回答 */}
      {(msg.qna ?? []).map((q, i) => (
        <details key={`q${i}`} className="mt-3 w-full border-t border-hair pt-2">
          <summary className="cursor-pointer select-text text-xs text-graphite transition-colors hover:text-ink">
            追问：{q.anchor ? `「${q.anchor.length > 20 ? `${q.anchor.slice(0, 20)}…` : q.anchor}」` : ""}
            {q.question}
          </summary>
          <div className={`mt-2 select-text ${BOOK_PROSE}`}>
            <MarkdownLite text={q.answer ?? ""} onCitation={onCitation} />
          </div>
          {(q.diagrams ?? []).map((d, j) => (
            <DiagramBlock key={`qd${j}`} diagram={d} onRetell={onRetell} onSave={onSaveModel} />
          ))}
        </details>
      ))}

      {msg.content ? (
        <MessageActions text={msg.content} align="left" onRegenerate={() => onRegenerate(index)} />
      ) : null}
    </div>
  );
});

export default function SessionPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { provider } = useConfig();

  const [session, setSession] = useState<SessionRecord | null>(null);
  const [track, setTrack] = useState<TrackRecord | null>(null);
  const [materials, setMaterials] = useState<MaterialRecord[]>([]);
  const [searchCfg, setSearchCfg] = useState<SearchConfig | null>(null);
  // 旧设置缺新键时按默认迁移（webSearch=false / searchRoute="native"）；键名与 db.ts 的 SEARCH_SETTING_KEYS 一致
  const [searchSettings, setSearchSettings] = useState<SearchSettings>(() => resolveSearchSettings(undefined));
  const [contextReady, setContextReady] = useState(false); // track/资料/搜索加载完毕
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState("");
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [showPlan, setShowPlan] = useState(false);
  const [showAll, setShowAll] = useState(false); // 长会话折叠（R7）
  const [pendingImages, setPendingImages] = useState<string[]>([]); // 待发送附图（S12）

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const phaseRef = useRef<Phase | null>(null); // 回合中 set_phase 的最新阶段
  const planRef = useRef<PlanData | null>(null); // 回合中 save_plan 的最新计划
  const stickRef = useRef(true); // 是否跟随滚动到底部
  const answerQueueRef = useRef<{ text: string; phase?: Phase }[]>([]); // 忙时排队的作答（R1）
  const retryBaseRef = useRef<SessionRecord | null>(null); // 出错回合的重试基点（O2）
  const sendRef = useRef<(text: string, phase?: Phase) => Promise<void>>(async () => {});
  const sessionRef = useRef<SessionRecord | null>(null); // 最新会话快照（防旧闭包覆盖，第二轮走查 #1）
  const sourcesRef = useRef<StoredSource[]>([]); // 本回合联网检索的来源（D6）
  const imgInputRef = useRef<HTMLInputElement>(null); // 附图选择（S12）
  // 流式缓冲：增量只写 ref，定时刷入 state（避免逐 token 重渲染）
  const streamBuf = useRef("");
  const streamTimer = useRef<number | null>(null);

  const messages = useMemo<Msg[]>(() => (session?.messages as Msg[]) ?? [], [session]);

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, []);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    void (async () => {
      const s = await getSession(id);
      if (!alive) return;
      if (!s) {
        setMissing(true);
        return;
      }
      // 继续上次（G6）：记下最近会话供首页直达
      void setSetting("lastSessionId", id);
      // 一次性把上下文取齐再进入界面（第二轮走查 #2：自动开始不能在缺资料/搜索配置时抢跑）
      // 任一读库失败不卡死：降级为空上下文继续（第三轮走查 #2）
      const [t, m, c, ws, sr] = await Promise.all([
        s.trackId != null ? getTrack(s.trackId) : Promise.resolve(undefined),
        s.trackId != null ? listMaterials(s.trackId) : Promise.resolve([] as MaterialRecord[]),
        getSetting<SearchConfig | null>("search", null),
        getSetting<unknown>("webSearch", undefined),
        getSetting<unknown>("searchRoute", undefined),
      ]).catch(() => [undefined, [] as MaterialRecord[], null, undefined, undefined] as const);
      if (!alive) return;
      sessionRef.current = s;
      setSession(s);
      setTrack(t ?? null);
      setMaterials(m);
      setSearchCfg(c);
      // 旧设置缺新键时按默认迁移（webSearch=false / searchRoute="native"）
      setSearchSettings(resolveSearchSettings({ webSearch: ws, searchRoute: sr }));
      setContextReady(true);
    })();
    return () => {
      alive = false;
    };
  }, [id]);

  // 新消息到达时滚动到底部
  useEffect(() => {
    scrollToBottom();
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length, scrollToBottom]);

  const scheduleFlush = useCallback(() => {
    if (streamTimer.current !== null) return;
    streamTimer.current = window.setTimeout(() => {
      streamTimer.current = null;
      setStreamingText(streamBuf.current);
      // 流式输出期间跟随滚动（用户上翻浏览时不打扰）
      scrollToBottom();
    }, STREAM_FLUSH_MS);
  }, [scrollToBottom]);

  /** 运行一个教学回合（已有 base 对话 → AI 流式回复 + 工具沉淀） */
  const runTurnFrom = useCallback(
    async (base: SessionRecord) => {
      if (!provider) return;
      setError(null);
      setBusy(true);
      busyRef.current = true;
      phaseRef.current = null;
      planRef.current = null;
      streamBuf.current = "";
      setStreamingText("");
      stickRef.current = true;
      const quizzes: QuizQuestion[] = [];
      const diagrams: StoredDiagram[] = [];
      sourcesRef.current = [];
      const controller = new AbortController();
      abortRef.current = controller;
      const history: Msg[] = base.messages as Msg[];
      // 备注追问展开成对话供模型读上下文（不占主对话流）
      const aiHistory = flattenQna(history);

      try {
        // 搜索路由（方案一）：原生联网优先 / 强制服务 / 完全不搜
        const plan = planSearch(searchSettings, provider.baseUrl, searchCfg != null);
        const appended = await runTeachingTurn(
          provider,
          aiHistory,
          {
            saveWords: async (words: WordInput[]) => {
              for (const w of words) {
                await addWord({ ...w, trackId: base.trackId, sourceSessionId: base.id });
              }
            },
            savePropositions: async (items: PropositionInput[]) => {
              await addPropositions(
                items.map((it) => ({
                  ...it,
                  understood: false,
                  trackId: base.trackId,
                  sourceSessionId: base.id,
                })),
              );
            },
            onPhaseChange: (phase) => {
              phaseRef.current = phase;
              const prev = sessionRef.current;
              if (prev) sessionRef.current = { ...prev, phase };
              setSession((p) => (p ? { ...p, phase } : p));
              return Promise.resolve();
            },
            onPlanSave: (plan) => {
              planRef.current = plan;
              const prev = sessionRef.current;
              if (prev) sessionRef.current = { ...prev, plan };
              setSession((p) => (p ? { ...p, plan } : p));
              return Promise.resolve();
            },
            search: plan.serviceSearch && searchCfg
              ? async (query) => {
                  const hits = await webSearchHits(searchCfg, query);
                  for (const h of hits) {
                    sourcesRef.current.push({ title: h.title, url: h.url, snippet: h.snippet });
                  }
                  return formatHits(hits, query);
                }
              : undefined,
            searchMaterials:
              materials.length > 0
                ? async (query) => formatMaterialHits(searchMaterialChunks(materials, query))
                : undefined,
          },
          {
            onText: (delta) => {
              streamBuf.current += delta;
              scheduleFlush();
            },
            onQuestion: (q) => quizzes.push(q),
            onDiagram: (d) => diagrams.push(d),
            // 原生搜索引文 → 走与 web_search 工具相同的来源落库链路
            onSearchHits: (hits) => {
              for (const h of hits) {
                sourcesRef.current.push({ title: h.title, url: h.url, snippet: h.snippet });
              }
            },
          },
          controller.signal,
          {
            systemPrompt: buildTeachingPrompt({
              trackTitle: track?.title ?? "综合学习",
              trackGoal: track?.goal ?? base.goal,
              kind: track?.kind ?? "general",
              materialExcerpt: buildMaterialExcerpt(materials),
            }),
            kind: track?.kind ?? "general",
            initialPlan: base.plan ?? null,
            nativeSearch: plan.nativeSearch,
          },
        );

        // 检验题、图与来源挂在最后一条正文回复上
        const merged: Msg[] = appended.map((m) => ({ ...m }) as Msg);
        for (let i = merged.length - 1; i >= 0; i--) {
          if (merged[i].role === "assistant" && merged[i].content) {
            if (quizzes.length > 0) merged[i].quizzes = quizzes;
            if (diagrams.length > 0) merged[i].diagrams = diagrams;
            if (sourcesRef.current.length > 0) {
              // 去重后挂来源（D6）
              const seen = new Set<string>();
              merged[i].sources = sourcesRef.current.filter((s) => {
                const key = s.url ?? s.title;
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
              });
            }
            break;
          }
        }
        // 以最新快照合并（回合中记录的作答不被旧 base 覆盖——第二轮走查 #1）
        const latest = sessionRef.current ?? base;
        const updated: SessionRecord = {
          ...latest,
          messages: [...(latest.messages as Msg[]), ...merged],
          phase: phaseRef.current ?? base.phase,
          plan: planRef.current ?? base.plan,
        };
        sessionRef.current = updated;
        setSession(updated);
        await saveSession(updated);
        retryBaseRef.current = null;
        // 用量统计（字符量估算，非计费口径）
        const inputChars = history.reduce((n, m) => n + (m.content?.length ?? 0), 0);
        const outputChars = merged.reduce((n, m) => n + (m.content?.length ?? 0), 0);
        void getSetting<{ turns: number; inputChars: number; outputChars: number } | null>("usage", null).then(
          (u) =>
            setSetting("usage", {
              turns: (u?.turns ?? 0) + 1,
              inputChars: (u?.inputChars ?? 0) + inputChars,
              outputChars: (u?.outputChars ?? 0) + outputChars,
              updatedAt: Date.now(),
            }),
        );
      } catch (e) {
        if (controller.signal.aborted) {
          // 中止：保留已流出的文字与已出的题（第二轮走查 #6：无文字也有题时不能丢）
          const partial = streamBuf.current.trim();
          const tail: Msg[] =
            partial || quizzes.length > 0 || diagrams.length > 0
              ? [
                  {
                    role: "assistant",
                    content: partial,
                    quizzes: quizzes.length > 0 ? quizzes : undefined,
                    diagrams: diagrams.length > 0 ? diagrams : undefined,
                  },
                ]
              : [];
          const latest = sessionRef.current ?? base;
          const updated: SessionRecord = {
            ...latest,
            messages: [...(latest.messages as Msg[]), ...tail],
            phase: phaseRef.current ?? base.phase,
            plan: planRef.current ?? base.plan,
          };
          sessionRef.current = updated;
          setSession(updated);
          await saveSession(updated);
        } else {
          const msg = e instanceof AiError ? e.message : `请求失败：${(e as Error).message}`;
          // 断流续写（S22）：已生成的内容保存下来，重试即从断点继续
          const partial = e instanceof AiError && e.partialContent ? e.partialContent.trim() : "";
          const latest = sessionRef.current ?? base;
          if (partial) {
            const withPartial: SessionRecord = {
              ...latest,
              messages: [...(latest.messages as Msg[]), { role: "assistant", content: partial }],
            };
            sessionRef.current = withPartial;
            setSession(withPartial);
            await saveSession(withPartial);
            retryBaseRef.current = withPartial;
            setError(`${msg}。已保存已生成的内容，点「重试」从断点继续。`);
          } else {
            retryBaseRef.current = base;
            setError(msg);
            await saveSession(latest);
          }
        }
        // 中止时清空排队（第三轮走查 #1：不留到下回合误发）
        if (controller.signal.aborted && answerQueueRef.current.length > 0) {
          answerQueueRef.current = [];
          setHint("已停止，排队未发的内容已取消。");
        }
      } finally {
        streamBuf.current = "";
        setStreamingText("");
        if (streamTimer.current !== null) {
          window.clearTimeout(streamTimer.current);
          streamTimer.current = null;
        }
        abortRef.current = null;
        busyRef.current = false;
        setBusy(false);
        // 排队内容自动发出（中止不续发——第二轮走查 #3）
        const queued = controller.signal.aborted ? undefined : answerQueueRef.current.shift();
        if (queued) {
          window.setTimeout(() => void sendRef.current(queued.text, queued.phase), 0);
        }
      }
    },
    [materials, provider, scheduleFlush, searchCfg, searchSettings, track],
  );

  /** 发送用户输入（立即清空输入框） */
  const captureAndSend = useCallback(
    async (text: string, phaseUpdate?: Phase) => {
      const current = sessionRef.current;
      if (!current) return;
      if (!provider) {
        setHint("未配置模型服务：请到「设置」配置后再开始教学。");
        return;
      }
      const content = text.trim();
      if (!content) return;
      if (busyRef.current) {
        // 忙时的自由输入：排队而非丢弃（测验作答同样走这里）
        answerQueueRef.current.push({ text: content, phase: phaseUpdate });
        if (inputRef.current) inputRef.current.value = "";
        setHint(`正在回复中，已排队（${answerQueueRef.current.length} 条），回完自动发送。`);
        return;
      }
      setHint(null);
      if (inputRef.current) inputRef.current.value = ""; // 回车即清空
      const images = pendingImages.length > 0 ? pendingImages : undefined;
      setPendingImages([]);
      const userMsg: Msg = { role: "user", content, images };
      const base: SessionRecord = {
        ...current,
        messages: [...(current.messages as Msg[]), userMsg],
        ...(phaseUpdate ? { phase: phaseUpdate } : {}),
      };
      sessionRef.current = base;
      setSession(base);
      await runTurnFrom(base);
    },
    [pendingImages, provider, runTurnFrom],
  );
  sendRef.current = captureAndSend;

  /** 记录作答到消息里（持久化：刷新不丢、不重复回流） */
  const recordQuizAnswer = useCallback(
    (quiz: MsgQuiz, given: string, correct: boolean, skipped: boolean, confidence?: number) => {
      const prev = sessionRef.current;
      if (!prev) return;
      const messages = (prev.messages as Msg[]).map((m) => ({
        ...m,
        quizzes: m.quizzes?.map((q) =>
          q === quiz
            ? { ...q, given, correct, skipped, confidence, answeredAt: Date.now() }
            : q,
        ),
      }));
      const updated: SessionRecord = { ...prev, messages };
      sessionRef.current = updated;
      setSession(updated);
      void saveSession(updated);
    },
    [],
  );

  /** 记录"我当时的想法"（错因诊断，S1） */
  const recordThoughts = useCallback((quiz: MsgQuiz, text: string) => {
    const prev = sessionRef.current;
    if (!prev) return;
    const messages = (prev.messages as Msg[]).map((m) => ({
      ...m,
      quizzes: m.quizzes?.map((q) => (q === quiz ? { ...q, thoughts: text } : q)),
    }));
    const updated: SessionRecord = { ...prev, messages };
    sessionRef.current = updated;
    setSession(updated);
    void saveSession(updated);
  }, []);

  /** 修改历史发言：确认后截断到该条之前，替换内容让 AI 重新回答 */
  const saveEdit = useCallback(
    async (index: number, text: string) => {
      const current = sessionRef.current;
      if (!current || busyRef.current) {
        setHint("正在回复中，等这条讲完再改。");
        return;
      }
      const content = text.trim();
      if (!content) return;
      const tail = (current.messages as Msg[]).length - index - 1;
      if (tail > 0 && !window.confirm(`修改这条发言将删除其后的 ${tail} 条消息，继续？`)) return;
      setEditingIndex(null);
      const history: Msg[] = [...(current.messages as Msg[]).slice(0, index), { role: "user", content }];
      const base: SessionRecord = { ...current, messages: history };
      sessionRef.current = base;
      setSession(base);
      await runTurnFrom(base);
    },
    [runTurnFrom],
  );

  /** 重新生成：丢掉这条 AI 回复及其后的内容，重新回答 */
  const regenerateFrom = useCallback(
    (index: number) => {
      const current = sessionRef.current;
      if (!current || busyRef.current) {
        setHint("正在回复中，等这条讲完再操作。");
        return;
      }
      const all = current.messages as Msg[];
      const tail = all.length - index - 1;
      if (tail > 0 && !window.confirm(`重新生成将删除这条回复及其后的 ${tail} 条消息，继续？`)) return;
      const base: SessionRecord = { ...current, messages: all.slice(0, index) };
      sessionRef.current = base;
      setSession(base);
      void runTurnFrom(base);
    },
    [runTurnFrom],
  );

  /** 删除这条发言及其后的对话（这段对话的“记忆”随之移除） */
  const deleteFrom = useCallback(
    (index: number) => {
      const current = sessionRef.current;
      if (!current || busyRef.current) {
        setHint("正在回复中，等这条讲完再删。");
        return;
      }
      if (!window.confirm("删除这条发言及其后的所有对话？（词本和图谱里已沉淀的知识点不受影响）")) return;
      const history: Msg[] = (current.messages as Msg[]).slice(0, index);
      const updated: SessionRecord = { ...current, messages: history };
      sessionRef.current = updated;
      setSession(updated);
      void saveSession(updated);
    },
    [],
  );

  /** 选中文字追问（备注卡片）：问答挂到源消息的备注里，不占主对话流 */
  const askQuestion = useCallback(
    async (sourceIndex: number, anchor: string, question: string) => {
      const current = sessionRef.current;
      if (!current || busyRef.current) {
        setHint("正在回复中，等这条讲完再追问。");
        return;
      }
      const userMsg: Msg = { role: "user", content: `[追问] 关于「${anchor}」：${question}` };
      const base: SessionRecord = { ...current, messages: [...(current.messages as Msg[]), userMsg] };
      sessionRef.current = base;
      setSession(base);
      await runTurnFrom(base);
      // 回合完成：把「追问 + 回复」挪进源消息的备注
      const after = sessionRef.current;
      if (!after) return;
      const msgs = after.messages as Msg[];
      const reply = msgs[msgs.length - 1];
      if (reply?.role !== "assistant") return; // 出错时保留在主流程里可见
      const cleaned = msgs.slice(0, msgs.length - 2);
      const entry: StoredQna = {
        question,
        answer: reply.content,
        diagrams: reply.diagrams,
        anchor,
        createdAt: Date.now(),
      };
      const withQna = cleaned.map((m, i) =>
        i === sourceIndex ? { ...m, qna: [...(m.qna ?? []), entry] } : m,
      );
      const updated: SessionRecord = { ...after, messages: withQna };
      sessionRef.current = updated;
      setSession(updated);
      await saveSession(updated);
    },
    [runTurnFrom],
  );

  /** 复述：AI 画「你讲的模型 vs 改对的模型」对比图 */
  const retell = useCallback(
    (d: StoredDiagram) => {
      const text = window.prompt(`复述「${d.title}」：用自己的话讲讲这个模型（讲错的地方 AI 会画图帮你改）`, "");
      if (text && text.trim()) {
        void captureAndSend(`[复述] 关于「${d.title}」，我的理解是：${text.trim()}`);
      }
    },
    [captureAndSend],
  );

  /** 收进思维模型 */
  const saveModel = useCallback((d: StoredDiagram) => {
    void addModel({ title: d.title, alt: d.alt, svg: d.svg }).then(() =>
      setHint("已收进「思维模型」（左侧入口可查看）。"),
    );
  }, []);

  // 稳定回调（审查 #4）：消息行不因内联闭包被击穿 memo，流式渲染只重绘变化的行
  const handleEdit = useCallback((i: number) => {
    setEditingIndex(i);
    setHint(null);
  }, []);
  const handleCancelEdit = useCallback(() => setEditingIndex(null), []);
  const handleSaveEdit = useCallback(
    (i: number, text: string) => {
      void saveEdit(i, text);
    },
    [saveEdit],
  );
  const handleDelete = useCallback(
    (i: number) => {
      deleteFrom(i);
    },
    [deleteFrom],
  );
  const handleRegenerate = useCallback(
    (i: number) => {
      regenerateFrom(i);
    },
    [regenerateFrom],
  );
  const handleAsk = useCallback(
    (i: number, anchor: string, question: string) => {
      void askQuestion(i, anchor, question);
    },
    [askQuestion],
  );

  /** 周报（B9）：把本地学习数据喂给 AI 生成复盘 */
  const sendWeeklyReport = useCallback(async () => {
    const words = await listWords(track?.id);
    const errors = words.filter((w) => w.errorCount > 0).length;
    const due = words.filter((w) => w.status !== "mastered" && (!w.fsrs || w.fsrs.due <= Date.now())).length;
    const notes = (await listNotes(track?.id)).length;
    const sessions = (await listSessions(track?.id)).length;
    const stats = `词 ${words.length} 个（错词 ${errors}、待复习 ${due}）、学习记录 ${sessions} 条、笔记 ${notes} 条`;
    void captureAndSend(`[周报] 我的学习数据：${stats}。请生成一份简短周报：本周学了什么、哪些是薄弱点、下周建议。`);
  }, [captureAndSend, track?.id]);

  // 长会话大纲（G5/S13）：计划节点 → 首次出题所在消息，点击直达
  const outline = useMemo(() => {
    if (!session?.plan) return [];
    const msgs = session.messages as Msg[];
    return session.plan.nodes.flatMap((node) => {
      const index = msgs.findIndex((m) => (m.quizzes ?? []).some((q) => q.nodeId === node.id));
      return index >= 0 ? [{ id: node.id, title: node.title, index }] : [];
    });
  }, [session]);

  /** 书签直达：计划节点 → 该节点首次出题所在的消息 */
  const jumpToNode = useCallback(
    (nodeId: string) => {
      const hit = outline.find((o) => o.id === nodeId);
      if (hit) document.getElementById(`msg-${hit.index}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    [outline],
  );

  /** 资料引用跳转（D2）：记下锚点，去资料页定位原文 */
  const openCitation = useCallback(
    (title: string, chunk: number) => {
      if (!track?.id) return;
      // 「第 N 段」是 1 起显示序号，阅读器下标 0 起
      sessionStorage.setItem("studyup-cite", JSON.stringify({ title, chunk: Math.max(0, chunk - 1) }));
      navigate(`/track/${track.id}/materials`);
    },
    [navigate, track?.id],
  );

  // Esc 中止生成（G3 快捷键）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && busyRef.current) abortRef.current?.abort();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // 资料阅读器「问老师」接力：把引用的原文预填进输入框（S 里带，发不发由用户定）
  useEffect(() => {
    const quote = sessionStorage.getItem("studyup-ask-quote");
    if (quote && inputRef.current) {
      sessionStorage.removeItem("studyup-ask-quote");
      inputRef.current.value = `请讲解这段：「${quote}」\n`;
      inputRef.current.focus();
    }
  }, []);

  /** 检验题作答回流给 AI，教学继续（答完题必有下文） */
  const onQuizAnswered = useCallback(
    (quiz: MsgQuiz, given: string, correct: boolean, skipped: boolean, confidence?: number) => {
      recordQuizAnswer(quiz, given, correct, skipped, confidence);
      const verdict = skipped
        ? "（我跳过了这题）"
        : correct
          ? "（自动判分：正确）"
          : `（自动判分：错误，正确答案是 ${quiz.answer}；若我的写法是同义表达，请按语义判断后再继续）`;
      const conf = confidence != null ? `（作答信心：${confidence}）` : "";
      void captureAndSend(`[作答] ${quiz.prompt}\n我的答案：${given || "（空）"}${verdict}${conf}\n请继续。`);
    },
    [captureAndSend, recordQuizAnswer],
  );

  /** 答错后说说当时的想法（S1 误解诊断） */
  const onThoughts = useCallback(
    (quiz: MsgQuiz, text: string) => {
      recordThoughts(quiz, text);
      void captureAndSend(
        `[错因] 我当时的想法是：${text}\n请先诊断我卡在哪一步（概念混淆/步骤遗漏/计算失误/记忆模糊），再帮我修复。`,
      );
    },
    [captureAndSend, recordThoughts],
  );

  const sendPhase = useCallback(
    (phase: Phase) => {
      void captureAndSend(phaseDirective(phase), phase);
    },
    [captureAndSend],
  );

  // 全新会话自动开始（O1/R2）：练习→直接出题；教学→自动进入测量，无需再点按钮
  const autoStarted = useRef(false);
  useEffect(() => {
    if (
      session &&
      contextReady &&
      session.messages.length === 0 &&
      session.phase !== "done" &&
      !autoStarted.current
    ) {
      autoStarted.current = true;
      void captureAndSend(phaseDirective(session.phase), session.phase);
    }
  }, [session, contextReady, captureAndSend]);

  if (missing) {
    return (
      <div className="mx-auto max-w-md py-12 text-center">
        <p className="kicker">学　习　手　帐</p>
        <p className="mt-3 text-sm text-graphite">手帐里还没有这一页。</p>
        <button
          onClick={() => navigate("/")}
          className="mt-4 rounded-full border border-hair bg-surface px-4 py-1.5 text-xs text-graphite transition-colors hover:border-pine hover:text-pine"
        >
          返回首页
        </button>
      </div>
    );
  }
  if (!session) return <div className="py-10 text-center text-sm text-faint">正在翻开手帐…</div>;

  // 下一阶段（只能向前推进）
  const order: Phase[] = ["measure", "plan", "teach", "practice", "done"];
  const phaseIndex = order.indexOf(session.phase);
  const nextPhaseKey: Phase | null = phaseIndex >= 0 && phaseIndex < order.length - 1 ? order[phaseIndex + 1] : null;

  return (
    <div className="flex h-[calc(100vh-3rem)] flex-col">
      {/* 页首：手帐题头 + 阶段推进 */}
      <header className="pb-3">
        <p className="kicker">
          学　习　手　帐{track?.title ? ` · ${track.title}` : ""}
        </p>
        <h1 className="mt-1.5 font-serif text-xl font-semibold text-ink">{session.title || session.goal}</h1>
        <div className="rule-line mt-3" />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <PhaseStepper phase={session.phase} />
          <Tag tone="blue">{PHASES.find((p) => p.key === session.phase)?.label ?? session.phase}</Tag>
          <span className="text-xs text-faint">按顺序推进</span>
          {/* 长会话大纲（G5/S13）：直达计划节点所在的消息 */}
          {outline.length > 0 ? (
            <select
              aria-label="消息大纲"
              defaultValue=""
              onChange={(e) => {
                const idx = Number(e.target.value);
                if (!Number.isNaN(idx)) {
                  document.getElementById(`msg-${idx}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
                }
                e.target.value = "";
              }}
              className="rounded-full border border-hair bg-surface px-3 py-1.5 text-xs text-graphite transition-colors hover:border-pine hover:text-pine"
            >
              <option value="">大纲</option>
              {outline.map((o) => (
                <option key={o.id} value={o.index}>
                  {o.title}
                </option>
              ))}
            </select>
          ) : null}
          {/* 学习计划：显式按钮（藏进步进器没人发现得了） */}
          {session.plan ? (
            <button
              onClick={() => setShowPlan((v) => !v)}
              className="flex items-center gap-1.5 rounded-full border border-hair bg-surface px-3 py-1.5 text-xs font-medium text-graphite transition-colors hover:border-pine hover:text-pine"
            >
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                <rect x="1" y="1" width="4" height="3" rx="1" stroke="currentColor" strokeWidth="1.2" />
                <rect x="7" y="8" width="4" height="3" rx="1" stroke="currentColor" strokeWidth="1.2" />
                <path d="M3 4v3.5h4" stroke="currentColor" strokeWidth="1.2" />
              </svg>
              {showPlan ? "收起学习计划" : "查看学习计划"}
            </button>
          ) : null}
          {nextPhaseKey ? (
            <button
              disabled={busy}
              onClick={() => sendPhase(nextPhaseKey)}
              title="让 AI 进入下一阶段（只能向前）"
              className="rounded-full border border-hair bg-surface px-3 py-1.5 text-xs text-graphite hover:border-pine hover:text-pine disabled:opacity-50"
            >
              推进到{PHASES.find((p) => p.key === nextPhaseKey)?.label}
            </button>
          ) : null}
          {/* 兜底（O3）：规划阶段 AI 迟迟不存计划时给用户出口 */}
          {session.phase === "plan" && !session.plan ? (
            <button
              disabled={busy}
              onClick={() => void captureAndSend("请现在调用 save_plan，把学习计划保存下来。")}
              title="AI 未按预期生成计划时使用"
              className="rounded-full border border-clay/30 bg-clay-soft px-3 py-1.5 text-xs text-clay transition-colors hover:border-clay/50 disabled:opacity-50"
            >
              AI 还没生成计划，点此提醒
            </button>
          ) : null}
        </div>
      </header>

      {/* 消息区 + 学习计划栏：书页正文在左，书签目录在右（窄屏=顶部抽屉，宽屏=右侧栏） */}
      <div className="flex min-h-0 flex-1 flex-col-reverse gap-6 lg:flex-row">
        {/* 消息区：书页正文，AI 讲解直接铺陈，用户发言=右侧纸条 */}
        <div
          ref={scrollRef}
          onScroll={() => {
            const el = scrollRef.current;
            if (el) stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
          }}
          className="min-h-0 min-w-0 flex-1 overflow-y-auto rounded-xl border border-hair bg-surface px-6 py-5"
        >
          <div className="space-y-5">
          {/* 长会话折叠（R7）：只渲染最近 60 条，更早的按需展开 */}
          {!showAll && messages.length > 60 ? (
            <button
              onClick={() => setShowAll(true)}
              className="mx-auto block rounded-full border border-hair bg-surface px-4 py-1.5 text-xs text-graphite transition-colors hover:border-pine hover:text-pine"
            >
              展开更早的消息
            </button>
          ) : null}

          {messages.length === 0 ? (
            <p className="text-sm text-faint">纸笔就位，马上开讲…</p>
          ) : (
            (() => {
              // 折叠窗口起点（消息不足 60 条时为 0，避免负索引错位）
              const start = showAll ? 0 : Math.max(0, messages.length - 60);
              return messages.slice(start).map((m, visibleIndex) => {
                const i = start + visibleIndex;
                return (
                  <div key={i} id={`msg-${i}`}>
                    <MessageItem
                      msg={m}
                      index={i}
                      editing={editingIndex === i}
                      onEdit={handleEdit}
                      onSaveEdit={handleSaveEdit}
                      onCancelEdit={handleCancelEdit}
                      onDelete={handleDelete}
                      onRegenerate={handleRegenerate}
                      onQuizAnswered={onQuizAnswered}
                      onThoughts={onThoughts}
                      onAsk={handleAsk}
                      onCitation={openCitation}
                      onRetell={retell}
                      onSaveModel={saveModel}
                    />
                  </div>
                );
              });
            })()
          )}

          {streamingText ? (
            <div className="flex flex-col items-start">
              <div className={`w-full select-text ${BOOK_PROSE}`}>
                <MarkdownLite text={streamingText} />
                <span className="stream-cursor ml-0.5 inline-block h-4 w-1.5 bg-pine align-middle" />
              </div>
            </div>
          ) : null}
          <div ref={endRef} />
          </div>
        </div>

        {/* 学习计划：书签目录（宽屏右栏；窄屏=顶部抽屉），点条目跳到对应讲解 */}
        {showPlan && session.plan ? (
          <aside className="max-h-[45vh] w-full shrink-0 overflow-y-auto border-b border-hair pb-4 lg:max-h-none lg:w-64 lg:border-b-0 lg:border-l lg:pb-0 lg:pl-5">
            <PlanPanel
              plan={session.plan}
              taggedNodeIds={collectTaggedNodeIds(messages)}
              onClose={() => setShowPlan(false)}
              onJump={jumpToNode}
            />
          </aside>
        ) : null}
      </div>

      {/* 提示 / 错误 */}
      {error || hint ? (
        <div
          className={`mb-2 flex items-center justify-between rounded-lg border px-3 py-2 text-sm ${
            error ? "border-clay/30 bg-clay-soft text-clay" : "border-hair bg-surface text-graphite"
          }`}
        >
          <span>{error ?? hint}</span>
          <span className="ml-3 flex shrink-0 items-center gap-3">
            {error && retryBaseRef.current ? (
              <button
                className="text-xs font-medium hover:underline"
                onClick={() => {
                  const base = retryBaseRef.current;
                  setError(null);
                  if (base) void runTurnFrom(base);
                }}
              >
                重试
              </button>
            ) : null}
            <button
              onClick={() => {
                setError(null);
                setHint(null);
              }}
              className="text-xs hover:underline"
            >
              关闭
            </button>
          </span>
        </div>
      ) : null}

      {/* 等待提示：AI 回复中（回答框上方，轻松一点） */}
      {busy ? <WaitingBar /> : null}

      {/* 快捷指令：收纳成分组菜单（方案一），主界面保持安静 */}
      {!busy ? (
        <div className="mb-2">
          <QuickActionsMenu
            onSend={(message) => void captureAndSend(message)}
            onWeekly={() => void sendWeeklyReport()}
          />
        </div>
      ) : null}

      {/* 输入区：非受控 textarea，输入零渲染 */}
      <div className="rounded-xl border border-hair bg-surface p-2.5">
        {/* 数学符号垫 + 语音/图片输入 */}
        <div className="mb-2 flex items-start justify-between gap-2 px-1">
          <SymbolPad getTarget={() => inputRef.current} />
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              title="发图片提问（题目截图/图表）"
              onClick={() => imgInputRef.current?.click()}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-hair bg-surface text-graphite transition-colors hover:border-pine hover:text-pine"
            >
              <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
                <rect x="1.5" y="2.5" width="12" height="10" rx="2" stroke="currentColor" strokeWidth="1.4" />
                <circle cx="5.2" cy="6" r="1.1" fill="currentColor" />
                <path d="M2.5 11l3.2-3 2.3 2 2.4-2.7 2.1 2.3" stroke="currentColor" strokeWidth="1.4" fill="none" />
              </svg>
            </button>
            <SpeechInput
              getTarget={() => inputRef.current}
              onText={(text) => insertAtCaret(inputRef.current, text)}
            />
          </div>
          <input
            ref={imgInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              if (pendingImages.length >= 2) {
                setHint("一条消息最多带 2 张图。");
                return;
              }
              const reader = new FileReader();
              reader.onload = () => {
                if (typeof reader.result === "string") {
                  setPendingImages((prev) => [...prev, reader.result as string]);
                }
              };
              reader.readAsDataURL(file);
            }}
          />
        </div>
        {/* 待发送图片预览 */}
        {pendingImages.length > 0 ? (
          <div className="mb-2 flex gap-2 px-1">
            {pendingImages.map((src, i) => (
              <span key={i} className="relative inline-block">
                <img src={src} alt={`待发送图片 ${i + 1}`} className="h-14 w-14 rounded-lg border border-hair object-cover" />
                <button
                  onClick={() => setPendingImages((prev) => prev.filter((_, j) => j !== i))}
                  className="absolute -right-1.5 -top-1.5 flex h-4.5 w-4.5 items-center justify-center rounded-full bg-clay text-[10px] text-white"
                  title="移除"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        ) : null}
        <div className="flex items-end gap-3">
          <div className="field-line flex-1">
            <textarea
              ref={inputRef}
              rows={2}
              placeholder="输入你的回答…（Enter 发送，Shift+Enter 换行）"
              className="max-h-40 w-full resize-none bg-transparent px-2 py-1.5 text-[15px] leading-relaxed text-ink outline-none placeholder:text-faint select-text"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void captureAndSend(inputRef.current?.value ?? "");
                }
              }}
            />
          </div>
          {busy ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="rounded-full border border-clay/30 bg-clay-soft px-4 py-1.5 text-sm font-medium text-clay transition-colors hover:border-clay/50"
            >
              停止
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void captureAndSend(inputRef.current?.value ?? "")}
              className="rounded-full bg-pine px-5 py-1.5 text-sm font-medium text-white transition-colors hover:bg-pine-deep"
            >
              发送
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
