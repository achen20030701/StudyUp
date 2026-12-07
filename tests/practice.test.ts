// 练习算法模块的行为测试（fsrs 封装 + 打字判分）
import { describe, expect, it } from "vitest";
import {
  isDue,
  newCard,
  pickReviewBatch,
  reviewCard,
  type FsrsState,
} from "../src/practice/fsrs";
import { checkAnswer, levenshtein, normalizeAnswer } from "../src/practice/check";

const T0 = 1_700_000_000_000; // 固定基准时间，保证测试可复现
const MIN = 60_000;

// 测试用 FsrsState 构造器
function makeState(due: number, state: FsrsState["state"]): FsrsState {
  return { due, stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: null, state };
}

describe("newCard", () => {
  it("初始字段符合约定", () => {
    const card = newCard(T0);
    expect(card.due).toBe(T0);
    expect(card.state).toBe("new");
    expect(card.reps).toBe(0);
    expect(card.lapses).toBe(0);
    expect(card.lastReview).toBeNull();
    expect(card.stability).toBe(0);
    expect(card.difficulty).toBe(0);
  });

  it("不传 now 时以当前时间创建", () => {
    const before = Date.now();
    const card = newCard();
    const after = Date.now();
    expect(card.due).toBeGreaterThanOrEqual(before);
    expect(card.due).toBeLessThanOrEqual(after);
  });
});

describe("reviewCard", () => {
  it("各 grade 后 due 都推后、reps 递增、lastReview 记录复习时间", () => {
    for (const grade of ["again", "hard", "good", "easy"] as const) {
      const next = reviewCard(newCard(T0), grade, T0);
      expect(next.due).toBeGreaterThan(T0);
      expect(next.reps).toBe(1);
      expect(next.lastReview).toBe(T0);
    }
  });

  it("again 记一次遗忘且 due 最近", () => {
    const card = newCard(T0);
    const again = reviewCard(card, "again", T0);
    const hard = reviewCard(card, "hard", T0);
    const good = reviewCard(card, "good", T0);
    const easy = reviewCard(card, "easy", T0);
    expect(again.lapses).toBe(1);
    expect(hard.lapses).toBe(0);
    expect(good.lapses).toBe(0);
    expect(easy.lapses).toBe(0);
    // again 的复查时间比其他 grade 更近
    expect(again.due).toBeLessThan(hard.due);
    expect(again.due).toBeLessThan(good.due);
    expect(again.due).toBeLessThan(easy.due);
  });

  it("连续 again 时 lapses 累加、reps 累加", () => {
    let card = reviewCard(newCard(T0), "again", T0);
    card = reviewCard(card, "again", T0 + MIN);
    card = reviewCard(card, "again", T0 + 2 * MIN);
    expect(card.lapses).toBe(3);
    expect(card.reps).toBe(3);
  });

  it("纯函数：不修改入参", () => {
    const card = newCard(T0);
    const snapshot = structuredClone(card);
    reviewCard(card, "good", T0);
    reviewCard(card, "again", T0);
    expect(card).toEqual(snapshot);
  });

  it("答对两次后从 learning 毕业到 review", () => {
    const first = reviewCard(newCard(T0), "good", T0);
    expect(first.state).toBe("learning");
    const t1 = T0 + 10 * MIN;
    const second = reviewCard(first, "good", t1);
    expect(second.state).toBe("review");
    expect(second.due).toBeGreaterThan(t1);
    expect(second.stability).toBeGreaterThan(0);
    expect(second.difficulty).toBeGreaterThan(0);
  });
});

describe("isDue", () => {
  it("due<=now 视为到期，未来则未到期", () => {
    const card = makeState(T0, "review");
    expect(isDue(card, T0 - 1)).toBe(false);
    expect(isDue(card, T0)).toBe(true);
    expect(isDue(card, T0 + 1)).toBe(true);
    expect(isDue(makeState(T0 + 1, "review"), T0)).toBe(false);
  });
});

describe("pickReviewBatch", () => {
  it("到期优先、按 due 升序，新词补足，未到期最后", () => {
    const cards = [
      { id: 1, state: makeState(T0 + 5000, "review") }, // 未到期
      { id: 2, state: makeState(T0 - 2000, "review") }, // 到期较早
      { id: 3, state: makeState(T0 - 1000, "review") }, // 到期较晚
      { id: 4, state: makeState(T0, "new") }, // 新词
    ];
    expect(pickReviewBatch(cards, 10, T0)).toEqual([2, 3, 4, 1]);
  });

  it("新词按传入顺序补足", () => {
    const cards = [
      { id: 7, state: makeState(T0, "new") },
      { id: 5, state: makeState(T0, "new") },
      { id: 9, state: makeState(T0 - 1, "learning") },
    ];
    expect(pickReviewBatch(cards, 10, T0)).toEqual([9, 7, 5]);
  });

  it("limit 截断到指定长度", () => {
    const cards = [
      { id: 1, state: makeState(T0 + 100, "review") },
      { id: 2, state: makeState(T0 - 2000, "review") },
      { id: 3, state: makeState(T0 - 1000, "review") },
    ];
    expect(pickReviewBatch(cards, 2, T0)).toEqual([2, 3]);
    expect(pickReviewBatch(cards, 1, T0)).toEqual([2]);
    expect(pickReviewBatch(cards, 0, T0)).toEqual([]);
    expect(pickReviewBatch(cards, 99, T0)).toEqual([2, 3, 1]);
  });

  it("空数组返回空结果", () => {
    expect(pickReviewBatch([], 5, T0)).toEqual([]);
    expect(pickReviewBatch([], 0, T0)).toEqual([]);
  });

  it("全部未到期时提前复习最近将到期的词", () => {
    const cards = [
      { id: 1, state: makeState(T0 + 3000, "review") },
      { id: 2, state: makeState(T0 + 1000, "review") },
    ];
    expect(pickReviewBatch(cards, 5, T0)).toEqual([2, 1]);
    expect(pickReviewBatch(cards, 1, T0)).toEqual([2]);
  });

  it("混合场景按 到期→新词→提前复习 排序", () => {
    const cards = [
      { id: 1, state: makeState(T0 + 100, "review") },
      { id: 2, state: makeState(T0, "new") },
      { id: 3, state: makeState(T0 - 100, "learning") },
    ];
    expect(pickReviewBatch(cards, 10, T0)).toEqual([3, 2, 1]);
    expect(pickReviewBatch(cards, 2, T0)).toEqual([3, 2]);
  });
});

describe("normalizeAnswer", () => {
  it("转小写并折叠连续空白、trim", () => {
    expect(normalizeAnswer("  Hello   World  ")).toBe("hello world");
    expect(normalizeAnswer("\u3000Hello\u3000World\u3000")).toBe("hello world");
  });

  it("去掉首尾标点、保留内部标点", () => {
    expect(normalizeAnswer("Hello!")).toBe("hello");
    expect(normalizeAnswer("!!Hello??")).toBe("hello");
    expect(normalizeAnswer("Don't Panic.")).toBe("don't panic");
    expect(normalizeAnswer("《Hello》")).toBe("hello");
    expect(normalizeAnswer("it's a-test")).toBe("it's a-test");
    expect(normalizeAnswer(" . hello . ")).toBe("hello");
  });

  it("全角字母/数字转半角", () => {
    expect(normalizeAnswer("ＡＢＣ１２３")).toBe("abc123");
    expect(normalizeAnswer("Ｈｅｌｌｏ")).toBe("hello");
    expect(normalizeAnswer("第１题")).toBe("第1题"); // 内部全角数字转半角
    expect(normalizeAnswer("１００％")).toBe("100"); // 尾部全角标点按规格剥掉
  });

  it("空串与纯标点归一化为空", () => {
    expect(normalizeAnswer("")).toBe("");
    expect(normalizeAnswer("  ...  ")).toBe("");
  });
});

describe("checkAnswer", () => {
  it("完全正确时 diff 全为 ok", () => {
    const r = checkAnswer("  Hello! ", "hello");
    expect(r.correct).toBe(true);
    expect(r.input).toBe("hello");
    expect(r.expected).toBe("hello");
    expect(r.diff).toHaveLength(5);
    expect(r.diff.every((d) => d.status === "ok")).toBe(true);
  });

  it("错一个字母标出 wrong", () => {
    const r = checkAnswer("hellp", "hello");
    expect(r.correct).toBe(false);
    expect(r.diff).toHaveLength(5);
    expect(r.diff[4]).toEqual({ char: "o", status: "wrong" });
    expect(r.diff.filter((d) => d.status === "wrong")).toHaveLength(1);
  });

  it("漏字母标出 missing", () => {
    const r = checkAnswer("helo", "hello");
    expect(r.correct).toBe(false);
    expect(r.diff).toHaveLength(5);
    const missing = r.diff.filter((d) => d.status === "missing");
    expect(missing).toHaveLength(1);
    expect(missing[0].char).toBe("l");
  });

  it("多字母标出 extra", () => {
    const r = checkAnswer("helloo", "hello");
    expect(r.correct).toBe(false);
    expect(r.diff).toHaveLength(6);
    const extra = r.diff.filter((d) => d.status === "extra");
    expect(extra).toHaveLength(1);
    expect(extra[0].char).toBe("o");
  });

  it("空输入时全部 missing", () => {
    const r = checkAnswer("", "hello");
    expect(r.correct).toBe(false);
    expect(r.input).toBe("");
    expect(r.expected).toBe("hello");
    expect(r.diff).toHaveLength(5);
    expect(r.diff.every((d) => d.status === "missing")).toBe(true);
    expect(r.diff.map((d) => d.char).join("")).toBe("hello");
  });

  it("超过 500 字符时 diff 置空但 correct 正常计算", () => {
    const long = "a".repeat(501);
    const hit = checkAnswer(long, long);
    expect(hit.correct).toBe(true);
    expect(hit.diff).toEqual([]);
    const miss = checkAnswer(long, `${"a".repeat(500)}b`);
    expect(miss.correct).toBe(false);
    expect(miss.diff).toEqual([]);
    // 边界：恰好 500 字符仍生成 diff
    const edge = "a".repeat(500);
    expect(checkAnswer(edge, edge).diff).toHaveLength(500);
  });
});

describe("levenshtein", () => {
  it("基本编辑距离", () => {
    expect(levenshtein("kitten", "sitting")).toBe(3);
    expect(levenshtein("flaw", "lawn")).toBe(2);
    expect(levenshtein("hello", "hallo")).toBe(1);
    expect(levenshtein("abc", "abc")).toBe(0);
    expect(levenshtein("", "abc")).toBe(3);
    expect(levenshtein("abc", "")).toBe(3);
    expect(levenshtein("", "")).toBe(0);
  });
});
