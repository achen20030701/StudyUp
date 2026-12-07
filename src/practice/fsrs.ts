// 练习算法：ts-fsrs v5 的间隔重复封装。
// 全部为纯函数：不修改入参，不依赖可变全局状态（调度器实例无状态复用）。
import {
  Rating,
  State,
  createEmptyCard,
  fsrs,
  generatorParameters,
  type Card,
  type Grade as TsGrade,
} from "ts-fsrs";

// 与 src/store/db.ts 的 FsrsState 对齐（store 由其他模块实现，此处独立定义同形状类型）
export interface FsrsState {
  due: number; // 下次复习时间戳 ms
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  lastReview: number | null;
  state: "new" | "learning" | "review" | "relearning";
}

export type Grade = "again" | "hard" | "good" | "easy";

// 关闭 fuzz，保证调度结果确定、可测试
const scheduler = fsrs(generatorParameters({ enable_fuzz: false }));

// Grade ↔ ts-fsrs Rating（Again=1 / Hard=2 / Good=3 / Easy=4）
const GRADE_TO_RATING: Record<Grade, TsGrade> = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
};

// ts-fsrs State 枚举 → 持久化用的小写字符串
const STATE_TO_STRING: Record<State, FsrsState["state"]> = {
  [State.New]: "new",
  [State.Learning]: "learning",
  [State.Review]: "review",
  [State.Relearning]: "relearning",
};

// 小写字符串 → ts-fsrs State 枚举
const STRING_TO_STATE: Record<FsrsState["state"], State> = {
  new: State.New,
  learning: State.Learning,
  review: State.Review,
  relearning: State.Relearning,
};

// 内部互转：FsrsState → ts-fsrs Card
function toTsCard(s: FsrsState): Card {
  // FsrsState 不持久化 learning_steps，按状态推断为"最后一步"：
  // 使 learning/relearning 的卡再答对一次即可毕业到 review，避免永远停在学习步骤
  let learningSteps = 0;
  if (s.state === "learning") {
    learningSteps = Math.max(0, scheduler.parameters.learning_steps.length - 1);
  } else if (s.state === "relearning") {
    learningSteps = Math.max(0, scheduler.parameters.relearning_steps.length - 1);
  }
  return {
    due: new Date(s.due),
    stability: s.stability,
    difficulty: s.difficulty,
    elapsed_days: 0,
    scheduled_days: 0,
    learning_steps: learningSteps,
    reps: s.reps,
    lapses: s.lapses,
    state: STRING_TO_STATE[s.state],
    last_review: s.lastReview == null ? undefined : new Date(s.lastReview),
  };
}

// 内部互转：ts-fsrs Card → FsrsState（Date ↔ ms 时间戳）
function fromTsCard(c: Card): FsrsState {
  return {
    due: c.due.getTime(),
    stability: c.stability,
    difficulty: c.difficulty,
    reps: c.reps,
    lapses: c.lapses,
    lastReview: c.last_review ? c.last_review.getTime() : null,
    state: STATE_TO_STRING[c.state],
  };
}

// 新卡片初始状态（due = 创建时刻，尚未复习）
export function newCard(now: number = Date.now()): FsrsState {
  return fromTsCard(createEmptyCard(new Date(now)));
}

// 复习一次，返回新状态（纯函数，不改入参）
export function reviewCard(card: FsrsState, grade: Grade, now: number = Date.now()): FsrsState {
  const rating = GRADE_TO_RATING[grade];
  const { card: next } = scheduler.next(toTsCard(card), new Date(now), rating);
  // 口径统一：只要答 again 就记一次遗忘（不限于 review 态）
  const lapses = grade === "again" ? card.lapses + 1 : card.lapses;
  return { ...fromTsCard(next), lapses };
}

// 是否已到期（含边界：due === now 视为到期）
export function isDue(card: FsrsState, now: number = Date.now()): boolean {
  return card.due <= now;
}

// 选词：1) 已到期按 due 升序；2) 不足用新词按传入顺序补足；3) 仍不足提前复习最近将到期的词
export function pickReviewBatch(
  cards: { id: number; state: FsrsState }[],
  limit: number,
  now: number = Date.now(),
): number[] {
  if (limit <= 0) return [];
  const dueNow: { id: number; due: number }[] = [];
  const upcoming: { id: number; due: number }[] = [];
  const news: number[] = [];
  for (const c of cards) {
    if (c.state.state === "new") {
      news.push(c.id);
    } else if (c.state.due <= now) {
      dueNow.push({ id: c.id, due: c.state.due });
    } else {
      upcoming.push({ id: c.id, due: c.state.due });
    }
  }
  dueNow.sort((a, b) => a.due - b.due);
  upcoming.sort((a, b) => a.due - b.due);
  const picked: number[] = [];
  const seen = new Set<number>();
  const ordered = [...dueNow.map((c) => c.id), ...news, ...upcoming.map((c) => c.id)];
  for (const id of ordered) {
    if (!seen.has(id)) {
      seen.add(id);
      picked.push(id);
    }
    if (picked.length >= limit) break;
  }
  return picked;
}
