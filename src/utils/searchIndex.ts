/**
 * 全文检索（G2）：纯函数装配 + 本地扫描，不引入索引库。
 * 每次检索现场扫描五类数据（会话 / 单词 / 笔记 / 知识点 / 思维模型），
 * 大小写不敏感；多关键词按空格分隔，全部命中的排在前面（部分命中的仍保留、排后）。
 * 会话正文只取前 200 条消息扫描，防止大会话拖慢检索。
 */
import {
  getSession,
  listModels,
  listNotes,
  listPropositions,
  listSessions,
  listWords,
} from "../store/db";

export interface SearchHitItem {
  kind: "session" | "word" | "note" | "proposition" | "model";
  title: string; // 命中条目的标题
  excerpt: string; // 命中片段（关键词前后 40 字，用【】标出位置）
  href: string; // 目标路由：/session/<id>、/words、/notes、/graph、/models
  score: number; // 简单相关度：出现次数 + 标题命中加权
}

/** 会话正文只扫前 200 条消息 */
const SESSION_MESSAGE_LIMIT = 200;
/** 命中片段：关键词前后各取 40 字 */
const EXCERPT_RADIUS = 40;
/** 标题命中权重：标题出现一次按 3 次正文出现计分 */
const TITLE_WEIGHT = 3;

interface Candidate {
  kind: SearchHitItem["kind"];
  title: string;
  body: string;
  href: string;
}

interface ScoredHit {
  item: SearchHitItem;
  /** 命中的关键词个数 */
  matched: number;
  /** 全部关键词都命中 */
  allMatched: boolean;
}

function countOccurrences(haystack: string, needle: string): number {
  if (needle === "") return 0;
  let count = 0;
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, from);
    if (idx === -1) return count;
    count += 1;
    from = idx + needle.length;
  }
  return count;
}

/** 命中片段：截取首个关键词前后各 40 字，并用【】标出关键词位置 */
function buildExcerpt(body: string, keywords: string[]): string {
  const lower = body.toLowerCase();
  let pos = -1;
  let word = "";
  for (const kw of keywords) {
    const idx = lower.indexOf(kw);
    if (idx !== -1) {
      pos = idx;
      word = kw;
      break;
    }
  }
  if (pos === -1 || word === "") {
    // 正文无命中（只在标题命中）：退回正文开头
    const head = body.slice(0, EXCERPT_RADIUS * 2);
    return body.length > head.length ? `${head}…` : head;
  }
  const start = Math.max(0, pos - EXCERPT_RADIUS);
  const end = Math.min(body.length, pos + word.length + EXCERPT_RADIUS);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < body.length ? "…" : "";
  return `${prefix}${body.slice(start, pos)}【${body.slice(pos, pos + word.length)}】${body.slice(
    pos + word.length,
    end,
  )}${suffix}`;
}

/** 计分：出现次数 + 标题命中加权；一个关键词都没命中返回 null */
function scoreCandidate(candidate: Candidate, keywords: string[]): ScoredHit | null {
  const bodyLower = candidate.body.toLowerCase();
  const titleLower = candidate.title.toLowerCase();
  let score = 0;
  let matched = 0;
  for (const kw of keywords) {
    const bodyHits = countOccurrences(bodyLower, kw);
    const titleHits = countOccurrences(titleLower, kw);
    if (bodyHits + titleHits > 0) matched += 1;
    score += bodyHits + titleHits * TITLE_WEIGHT;
  }
  if (matched === 0) return null;
  return {
    item: {
      kind: candidate.kind,
      title: candidate.title,
      excerpt: buildExcerpt(candidate.body, keywords),
      href: candidate.href,
      score,
    },
    matched,
    allMatched: matched === keywords.length,
  };
}

/** 装配五类候选：sessions 标题+消息正文；words word/meaning/usage.en；notes text/anchor；propositions text；models title/alt */
async function loadCandidates(): Promise<Candidate[]> {
  const [summaries, words, notes, propositions, models] = await Promise.all([
    listSessions(),
    listWords(),
    listNotes(),
    listPropositions(),
    listModels(),
  ]);

  const sessionCandidates: Candidate[] = await Promise.all(
    summaries.map(async (summary) => {
      const full = await getSession(summary.id);
      const messageBody = (full?.messages ?? [])
        .slice(0, SESSION_MESSAGE_LIMIT)
        .map((m) => m.content)
        .join("\n");
      return {
        kind: "session",
        title: summary.title,
        body: `${summary.title}\n${messageBody}`,
        href: `/session/${summary.id}`,
      };
    }),
  );

  const wordCandidates: Candidate[] = words.map((w) => ({
    kind: "word",
    title: w.word,
    body: [w.word, w.meaning, ...w.usage.map((u) => u.en)].join("\n"),
    href: "/words",
  }));

  const noteCandidates: Candidate[] = notes.map((n) => ({
    kind: "note",
    title: n.text,
    body: [n.text, n.anchor ?? ""].join("\n"),
    href: "/notes",
  }));

  const propositionCandidates: Candidate[] = propositions.map((p) => ({
    kind: "proposition",
    title: p.text,
    body: p.text,
    href: "/graph",
  }));

  const modelCandidates: Candidate[] = models.map((m) => ({
    kind: "model",
    title: m.title,
    body: [m.title, m.alt ?? ""].join("\n"),
    href: "/models",
  }));

  return [
    ...sessionCandidates,
    ...wordCandidates,
    ...noteCandidates,
    ...propositionCandidates,
    ...modelCandidates,
  ];
}

/**
 * 全文检索：多关键词空格分隔，全部命中的优先，其次按相关度降序。
 * 查不到（或关键词为空）返回 []。
 */
export async function searchAll(query: string, limit = 30): Promise<SearchHitItem[]> {
  const keywords = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((kw) => kw !== "");
  if (keywords.length === 0 || limit <= 0) return [];
  const candidates = await loadCandidates();
  return candidates
    .map((c) => scoreCandidate(c, keywords))
    .filter((r): r is ScoredHit => r !== null)
    .sort((a, b) => {
      if (a.allMatched !== b.allMatched) return a.allMatched ? -1 : 1;
      return b.item.score - a.item.score;
    })
    .slice(0, limit)
    .map((r) => r.item);
}
