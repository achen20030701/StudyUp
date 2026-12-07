// 打字判分与逐字符提示（纯函数，无副作用）
export interface DiffChar {
  char: string;
  status: "ok" | "wrong" | "missing" | "extra";
}

export interface CheckResult {
  correct: boolean;
  input: string; // 归一化后的输入
  expected: string; // 归一化后的答案
  diff: DiffChar[]; // 逐字符对比，用于高亮提示
}

// 超过该长度只算对错，不生成 diff（DP 开销保护）
const DIFF_LENGTH_LIMIT = 500;

// 全角数字/字母 → 半角（其余字符不动）
function toHalfWidth(s: string): string {
  let out = "";
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0;
    const isFullWidthDigit = code >= 0xff10 && code <= 0xff19;
    const isFullWidthUpper = code >= 0xff21 && code <= 0xff3a;
    const isFullWidthLower = code >= 0xff41 && code <= 0xff5a;
    if (isFullWidthDigit || isFullWidthUpper || isFullWidthLower) {
      out += String.fromCharCode(code - 0xfee0);
    } else {
      out += ch;
    }
  }
  return out;
}

// 是否为"标点"（用于去掉首尾标点）：ASCII 标点 + 常见中文/全角标点
function isPunct(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  return (
    (c >= 0x21 && c <= 0x2f) || // ! " # $ % & ' ( ) * + , - . /
    (c >= 0x3a && c <= 0x40) || // : ; < = > ? @
    (c >= 0x5b && c <= 0x60) || // [ \ ] ^ _ `
    (c >= 0x7b && c <= 0x7e) || // { | } ~
    c === 0xb7 || // ·
    (c >= 0x2013 && c <= 0x2014) || // – —
    (c >= 0x2018 && c <= 0x201f) || // 各类引号
    c === 0x2022 || // •
    c === 0x2026 || // …
    (c >= 0x3001 && c <= 0x3002) || // 、。
    (c >= 0x3008 && c <= 0x3011) || // 〈〉《》「」『』【】
    (c >= 0x3014 && c <= 0x301f) || // 〔〕〖〗〘〙〚〛〜〝〞〟
    c === 0x30fb || // ・
    (c >= 0xff01 && c <= 0xff0f) || // 全角符号！＂＃…／
    (c >= 0xff1a && c <= 0xff20) || // ：；＜＝＞？＠
    (c >= 0xff3b && c <= 0xff40) || // ［＼］＾＿｀
    (c >= 0xff5b && c <= 0xff65) // ｛｜｝～｟｠｡｢｣､･
  );
}

// 归一化：trim；小写；折叠连续空白；去掉首尾标点（内部标点保留）；全角字母数字转半角
export function normalizeAnswer(s: string): string {
  const folded = toHalfWidth(s).toLowerCase().replace(/\s+/g, " ").trim();
  let start = 0;
  let end = folded.length;
  while (start < end && isPunct(folded[start])) start += 1;
  while (end > start && isPunct(folded[end - 1])) end -= 1;
  // 去掉首尾标点后再 trim 一次，处理 "hello ." 这类边缘残留空白
  return folded.slice(start, end).trim();
}

// 标准编辑距离（插入/删除/替换均计 1），导出供统计用
export function levenshtein(a: string, b: string): number {
  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
  }
  return prev[b.length];
}

// 逐字符对齐：ok/wrong/missing 取答案字符，extra 取输入多余字符
function alignChars(input: string, expected: string): DiffChar[] {
  const n = input.length;
  const m = expected.length;
  // dp[i][j]：input 前 i 字符与 expected 前 j 字符的最小编辑代价
  const dp: number[][] = [];
  for (let i = 0; i <= n; i += 1) {
    dp.push(new Array<number>(m + 1).fill(0));
    dp[i][0] = i;
  }
  for (let j = 0; j <= m; j += 1) dp[0][j] = j;
  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const cost = input[i - 1] === expected[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j - 1] + cost, dp[i - 1][j] + 1, dp[i][j - 1] + 1);
    }
  }
  // 回溯生成差异（优先对角线匹配，结果确定）
  const out: DiffChar[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && input[i - 1] === expected[j - 1] && dp[i][j] === dp[i - 1][j - 1]) {
      out.push({ char: expected[j - 1], status: "ok" });
      i -= 1;
      j -= 1;
    } else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
      out.push({ char: expected[j - 1], status: "wrong" });
      i -= 1;
      j -= 1;
    } else if (j > 0 && dp[i][j] === dp[i][j - 1] + 1) {
      out.push({ char: expected[j - 1], status: "missing" });
      j -= 1;
    } else {
      out.push({ char: input[i - 1], status: "extra" });
      i -= 1;
    }
  }
  out.reverse();
  return out;
}

// 判分：先归一化再逐字符对比；超长时 diff 置空，correct 仍正常计算
export function checkAnswer(input: string, expected: string): CheckResult {
  const normInput = normalizeAnswer(input);
  const normExpected = normalizeAnswer(expected);
  const correct = answersMatch(input, expected);
  const tooLong =
    normInput.length > DIFF_LENGTH_LIMIT || normExpected.length > DIFF_LENGTH_LIMIT;
  const diff = tooLong ? [] : alignChars(normInput, normExpected);
  return { correct, input: normInput, expected: normExpected, diff };
}

/**
 * 宽松归一（内容判定用）：
 * - 脱字写法的上标先归一：x^2 → x²、x^(-1) → x⁻¹、10^-3 → 10⁻³
 * - 运算符归一：×→*、÷→/、＝→=、（）→()、≤≥≠→<= >= !=
 * - 去掉标点与空白（逗号句号混用不影响对错），但**保留运算符**（x+1 与 x-1 必须区分）
 */
export function normalizeLoose(s: string): string {
  const supers: Record<string, string> = {
    "0": "⁰",
    "1": "¹",
    "2": "²",
    "3": "³",
    "4": "⁴",
    "5": "⁵",
    "6": "⁶",
    "7": "⁷",
    "8": "⁸",
    "9": "⁹",
    "+": "⁺",
    "-": "⁻",
    n: "ⁿ",
    i: "ⁱ",
  };
  // ^(-1) / ^-1 / ^2 … → 上标字符
  const caretFixed = s.replace(
    /\^\(?([+-]?\d+|[ni])\)?/g,
    (_m, exp: string) => Array.from(exp).map((c) => supers[c] ?? c).join(""),
  );
  // 全角/异体运算符归一
  const unified = caretFixed
    .replace(/＋/g, "+")
    .replace(/[－—–]/g, "-")
    .replace(/＝/g, "=")
    .replace(/[×✕✖]/g, "*")
    .replace(/÷/g, "/")
    .replace(/（/g, "(")
    .replace(/）/g, ")")
    .replace(/≤/g, "<=")
    .replace(/≥/g, ">=")
    .replace(/≠/g, "!=");
  return (
    normalizeAnswer(unified)
      // 白名单保留：字母数字（含上标）与运算符；其余标点符号一律去掉
      .replace(/[^\p{L}\p{N}+*/=<>√°±]/gu, "")
      .toLowerCase()
  );
}

/**
 * 答案是否匹配：严格归一相等，或内容归一相等（忽略全部标点、脱字上标归一）。
 * 用户反馈：逗号句号一混机器就瞎了——内容对就该算对。
 */
export function answersMatch(given: string, expected: string): boolean {
  const strict = normalizeAnswer(given);
  if (strict.length > 0 && strict === normalizeAnswer(expected)) return true;
  const loose = normalizeLoose(given);
  return loose.length > 0 && loose === normalizeLoose(expected);
}
