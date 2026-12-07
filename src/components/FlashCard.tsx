/**
 * 闪卡：整组词逐张自测——正面是单词、音标、挖空例句，点「看答案」揭示释义与完整例句，
 * 再用四键评分（重来/困难/良好/轻松）决定下一次复习节奏。
 * 「学习手帐」（方案 B）书卷化：细线夹持、大字衬线卡面；翻面/评分交互零改动。
 * 纯展示组件：不碰数据层，评分经 onGrade 回调交给页面落库。
 */
import { useCallback, useState } from "react";
import type { Grade } from "../practice/fsrs";

export interface FlashCardItem {
  id: number;
  word: string;
  phonetic?: string;
  meaning: string;
  usage: { en: string; zh?: string }[];
}

export interface FlashCardProps {
  words: FlashCardItem[];
  /** 评分回调：grade 为 fsrs 四档；「重来」由调用方决定如何计错 */
  onGrade: (id: number, grade: Grade) => void;
  /** 结束或中途退出，返回词本列表 */
  onExit: () => void;
}

const GRADE_BUTTONS: { key: Grade; label: string; hint: string }[] = [
  { key: "again", label: "重来", hint: "完全没记住" },
  { key: "hard", label: "困难", hint: "很勉强" },
  { key: "good", label: "良好", hint: "记住了" },
  { key: "easy", label: "轻松", hint: "毫不费力" },
];

/** 评分换算成平均分展示：轻松 4 分到重来 1 分 */
const GRADE_SCORE: Record<Grade, number> = { again: 1, hard: 2, good: 3, easy: 4 };

/** 胶囊按钮：看答案 / 再来一轮（松绿实底） */
const PILL_CLASS =
  "inline-block rounded-full bg-pine px-6 py-2 text-sm text-white transition-colors hover:bg-pine-deep";

/** 胶囊按钮：返回词本（描边书签式） */
const PILL_GHOST_CLASS =
  "inline-block rounded-full border border-hair px-6 py-2 text-sm text-graphite transition-colors hover:border-pine hover:text-pine";

/** 例句中的目标词挖空（忽略大小写），与打字练习的 blankOut 同逻辑 */
function blankOut(sentence: string, word: string): string {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return sentence.replace(new RegExp(escaped, "gi"), "____");
}

export function FlashCard({ words, onGrade, onExit }: FlashCardProps) {
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [scores, setScores] = useState<number[]>([]);

  const card = index < words.length ? words[index] : undefined;
  const finished = card === undefined;

  const grade = useCallback(
    (g: Grade) => {
      if (card === undefined) return;
      onGrade(card.id, g);
      setScores((s) => [...s, GRADE_SCORE[g]]);
      setRevealed(false);
      setIndex((i) => i + 1);
    },
    [card, onGrade],
  );

  const restart = useCallback(() => {
    setIndex(0);
    setRevealed(false);
    setScores([]);
  }, []);

  if (words.length === 0) {
    return (
      <div className="border-y border-hair px-6 py-10 text-center text-sm text-faint">
        这里还没有单词，先添加几个再来闪卡。
        <div className="mt-4">
          <button type="button" onClick={onExit} className={PILL_GHOST_CLASS}>
            返回词本
          </button>
        </div>
      </div>
    );
  }

  // ---------- 结束小结 ----------
  if (finished) {
    const total = scores.length;
    const avg = total > 0 ? scores.reduce((a, b) => a + b, 0) / total : 0;
    return (
      <div className="fade-in mx-auto max-w-md border-y border-hair py-8 text-center">
        <h2 className="font-serif text-2xl font-semibold text-ink">这轮闪卡过完了</h2>
        <p className="mt-3 text-sm text-graphite">
          共 {total} 张 · 平均 {avg.toFixed(1)} 分
        </p>
        <p className="mt-1 text-xs text-faint">评分从轻松 4 分到重来 1 分；复习时间已按记忆曲线安排好。</p>
        <div className="mt-6 flex justify-center gap-3">
          <button type="button" onClick={restart} className={PILL_CLASS}>
            再来一轮
          </button>
          <button type="button" onClick={onExit} className={PILL_GHOST_CLASS}>
            返回词本
          </button>
        </div>
      </div>
    );
  }

  // ---------- 单卡 ----------
  const usage = card.usage.length > 0 ? card.usage[0] : undefined;
  return (
    <div className="fade-in">
      <div className="flex items-baseline justify-between">
        <span className="text-xs tracking-[0.25em] text-faint">
          闪卡 · {index + 1} / {words.length}
        </span>
        <button
          type="button"
          onClick={onExit}
          className="text-xs text-faint transition-colors hover:text-pine"
        >
          退出
        </button>
      </div>
      <div className="mt-2 h-1 overflow-hidden rounded-full bg-hair">
        <div
          className="h-full rounded-full bg-pine transition-[width] duration-200"
          style={{ width: `${((index + (revealed ? 1 : 0)) / words.length) * 100}%` }}
        />
      </div>

      {/* 细线夹持的卡面：发丝线之间是大字衬线词 */}
      <div className="mt-5 border-y border-hair py-9 text-center">
        <div className="font-serif text-4xl font-semibold leading-tight text-ink">{card.word}</div>
        {card.phonetic ? <div className="mt-2 text-sm text-faint">{card.phonetic}</div> : null}
      </div>

      {usage ? (
        <div className="border-b border-hair px-2 py-4 text-center text-[15px] leading-loose text-graphite">
          {revealed ? usage.en : blankOut(usage.en, card.word)}
          {revealed && usage.zh ? <div className="mt-1 text-sm text-faint">{usage.zh}</div> : null}
        </div>
      ) : null}

      {revealed ? (
        <div className="mt-5">
          <div className="font-serif text-2xl font-semibold text-ink">{card.meaning}</div>
          {card.usage.length > 1 ? (
            <div className="mt-2.5 space-y-1">
              {card.usage.slice(1).map((u, i) => (
                <div key={i} className="text-sm text-graphite">
                  {u.en}
                  {u.zh ? <span className="ml-2 text-faint">{u.zh}</span> : null}
                </div>
              ))}
            </div>
          ) : null}
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <span className="text-xs text-faint">记住程度：</span>
            {GRADE_BUTTONS.map((g) => (
              <button
                key={g.key}
                type="button"
                title={g.hint}
                onClick={() => grade(g.key)}
                className="rounded-md border border-hair px-3 py-1.5 text-sm text-graphite transition-colors hover:border-pine hover:text-pine"
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="mt-6">
          <button type="button" onClick={() => setRevealed(true)} className={PILL_CLASS}>
            看答案
          </button>
          <p className="mt-2.5 text-xs text-faint">先自己回想释义和例句，再看答案。</p>
        </div>
      )}
    </div>
  );
}
