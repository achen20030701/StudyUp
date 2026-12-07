/**
 * 练习页：通过打字强制回忆，记住单词及其使用场景（仅英语）。
 * 五种递进模式（跟写/看义拼词/听音拼词/默写/听写句子）+ FSRS 智能复习 + 逐级提示链。
 * 视觉规格：docs/mockups/styleB-practice.html（「学习手帐」方案 B）——
 * 字帖式大字单词区、下划线输入、天头地脚进度、批阅印记评分。
 * 样式只组合 index.css 书卷公共件（.kicker/.rule-line/.rule-dot/.margin-note/.field-line）
 * 与 @theme 令牌，深浅色两用，零写死色。
 * 性能红线：输入框非受控，按键不触发页面级渲染。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { checkAnswer, type DiffChar } from "../practice/check";
import { newCard, pickReviewBatch, reviewCard, type Grade } from "../practice/fsrs";
import { Button } from "../components/ui";
import { SpeakInline } from "../components/ReadAloudButton";
import { ForgettingCurve } from "../components/ForgettingCurve";
import {
  findDueWords,
  findErrorWords,
  listWords,
  updateWord,
  type WordRecord,
} from "../store/db";

type Mode = "copy" | "meaning" | "audio" | "dictation" | "sentence";
type Source = "due" | "error" | "all";

const MODES: { key: Mode; label: string; desc: string }[] = [
  { key: "copy", label: "跟写", desc: "单词、释义、例句全显示，照着打一遍，先熟悉" },
  { key: "meaning", label: "看义拼词", desc: "释义 + 挖空例句，打出单词——语境回忆" },
  { key: "audio", label: "听音拼词", desc: "只听发音，打出单词——听音回忆" },
  { key: "dictation", label: "默写", desc: "只看中文释义，全凭记忆拼写" },
  { key: "sentence", label: "听写句子", desc: "听整句例句，把整句打出来" },
];

const SOURCES: { key: Source; label: string; desc: string }[] = [
  { key: "due", label: "智能复习", desc: "按 FSRS 记忆曲线，今天该复习的词" },
  { key: "error", label: "错词强化", desc: "练习中出错过的词" },
  { key: "all", label: "全部词库", desc: "词本里的所有词" },
];

const BATCH_SIZE = 10;

const GRADE_BUTTONS: { key: Grade; label: string; hint: string }[] = [
  { key: "again", label: "重来", hint: "完全没记住" },
  { key: "hard", label: "困难", hint: "很勉强" },
  { key: "good", label: "良好", hint: "记住了" },
  { key: "easy", label: "轻松", hint: "毫不费力" },
];

/** Web Speech API 发音（浏览器原生，离线可用） */
function speak(text: string): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-US";
  u.rate = 0.95;
  window.speechSynthesis.speak(u);
}

/**
 * 发音能力检测：语音列表在 Chrome 里是异步加载的，
 * 不能同步 getVoices() 就下结论（第二轮走查 #10：避免误报"无语音"）。
 * 只有确认「有语音列表但没有英文语音」才回调 false。
 */
function detectVoiceSupport(callback: (ok: boolean) => void): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    callback(false);
    return;
  }
  const hasEnglish = (): boolean =>
    window.speechSynthesis.getVoices().some((v) => v.lang.toLowerCase().startsWith("en"));
  const check = (): void => {
    if (window.speechSynthesis.getVoices().length === 0) return; // 仍未加载完
    window.speechSynthesis.removeEventListener("voiceschanged", check);
    callback(hasEnglish());
  };
  const existing = window.speechSynthesis.getVoices();
  if (existing.length > 0) {
    callback(existing.some((v) => v.lang.toLowerCase().startsWith("en")));
    return;
  }
  window.speechSynthesis.addEventListener("voiceschanged", check);
}

/** 例句中的目标词挖空（忽略大小写） */
function blankOut(sentence: string, word: string): string {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return sentence.replace(new RegExp(escaped, "gi"), "____");
}

/** 当前题用哪条例句：按题号轮换，让一词多例句都能练到 */
function usageOf(word: WordRecord, index: number): WordRecord["usage"][number] | undefined {
  return word.usage.length === 0 ? undefined : word.usage[index % word.usage.length];
}

/** 提示链四级（作答前逐级放出来，只存在组件 state 里）：首字母词长 → 例句开头 → 中文释义 → 挖空整句 */
function buildHints(word: WordRecord, usage: WordRecord["usage"][number] | undefined): string[] {
  const letterCount = word.word.replace(/[^a-z]/gi, "").length;
  const opening = usage ? usage.en.split(/\s+/).slice(0, 3).join(" ") : "";
  return [
    `${word.word[0]} 开头，${letterCount} 个字母${
      word.mistakeChars ? `（你常错的字母：${word.mistakeChars.split("").join("、")}）` : ""
    }`,
    opening ? `例句开头：${opening}…` : "",
    `中文释义：${word.meaning}`,
    usage ? `完整例句：${blankOut(usage.en, word.word)}` : "",
  ].filter((h) => h.length > 0);
}

/** 拼写对比（上：你的输入 / 下：正确拼写），错字用 clay 标出 */
function DiffView({ diff }: { diff: DiffChar[] }) {
  return (
    <div className="mt-1 font-mono text-lg tracking-wide">
      {diff.map((d, i) => (
        <span
          key={i}
          className={
            d.status === "ok"
              ? "text-pine"
              : d.status === "wrong"
                ? "text-clay underline decoration-wavy"
                : d.status === "missing"
                  ? "bg-clay-soft text-clay"
                  : "text-faint line-through"
          }
        >
          {d.char === " " ? "\u00A0" : d.char}
        </span>
      ))}
    </div>
  );
}

/** 安静药丸按钮（视觉稿 .pill）：ghost 为细线圈，main 为松绿实心 */
const PILL_GHOST =
  "rounded-full border border-hair px-5 py-2 text-sm text-graphite transition-colors hover:border-pine hover:text-pine disabled:cursor-not-allowed disabled:opacity-50";
const PILL_MAIN =
  "rounded-full bg-pine px-6 py-2 text-sm font-medium text-white transition-colors hover:bg-pine-deep";

export default function PracticePage({ trackId }: { trackId?: number } = {}) {
  const [phase, setPhase] = useState<"setup" | "practice" | "done">("setup");
  const [mode, setMode] = useState<Mode>("meaning");
  const [source, setSource] = useState<Source>("due");
  const [batch, setBatch] = useState<WordRecord[]>([]);
  const [index, setIndex] = useState(0);
  // 作答结果（Enter 后写入；输入期间无状态更新）
  const [result, setResult] = useState<{ given: string; correct: boolean; firstTry: boolean; diff: DiffChar[] } | null>(null);
  const [stats, setStats] = useState({ total: 0, firstTry: 0 });
  const [loading, setLoading] = useState(false);
  // 系统没有可用英文语音时置一次，发音按钮旁给出提示
  const [voiceUnavailable, setVoiceUnavailable] = useState(false);
  // 遗忘曲线预览（设置阶段顶部）：全库词按 fsrs.due 排进未来 7 天
  const [curveWords, setCurveWords] = useState<WordRecord[]>([]);
  // 提示链：当前词已用的提示级数（不落库，换词重置）
  const [hintLevel, setHintLevel] = useState(0);
  const swipeX = useRef<number | null>(null); // 单手滑动评分（S20）
  const inputRef = useRef<HTMLInputElement>(null);

  const word = batch[index];

  /** 发音（能力检测在挂载时做一次，避免误报） */
  const runSpeak = useCallback((text: string) => {
    speak(text);
  }, []);

  // 发音能力检测（第二轮走查 #10：语音列表异步加载，等 voiceschanged 再判定）
  useEffect(() => {
    detectVoiceSupport((ok) => {
      if (!ok) setVoiceUnavailable(true);
    });
  }, []);

  // 遗忘曲线预览数据（挂载/切换学习内容时取一次）
  useEffect(() => {
    let alive = true;
    void listWords(trackId).then((all) => {
      if (alive) setCurveWords(all);
    });
    return () => {
      alive = false;
    };
  }, [trackId]);

  // 听音模式发单词音；听写句子模式读整条例句
  useEffect(() => {
    if (phase !== "practice" || !word) return;
    if (mode === "audio") {
      runSpeak(word.word);
    } else if (mode === "sentence") {
      const u = usageOf(word, index);
      if (u) runSpeak(u.en);
    }
  }, [phase, mode, index, word, runSpeak]);

  // 进入下一题时清空输入框、重置提示链并聚焦（输入框非受控，无需 setState）
  useEffect(() => {
    setHintLevel(0);
    if (phase === "practice" && inputRef.current) {
      inputRef.current.value = "";
      inputRef.current.focus();
    }
  }, [phase, index]);

  const start = useCallback(
    async (override?: Source) => {
      const scope = override ?? source;
      setLoading(true);
      try {
        const all = await listWords(trackId);
        const pool =
          scope === "error"
            ? await findErrorWords(trackId)
            : scope === "due"
              ? await findDueWords(Date.now(), trackId)
              : all;
        let ids: number[];
        if (scope === "error") {
          ids = pool.slice(0, BATCH_SIZE).map((w) => w.id!);
        } else if (scope === "due") {
          // 错词优先：errorCount>0 的排到最前；组内保持 findDueWords 的到期顺序（新词排最后补足）
          const ordered = [...pool].sort((a, b) => Number(b.errorCount > 0) - Number(a.errorCount > 0));
          ids = ordered.slice(0, BATCH_SIZE).map((w) => w.id!);
          // 不足一组时优先拿错词补（错词可能还没到期，也在强化范围内）
          if (ids.length < BATCH_SIZE) {
            const seen = new Set(ids);
            for (const w of await findErrorWords(trackId)) {
              if (ids.length >= BATCH_SIZE) break;
              if (w.id !== undefined && !seen.has(w.id)) {
                seen.add(w.id);
                ids.push(w.id);
              }
            }
          }
        } else {
          ids = pickReviewBatch(
            pool.map((w) => ({ id: w.id!, state: w.fsrs ?? newCard() })),
            BATCH_SIZE,
          );
        }
        const picked = ids
          .map((id) => all.find((w) => w.id === id) ?? pool.find((w) => w.id === id))
          .filter((w): w is WordRecord => w != null);
        if (picked.length === 0) {
          setBatch([]);
          setPhase("done");
          setStats({ total: 0, firstTry: 0 });
          return;
        }
        setBatch(picked);
        setIndex(0);
        setResult(null);
        setStats({ total: 0, firstTry: 0 });
        setPhase("practice");
      } finally {
        setLoading(false);
      }
    },
    [source, trackId],
  );

  const submit = useCallback(() => {
    if (!word || result) return;
    const given = inputRef.current?.value ?? "";
    // 听写句子判整句；其余模式判单词拼写
    const expected = mode === "sentence" ? (usageOf(word, index)?.en ?? word.word) : word.word;
    const checked = checkAnswer(given, expected);
    setResult({
      given: checked.input,
      correct: checked.correct,
      firstTry: checked.correct,
      diff: checked.correct
        ? checked.expected.split("").map((c) => ({ char: c, status: "ok" as const }))
        : checked.diff,
    });
  }, [word, result, mode, index]);

  /** 评分并进入下一题 */
  const grade = useCallback(
    async (g: Grade) => {
      if (!word) return;
      const base = word.fsrs ?? newCard();
      const next = reviewCard(base, g, Date.now());
      const patch: Partial<WordRecord> = {
        fsrs: next,
        errorCount: word.errorCount + (result?.correct ? 0 : 1),
        status: next.state === "review" ? "reviewing" : word.status,
      };
      // 错位记忆（B4）：记下拼错的字母，提示链针对性关照
      if (result && !result.correct) {
        const diff = checkAnswer(result.given, word.word).diff;
        const bad = [
          ...new Set(
            diff
              .filter((d) => d.status !== "ok")
              .map((d) => d.char.toLowerCase())
              .filter((c) => /\p{L}/u.test(c)),
          ),
        ].join("");
        const merged = [...new Set(((word.mistakeChars ?? "") + bad).split(""))].join("").slice(0, 8);
        if (merged) patch.mistakeChars = merged;
      }
      await updateWord(word.id!, patch);
      setStats((s) => ({
        total: s.total + 1,
        firstTry: s.firstTry + (result?.firstTry ? 1 : 0),
      }));
      setResult(null);
      if (index + 1 < batch.length) setIndex(index + 1);
      else setPhase("done");
    },
    [word, result, index, batch.length],
  );

  // ---------- 页首：kicker「练　习」+ 书签式模式切换 + 天头细线 ----------
  const header = (
    <header>
      <h1 className="kicker">练　习</h1>
      <nav aria-label="练习模式" className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
        {MODES.map((m) => (
          <button
            key={m.key}
            type="button"
            disabled={phase === "practice"}
            onClick={() => setMode(m.key)}
            className={`border-b-2 pb-1 text-sm transition-colors disabled:cursor-default ${
              mode === m.key
                ? "border-pine font-medium text-pine"
                : "border-transparent text-graphite hover:text-ink"
            }`}
          >
            {m.label}
          </button>
        ))}
      </nav>
      <p className="mt-2 text-xs text-faint">{MODES.find((m) => m.key === mode)?.desc}</p>
      <div className="rule-line mt-5" />
    </header>
  );

  // ---------- 设置阶段 ----------
  if (phase === "setup") {
    return (
      <div>
        {header}
        <div className="mt-8 space-y-8">
          {/* 遗忘曲线预览：未来 7 天到期分布（没有到期词时整块隐藏） */}
          <ForgettingCurve words={curveWords} />

          <section className="margin-note">
            <p className="font-serif text-lg text-ink">
              靠打字强制回忆，记住单词和它的使用场景——不是练打字速度。
            </p>
            <p className="mt-1 text-sm text-graphite">
              每组 {BATCH_SIZE} 个词，写完批阅一次；复习时间按记忆曲线自动排好。
            </p>
          </section>

          <section>
            <h2 className="kicker">选　材</h2>
            <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
              {SOURCES.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setSource(s.key)}
                  className={`border-b-2 pb-1 text-sm transition-colors ${
                    source === s.key
                      ? "border-pine font-medium text-pine"
                      : "border-transparent text-graphite hover:text-ink"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-faint">{SOURCES.find((s) => s.key === source)?.desc}</p>
            <div className="mt-6">
              <Button onClick={() => void start()} disabled={loading}>
                {loading ? "准备中…" : `开始练习（每组 ${BATCH_SIZE} 词）`}
              </Button>
            </div>
          </section>
        </div>
      </div>
    );
  }

  // ---------- 完成阶段：批阅印记（大字结果 + 一行小结） ----------
  if (phase === "done") {
    const acc = stats.total > 0 ? Math.round((stats.firstTry / stats.total) * 100) : 0;
    return (
      <div>
        {header}
        {stats.total > 0 ? (
          <section className="fade-in mx-auto mt-12 max-w-md text-center">
            <p className="kicker">批　阅</p>
            <p className="mt-5 font-serif text-[clamp(3rem,12vw,5rem)] font-semibold leading-none text-pine">
              {acc}%
            </p>
            <p className="mt-5 font-serif text-lg text-ink">
              共 {stats.total} 词 · 一次拼对 {stats.firstTry} 词
            </p>
            <p className="mt-1 text-xs text-faint">
              复习时间已按记忆曲线安排好，到点会出现在「智能复习」里。
            </p>
            <div className="mt-7 flex flex-wrap justify-center gap-2">
              <Button onClick={() => void start()}>再来一组</Button>
              <Button variant="ghost" onClick={() => setPhase("setup")}>
                换模式
              </Button>
            </div>
          </section>
        ) : (
          <section className="fade-in mx-auto mt-12 max-w-md text-center">
            <p className="kicker">空　册</p>
            <p className="mt-5 font-serif text-xl text-ink">这册词本还空着</p>
            <p className="mt-2 text-sm text-graphite">先添几个词，再回来落笔。</p>
            <div className="mt-7 flex flex-wrap justify-center gap-2">
              <Link
                to="/words"
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-pine px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-pine-deep"
              >
                去添加单词
              </Link>
              <Button
                variant="ghost"
                onClick={() => {
                  setSource("all");
                  void start("all");
                }}
              >
                换个范围（全部词库）
              </Button>
            </div>
          </section>
        )}
      </div>
    );
  }

  // ---------- 练习阶段 ----------
  if (!word) return null;
  const usage = usageOf(word, index);
  // 听写句子判整句、答案区展示整句；其余模式的答案是单词本身
  const expectedAnswer = mode === "sentence" && usage ? usage.en : word.word;
  const hints = buildHints(word, usage);
  // 用过提示就建议「困难」，否则按对错给「良好 / 重来」
  const suggested: Grade = hintLevel > 0 ? "hard" : result && result.correct ? "good" : "again";

  return (
    <div
      onTouchStart={(e) => {
        swipeX.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        // 单手模式（S20）：评分行出现后，左滑「会」右滑「重来」
        const start = swipeX.current;
        swipeX.current = null;
        if (start == null || !result) return;
        const dx = (e.changedTouches[0]?.clientX ?? start) - start;
        if (Math.abs(dx) < 60) return;
        void grade(dx < 0 ? "good" : "again");
      }}
    >
      {header}

      {/* 天头：细线 + 「N / M」小字进度（起…毕），松绿短线随进度推进 */}
      <div className="mt-6 flex items-baseline justify-between text-xs text-faint">
        <span className="tracking-[0.2em]">{MODES.find((m) => m.key === mode)?.label}</span>
        <button
          type="button"
          onClick={() => setPhase("setup")}
          className="text-faint transition-colors hover:text-graphite"
        >
          退出练习
        </button>
      </div>
      <div className="relative mt-2 border-t border-hair">
        <div
          className="absolute -top-px left-0 h-[3px] rounded-full bg-pine transition-[width] duration-200"
          style={{ width: `${((index + (result ? 1 : 0)) / batch.length) * 100}%` }}
        />
        <div className="flex justify-between pt-2 text-xs tracking-[0.2em] text-faint">
          <span>起</span>
          <span>
            {index + 1} / {batch.length}
          </span>
          <span>毕</span>
        </div>
      </div>

      {/* 字帖主区：大号衬线提示，细线上下夹持，无卡片盒子 */}
      <section className="mt-10">
        {mode === "copy" ? (
          <>
            <div className="border-y border-hair py-8 text-center">
              <div className="font-serif text-[clamp(2.25rem,8vw,3.5rem)] font-semibold leading-tight tracking-[0.06em] text-ink">
                {word.word}
              </div>
            </div>
            {word.phonetic ? (
              <p className="mt-4 text-center text-sm text-faint">
                {word.phonetic}
                <button
                  type="button"
                  onClick={() => runSpeak(word.word)}
                  className="ml-2 text-pine transition-colors hover:text-pine-deep"
                >
                  ▸ 点击听音
                </button>
              </p>
            ) : null}
            <p className="mt-3 text-center font-serif text-lg text-graphite">{word.meaning}</p>
            <div className="mt-6 space-y-2">
              {word.usage.map((u, i) => (
                <div key={i} className="rule-dot pb-2 text-sm text-graphite">
                  <span className="font-serif italic">{u.en}</span>
                  <SpeakInline text={u.en} />
                  {u.zh ? <span className="ml-2 text-faint">{u.zh}</span> : null}
                </div>
              ))}
            </div>
          </>
        ) : mode === "meaning" ? (
          <>
            <div className="border-y border-hair py-8 text-center">
              <p className="font-serif text-[clamp(1.5rem,5vw,2.25rem)] leading-snug text-ink">
                {word.meaning}
              </p>
            </div>
            {usage ? (
              <p className="mt-6 text-center font-serif text-[15px] italic leading-loose text-graphite">
                {blankOut(usage.en, word.word)}
                {usage.zh ? <span className="mt-1 block text-xs not-italic text-faint">{usage.zh}</span> : null}
              </p>
            ) : null}
          </>
        ) : mode === "audio" ? (
          <div className="border-y border-hair py-10 text-center">
            <button type="button" onClick={() => runSpeak(word.word)} className={PILL_GHOST}>
              播放发音
            </button>
            {voiceUnavailable ? (
              <p className="mt-3 text-xs text-clay">系统没有英文语音：改用「看义拼词」或「默写」继续练习。</p>
            ) : null}
            <p className="mt-3 text-xs text-faint">听发音，拼出单词</p>
          </div>
        ) : mode === "sentence" ? (
          <div className="border-y border-hair py-10 text-center">
            <button
              type="button"
              onClick={() => {
                const u = usageOf(word, index);
                if (u) runSpeak(u.en);
              }}
              className={PILL_GHOST}
            >
              重听例句
            </button>
            {voiceUnavailable ? (
              <p className="mt-3 text-xs text-clay">系统没有英文语音：可以看「完整例句」提示对照着打。</p>
            ) : null}
            <p className="mt-3 text-xs text-faint">听整句，把听到的句子打出来</p>
          </div>
        ) : (
          <div className="border-y border-hair py-10 text-center">
            <p className="font-serif text-[clamp(1.5rem,5vw,2.25rem)] leading-snug text-ink">
              {word.meaning}
            </p>
            <p className="mt-3 text-xs text-faint">不给任何提示，凭记忆拼写</p>
          </div>
        )}
      </section>

      {/* 作答区：非受控输入，按键零渲染 */}
      <div className="mt-8">
        {!result ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <div className="field-line mx-auto max-w-xl">
              <input
                ref={inputRef}
                autoFocus
                placeholder={mode === "sentence" ? "把整句打出来…" : "拼写英文单词…"}
                className={`text-center font-serif text-[clamp(1.25rem,4vw,1.875rem)] text-ink ${
                  mode === "sentence" ? "tracking-[0.08em]" : "tracking-[0.25em]"
                }`}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
              />
            </div>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-3">
              {mode !== "copy" ? (
                <button
                  type="button"
                  disabled={hintLevel >= hints.length}
                  onClick={() => setHintLevel((l) => Math.min(l + 1, hints.length))}
                  className={PILL_GHOST}
                >
                  提示
                </button>
              ) : null}
              <span className="text-xs text-faint">已用提示 {hintLevel} 级</span>
              <button type="submit" className={PILL_MAIN}>
                作答
              </button>
            </div>
            {/* 提示链：一级一级放出来，用过几级只存在当前这题 */}
            {hintLevel > 0 ? (
              <div className="margin-note mx-auto mt-6 max-w-xl">
                {hints.slice(0, hintLevel).map((h, i) => (
                  <div key={i} className="text-sm text-graphite">
                    {h}
                  </div>
                ))}
              </div>
            ) : null}
          </form>
        ) : (
          <div>
            {/* 批阅一行：对 = 松绿短印记「对」；错 = clay「差一点：正确是 xxx」 */}
            <div className="flex flex-wrap items-baseline justify-center gap-x-4 gap-y-2 text-center">
              {result.correct ? (
                <>
                  <span className="inline-flex h-11 w-11 items-center justify-center rounded-full border-2 border-pine font-serif text-xl text-pine">
                    对
                  </span>
                  <span className="font-serif text-[clamp(1.5rem,5vw,2.5rem)] font-semibold tracking-[0.06em] text-ink">
                    {expectedAnswer}
                  </span>
                </>
              ) : (
                <span className="font-serif text-lg text-clay">差一点：正确是 {expectedAnswer}</span>
              )}
            </div>
            {!result.correct ? (
              <div className="mt-6">
                <p className="text-xs text-faint">对比（上：你的输入 / 下：正确拼写）</p>
                <DiffView diff={result.diff} />
                <p className="mt-1 font-mono text-lg text-ink">{expectedAnswer}</p>
              </div>
            ) : null}
            {/* 听写句子：答案区给整句的中文与词义 */}
            {mode === "sentence" ? (
              <div className="mt-5 text-center text-sm">
                {usage?.zh ? <p className="text-faint">{usage.zh}</p> : null}
                <p className="mt-1 text-graphite">{word.meaning}</p>
              </div>
            ) : null}
            {/* 地脚式评分行：记忆评分（可点可滑） */}
            <div className="mt-10 border-t border-dotted border-hair pt-4">
              <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
                <span className="text-xs tracking-[0.2em] text-faint">答对后请按记忆评分</span>
                {GRADE_BUTTONS.map((g) => (
                  <span key={g.key} className="inline-flex items-center gap-1.5">
                    <span aria-hidden="true" className="text-faint">
                      ▸
                    </span>
                    <button
                      type="button"
                      title={g.hint}
                      onClick={() => void grade(g.key)}
                      className={`rounded-full px-3 py-1 text-sm transition-colors ${
                        g.key === suggested ? "bg-pine-soft text-pine" : "text-graphite hover:text-pine"
                      }`}
                    >
                      {g.label}
                    </button>
                  </span>
                ))}
              </div>
              <p className="mt-3 text-center text-xs text-faint">
                按记忆曲线安排下次复习；拼错的词会进错词本。
              </p>
            </div>
          </div>
        )}
      </div>

      {/* 地脚：范围与错次 */}
      <div className="mt-10 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-hair pt-3 text-xs text-faint">
        <span>{SOURCES.find((s) => s.key === source)?.label}</span>
        {word.errorCount > 0 ? <span className="text-clay">历史错 {word.errorCount} 次</span> : null}
        <span>本组共 {batch.length} 词</span>
      </div>
    </div>
  );
}
