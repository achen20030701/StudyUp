// StudyUp 本地数据层（Dexie / IndexedDB）。
// 纯数据模块：不依赖 React，任何页面或脚本都可直接调用。

import Dexie, { type Table } from "dexie";
import type { PlanData } from "../ai/plan";
import type { StoredDiagram } from "../diagram/schema";

/* ---------------- 数据模型 ---------------- */

// 单词 + 使用场景（AI 教学沉淀下来的词汇）
export interface UsageExample {
  en: string; // 英文例句/搭配
  zh?: string; // 中文翻译
  note?: string; // 语境说明（在什么场景用）
}

export interface FsrsState {
  due: number; // 下次复习时间戳 ms
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  lastReview: number | null;
  state: "new" | "learning" | "review" | "relearning";
}

export interface WordRecord {
  id?: number; // 自增主键
  word: string; // 英文单词/短语，存小写归一化
  phonetic?: string;
  meaning: string; // 中文释义
  usage: UsageExample[]; // 使用场景（至少 1 条）
  sourceSessionId?: string;
  createdAt: number;
  fsrs?: FsrsState;
  status: "learning" | "reviewing" | "mastered";
  errorCount: number; // 练习打错次数（错词本依据）
  favorite: boolean;
  /** 助记钩子：词根/谐音/联想（"求助记"生成后缓存） */
  mnemonic?: string;
  /** 出处回链：学到这个词的那条消息锚点（哪节课哪句话） */
  sourceMessageId?: string;
  /** 错位记忆：历史拼错集中出现的字母（如 "beleive→ie/ei"），针对性出题用 */
  mistakeChars?: string;
  trackId?: number; // 所属学习内容（v2 迁移后都有值）
}

// 检验题（AI emit_question 产出，挂在 assistant 消息上）
export interface StoredQuiz {
  type: "choice" | "fill" | "typing" | "solution";
  prompt: string;
  options?: string[];
  answer: string;
  explanation?: string;
  /** 所属学习计划节点 id（进度由它派生） */
  nodeId?: string;
  /** 作答状态（落库：刷新后保持已答，不再重复回流 AI） */
  given?: string;
  correct?: boolean;
  skipped?: boolean;
  answeredAt?: number;
  /** 信心滑条：作答前的自评确定度 0-100（校准用） */
  confidence?: number;
  /** 答错时的"我当时的想法"（供 AI 诊断误解） */
  thoughts?: string;
}

/** 选中文字追问（备注卡片） */
export interface StoredQna {
  question: string;
  answer?: string;
  diagrams?: StoredDiagram[];
  /** 被选中的原文（锚点） */
  anchor?: string;
  createdAt: number;
}

/** 消息引用的资料/网页来源（D6 来源卡片） */
export interface StoredSource {
  title: string;
  url?: string;
  snippet?: string;
}

/** 笔记/划线（S11：资料与会话里随手记的沉淀） */
export interface NoteRecord {
  id?: number;
  text: string;
  /** 原文锚点（划线的那句） */
  anchor?: string;
  sourceType: "material" | "session" | "manual";
  sourceId?: string;
  trackId?: number;
  createdAt: number;
}

// AI 教学会话（含对话历史）
export interface StoredMessage {
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  toolCalls?: { id: string; name: string; arguments: string }[];
  toolCallId?: string;
  /** assistant 消息上挂载的检验题 */
  quizzes?: StoredQuiz[];
  /** assistant 消息上挂载的分步白板图（vibe-learning 融合） */
  diagrams?: StoredDiagram[];
  /** 这条消息上选中文字的追问（备注卡片） */
  qna?: StoredQna[];
  /** 引用的资料/网页来源（D6 来源卡片） */
  sources?: StoredSource[];
  /** 附图（S12 贴图提问：data URL） */
  images?: string[];
}

export interface SessionRecord {
  id: string; // 字符串 uuid（自生成，不用自增）
  title: string;
  goal: string;
  phase: "measure" | "plan" | "teach" | "practice" | "done";
  messages: StoredMessage[];
  /** 会话类型：教学 / 练习（审查 #9：不再靠标题猜） */
  kind?: "teach" | "practice";
  /** 学习计划树（AI save_plan 产出；进度从出题 nodeId 派生） */
  plan?: PlanData;
  createdAt: number;
  updatedAt: number;
  trackId?: number; // 所属学习内容（v2 迁移后都有值）
}

// 知识图谱节点（简化版：知识点 + 依赖）
export interface PropositionRecord {
  id?: number;
  text: string;
  /**
   * 知识点类别（随学科自适应，方案一）：
   * 英语类：vocabulary/grammar/usage/concept
   * 理科通用：concept/formula/method/pitfall（概念/公式/方法/易错点）
   */
  kind: "vocabulary" | "grammar" | "usage" | "concept" | "formula" | "method" | "pitfall";
  dependsOn: string[]; // 依赖的其他知识点的 text
  sourceSessionId?: string;
  createdAt: number;
  understood: boolean;
  trackId?: number; // 所属学习内容（v2 迁移后都有值）
}

// 学习内容（如「线性代数」「英语」），是 words/sessions/propositions/materials 的归属单位
export interface TrackRecord {
  id?: number;
  title: string; // 学习内容名，如 "线性代数" / "英语"
  kind: "general" | "english"; // english 才有打字背单词模块
  goal: string; // 学习目标
  createdAt: number;
  updatedAt: number;
}

// 资料片段：txt/md 按段落切分，pdf 带页码
export interface MaterialChunk {
  page?: number;
  text: string;
}

// 章节书签（D1：阅读器导航）
export interface MaterialChapter {
  title: string;
  /** 起始切块下标 */
  startChunk: number;
}

// 学习资料（书名/文件名 + 切分后的文本片段）
export interface MaterialRecord {
  id?: number;
  trackId: number;
  title: string; // 书名/文件名
  format: "txt" | "md" | "pdf";
  chunks: MaterialChunk[];
  importedAt: number;
  /** 章节结构（PDF 书签 / md 标题推导，可空） */
  chapters?: MaterialChapter[];
  /** 剪藏来源 URL（网页剪藏，可空） */
  sourceUrl?: string;
}

export interface SettingRecord {
  key: string;
  value: unknown;
}

/** 联网搜索设置（SettingRecord.value 的强类型视图） */
export interface SearchSettings {
  /** 联网搜索总开关（默认关闭：完全不搜、不下发 web_search 工具） */
  webSearch: boolean;
  /** 搜索路由：native = 模型原生联网优先、失败自动降级；service = 强制走搜索服务 */
  searchRoute: "native" | "service";
}

/** 联网搜索设置对应的 SettingRecord.key */
export const SEARCH_SETTING_KEYS: { readonly [K in keyof SearchSettings]: string } = {
  webSearch: "webSearch",
  searchRoute: "searchRoute",
};

/** 搜索设置默认值（旧设置缺新键时按默认迁移） */
export const DEFAULT_SEARCH_SETTINGS: SearchSettings = {
  webSearch: false,
  searchRoute: "native",
};

export interface SnapshotRecord {
  id?: number;
  createdAt: number;
  data: string; // SnapshotData 的 JSON 字符串
}

// 思维模型（复述改对后收藏的图，vibe-learning 融合）
export interface ModelRecord {
  id?: number;
  title: string;
  alt?: string;
  svg: string;
  sourceSessionId?: string;
  createdAt: number;
}

/* ---------------- 派生类型 ---------------- */

// 会话摘要：列表展示不需要 messages
export type SessionSummary = Omit<SessionRecord, "messages">;

// addWord 入参：word/meaning/usage 必填，其余字段可覆盖默认值
export type AddWordInput = Omit<WordRecord, "id" | "createdAt" | "errorCount" | "favorite" | "status"> &
  Partial<WordRecord>;

// addPropositions 宽松入参：兼容 AI 工具参数（dependsOn 可省略，缺省视为 []）
export type AddPropositionInput = Omit<PropositionRecord, "id" | "createdAt" | "dependsOn"> & {
  dependsOn?: string[];
};

// createSession 入参：goal 必填，其余可缺省
export interface CreateSessionInput {
  goal: string;
  title?: string; // 缺省取 goal 前 30 个字符
  phase?: SessionRecord["phase"]; // 缺省 "measure"
  kind?: SessionRecord["kind"]; // 教学 / 练习
  messages?: StoredMessage[]; // 缺省 []
  id?: string; // 缺省自动生成 uuid
  trackId?: number; // 所属学习内容
}

// 快照内容：与备份文件（BackupFile）同构（六类数据），可直接交给 backup.importData 恢复
export interface SnapshotData {
  version: 2;
  exportedAt: number;
  words: WordRecord[];
  sessions: SessionRecord[];
  propositions: PropositionRecord[];
  settings: SettingRecord[];
  tracks: TrackRecord[];
  materials: MaterialRecord[];
  /** 思维模型收藏（审查 P0-2：快照不含会清空） */
  models: ModelRecord[];
  /** 笔记/划线（同上） */
  notes: NoteRecord[];
}

// 快照摘要：列表展示只需要 id/createdAt
export interface SnapshotSummary {
  id: number;
  createdAt: number;
}

/* ---------------- 数据库定义 ---------------- */

export class StudyUpDB extends Dexie {
  words!: Table<WordRecord, number>;
  sessions!: Table<SessionRecord, string>;
  propositions!: Table<PropositionRecord, number>;
  settings!: Table<SettingRecord, string>;
  snapshots!: Table<SnapshotRecord, number>;
  tracks!: Table<TrackRecord, number>;
  materials!: Table<MaterialRecord, number>;
  models!: Table<ModelRecord, number>;
  notes!: Table<NoteRecord, number>;

  constructor() {
    super("studyup");
    this.version(1).stores({
      words: "++id, word, status, favorite, errorCount, createdAt",
      sessions: "id, updatedAt, createdAt",
      propositions: "++id, text, kind, createdAt",
      settings: "key",
      snapshots: "++id, createdAt",
    });
    // v2：新增 tracks/materials，既有 words/sessions 补 trackId 索引（自动补索引，不丢数据）
    this.version(2)
      .stores({
        words: "++id, word, status, favorite, errorCount, createdAt, trackId",
        sessions: "id, updatedAt, createdAt, trackId",
        propositions: "++id, text, kind, createdAt",
        settings: "key",
        snapshots: "++id, createdAt",
        tracks: "++id, title, kind, updatedAt",
        materials: "++id, trackId, title, importedAt",
      })
      .upgrade(async () => {
        await migrateLegacyData();
      });
    // v3：新增 models（思维模型收藏）
    this.version(3).stores({
      words: "++id, word, status, favorite, errorCount, createdAt, trackId",
      sessions: "id, updatedAt, createdAt, trackId",
      propositions: "++id, text, kind, createdAt",
      settings: "key",
      snapshots: "++id, createdAt",
      tracks: "++id, title, kind, updatedAt",
      materials: "++id, trackId, title, importedAt",
      models: "++id, title, createdAt",
    });
    // v4：新增 notes（笔记/划线）
    this.version(4).stores({
      words: "++id, word, status, favorite, errorCount, createdAt, trackId",
      sessions: "id, updatedAt, createdAt, trackId",
      propositions: "++id, text, kind, createdAt",
      settings: "key",
      snapshots: "++id, createdAt",
      tracks: "++id, title, kind, updatedAt",
      materials: "++id, trackId, title, importedAt",
      models: "++id, title, createdAt",
      notes: "++id, sourceType, trackId, createdAt",
    });
  }
}

export const db: StudyUpDB = new StudyUpDB();

/* ---------------- 内部工具 ---------------- */

// word 归一化：去首尾空格 + 小写
function normalizeWord(word: string): string {
  return word.trim().toLowerCase();
}

// knowledge point text 归一化：去首尾空格
function normalizeText(text: string): string {
  return text.trim();
}

/* ---------------- 迁移 ---------------- */

// v1 → v2 迁移：tracks 为空且旧表有数据时，把缺 trackId 的行归入默认学习内容。
// 幂等：tracks 非空时直接跳过，可重复调用。v2 upgrade 时自动调用。
export async function migrateLegacyData(): Promise<void> {
  await db.transaction("rw", db.tracks, db.words, db.sessions, db.propositions, async () => {
    if ((await db.tracks.count()) > 0) return; // 已迁移过
    const [words, sessions, propositions] = await Promise.all([
      db.words.toArray(),
      db.sessions.toArray(),
      db.propositions.toArray(),
    ]);
    if (words.length === 0 && sessions.length === 0 && propositions.length === 0) return;
    const now = Date.now();
    // 1) 通用学习内容：承接缺 trackId 的 sessions / propositions
    const generalId = await db.tracks.add({ title: "我的学习", kind: "general", goal: "", createdAt: now, updatedAt: now });
    await db.sessions.bulkPut(sessions.filter((s) => s.trackId === undefined).map((s) => ({ ...s, trackId: generalId })));
    await db.propositions.bulkPut(propositions.filter((p) => p.trackId === undefined).map((p) => ({ ...p, trackId: generalId })));
    // 2) 英语学习内容：承接缺 trackId 的 words
    if (words.length > 0) {
      const englishId = await db.tracks.add({ title: "英语", kind: "english", goal: "英语学习", createdAt: now, updatedAt: now });
      await db.words.bulkPut(words.filter((w) => w.trackId === undefined).map((w) => ({ ...w, trackId: englishId })));
    }
  });
}

/* ---------------- words ---------------- */

// 新增单词；word 归一化后在**同一学习内容内**查重（跨 track 允许同词各自记录）：
// 已存在则合并 usage（按 en 去重）并返回既有 id
export async function addWord(input: AddWordInput): Promise<number> {
  const word = normalizeWord(input.word);
  return db.transaction("rw", db.words, async () => {
    const existing = await db.words
      .where("word")
      .equals(word)
      .filter((w) => w.trackId === input.trackId)
      .first();
    if (existing !== undefined) {
      const seen = new Set(existing.usage.map((u) => u.en.trim()));
      const merged = existing.usage.slice();
      for (const u of input.usage) {
        const key = u.en.trim();
        if (!seen.has(key)) {
          seen.add(key);
          merged.push(u);
        }
      }
      await db.words.update(existing.id!, { usage: merged });
      return existing.id!;
    }
    const record: WordRecord = {
      word,
      phonetic: input.phonetic,
      meaning: input.meaning,
      usage: input.usage,
      sourceSessionId: input.sourceSessionId,
      createdAt: input.createdAt ?? Date.now(),
      fsrs: input.fsrs,
      status: input.status ?? "learning",
      errorCount: input.errorCount ?? 0,
      favorite: input.favorite ?? false,
      trackId: input.trackId,
    };
    return db.words.add(record);
  });
}

// 单词列表：不传 trackId 返回全部，传了按归属过滤（按 id 升序）
export async function listWords(trackId?: number): Promise<WordRecord[]> {
  return db.words.filter((w) => trackId === undefined || w.trackId === trackId).toArray();
}

// 局部更新单词；patch.word 会归一化，patch.id 会被忽略（不允许改主键）
export async function updateWord(id: number, patch: Partial<WordRecord>): Promise<void> {
  const changes: Partial<WordRecord> = { ...patch };
  delete changes.id;
  if (changes.word !== undefined) changes.word = normalizeWord(changes.word);
  await db.words.update(id, changes);
}

export async function deleteWord(id: number): Promise<void> {
  await db.words.delete(id);
}

// 到期待复习：未掌握且（新词 或 fsrs.due <= now），按 due 升序（新词按创建时间排最前）；可按 trackId 过滤
export async function findDueWords(now: number, trackId?: number): Promise<WordRecord[]> {
  const rows = await db.words
    .filter(
      (w) =>
        (trackId === undefined || w.trackId === trackId) &&
        w.status !== "mastered" &&
        (w.fsrs === undefined || w.fsrs.due <= now),
    )
    .toArray();
  return rows.sort((a, b) => dueOf(a) - dueOf(b));
}

function dueOf(w: WordRecord): number {
  // 新词没有 fsrs：视为「立即可学」，排在所有到期复习词之前（新词之间保持主键顺序）
  return w.fsrs ? w.fsrs.due : 0;
}

// 错词本：errorCount > 0；可按 trackId 过滤
export async function findErrorWords(trackId?: number): Promise<WordRecord[]> {
  return db.words
    .where("errorCount")
    .above(0)
    .filter((w) => trackId === undefined || w.trackId === trackId)
    .toArray();
}

// 收藏本（favorite 是布尔值，IndexedDB 索引不支持布尔键，故用 filter 而非索引）；可按 trackId 过滤
export async function findFavorites(trackId?: number): Promise<WordRecord[]> {
  return db.words.filter((w) => w.favorite && (trackId === undefined || w.trackId === trackId)).toArray();
}

/* ---------------- sessions ---------------- */

// 生成会话 uuid（优先 crypto.randomUUID，无此 API 的环境兜底）
function generateSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// 新建会话：自动生成 uuid，phase 从 "measure"、消息为空起步，返回会话 id
export async function createSession(input: CreateSessionInput): Promise<string> {
  const now = Date.now();
  const rec: SessionRecord = {
    id: input.id ?? generateSessionId(),
    title: input.title ?? input.goal.trim().slice(0, 30),
    goal: input.goal,
    phase: input.phase ?? "measure",
    kind: input.kind,
    messages: input.messages ?? [],
    createdAt: now,
    updatedAt: now,
    trackId: input.trackId,
  };
  // 直接 put：新建时 updatedAt 与 createdAt 相同（saveSession 会把 updatedAt 刷成当下）
  await db.sessions.put(rec);
  return rec.id;
}

// 全量保存会话，自动把 updatedAt 刷为当前时间
export async function saveSession(rec: SessionRecord): Promise<void> {
  await db.sessions.put({ ...rec, updatedAt: Date.now() });
}

export async function getSession(id: string): Promise<SessionRecord | undefined> {
  return db.sessions.get(id);
}

// 会话摘要（不含 messages），按 updatedAt 倒序；不传 trackId 返回全部，传了按归属过滤
export async function listSessions(trackId?: number): Promise<SessionSummary[]> {
  const rows = await db.sessions
    .orderBy("updatedAt")
    .reverse()
    .filter((s) => trackId === undefined || s.trackId === trackId)
    .toArray();
  return rows.map((s) => ({
    id: s.id,
    title: s.title,
    goal: s.goal,
    phase: s.phase,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    trackId: s.trackId,
  }));
}

export async function deleteSession(id: string): Promise<void> {
  await db.sessions.delete(id);
}

/* ---------------- propositions ---------------- */

// 批量新增知识点：text 归一 trim，批内或库内已有相同 text 则跳过。返回真正新增的 id
export function addPropositions(items: Omit<PropositionRecord, "id" | "createdAt">[]): Promise<number[]>;
// 兼容 AI 工具参数：dependsOn 可省略，缺省视为 []
export function addPropositions(items: AddPropositionInput[]): Promise<number[]>;
export async function addPropositions(items: AddPropositionInput[]): Promise<number[]> {
  return db.transaction("rw", db.propositions, async () => {
    const seen = new Set((await db.propositions.toArray()).map((p) => normalizeText(p.text)));
    const ids: number[] = [];
    for (const item of items) {
      const text = normalizeText(item.text);
      if (seen.has(text)) continue;
      seen.add(text);
      const record: PropositionRecord = {
        ...item,
        text,
        dependsOn: item.dependsOn ?? [],
        createdAt: Date.now(),
      };
      ids.push(await db.propositions.add(record));
    }
    return ids;
  });
}

// 知识点列表：不传 trackId 返回全部，传了按归属过滤
export async function listPropositions(trackId?: number): Promise<PropositionRecord[]> {
  return db.propositions.filter((p) => trackId === undefined || p.trackId === trackId).toArray();
}

export async function setUnderstood(id: number, v: boolean): Promise<void> {
  await db.propositions.update(id, { understood: v });
}

export async function deleteProposition(id: number): Promise<void> {
  await db.propositions.delete(id);
}

// 编辑知识点内容（text/dependsOn/kind 等）
export async function updateProposition(
  id: number,
  patch: Partial<Omit<PropositionRecord, "id" | "createdAt">>,
): Promise<void> {
  await db.propositions.update(id, patch);
}

/* ---------------- tracks ---------------- */

// 新建学习内容：title trim，空 title 报错；goal 缺省 ""，补 createdAt/updatedAt
export async function createTrack(input: { title: string; kind: "general" | "english"; goal?: string }): Promise<number> {
  const title = input.title.trim();
  if (title === "") throw new Error("学习内容名称不能为空");
  const now = Date.now();
  return db.tracks.add({ title, kind: input.kind, goal: input.goal ?? "", createdAt: now, updatedAt: now });
}

// 学习内容列表（updatedAt 倒序）
export async function listTracks(): Promise<TrackRecord[]> {
  return db.tracks.orderBy("updatedAt").reverse().toArray();
}

export async function getTrack(id: number): Promise<TrackRecord | undefined> {
  return db.tracks.get(id);
}

// 局部更新学习内容；patch.id 被忽略（不允许改主键），updatedAt 刷新为当前时间
export async function updateTrack(id: number, patch: Partial<TrackRecord>): Promise<void> {
  const changes: Partial<TrackRecord> = { ...patch, updatedAt: Date.now() };
  delete changes.id;
  await db.tracks.update(id, changes);
}

// 删除学习内容，并级联删除其下 sessions / propositions / words / materials
export async function deleteTrack(id: number): Promise<void> {
  await db.transaction("rw", db.tracks, db.sessions, db.propositions, db.words, db.materials, async () => {
    await db.tracks.delete(id);
    await db.sessions.filter((s) => s.trackId === id).delete();
    await db.propositions.filter((p) => p.trackId === id).delete();
    await db.words.filter((w) => w.trackId === id).delete();
    await db.materials.filter((m) => m.trackId === id).delete();
  });
}

/* ---------------- materials ---------------- */

// 新增学习资料；importedAt 缺省为当前时间，主键自增（input.id 不生效）
export async function addMaterial(
  input: Omit<MaterialRecord, "id" | "importedAt"> & Partial<MaterialRecord>,
): Promise<number> {
  const record: MaterialRecord = {
    trackId: input.trackId,
    title: input.title,
    format: input.format,
    chunks: input.chunks,
    importedAt: input.importedAt ?? Date.now(),
    // 章节导航与剪藏来源不能丢（审查 P0-1）
    chapters: input.chapters,
    sourceUrl: input.sourceUrl,
  };
  return db.materials.add(record);
}

// 某学习内容下的资料列表（importedAt 倒序）
export async function listMaterials(trackId: number): Promise<MaterialRecord[]> {
  const rows = await db.materials.where("trackId").equals(trackId).toArray();
  return rows.sort((a, b) => b.importedAt - a.importedAt);
}

export async function getMaterial(id: number): Promise<MaterialRecord | undefined> {
  return db.materials.get(id);
}

export async function deleteMaterial(id: number): Promise<void> {
  await db.materials.delete(id);
}

/* ---------------- settings ---------------- */

// 读设置；不存在返回 fallback
export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const rec = await db.settings.get(key);
  return rec === undefined ? fallback : (rec.value as T);
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await db.settings.put({ key, value });
}

export async function deleteSetting(key: string): Promise<void> {
  await db.settings.delete(key);
}

/* ---------------- snapshots ---------------- */

// 快照数量上限：只保留最近 3 条
const SNAPSHOT_LIMIT = 3;

// 把全部六类数据序列化成 JSON 存档，并删除过旧的快照。返回新快照 id
export async function createSnapshot(): Promise<number> {
  return db.transaction(
    "rw",
    [db.words, db.sessions, db.propositions, db.settings, db.snapshots, db.tracks, db.materials, db.models, db.notes],
    async () => {
      const data: SnapshotData = {
        version: 2,
        exportedAt: Date.now(),
        words: await db.words.toArray(),
        sessions: await db.sessions.toArray(),
        propositions: await db.propositions.toArray(),
        settings: await db.settings.toArray(),
        tracks: await db.tracks.toArray(),
        materials: await db.materials.toArray(),
        models: await db.models.toArray(),
        notes: await db.notes.toArray(),
      };
    const id = await db.snapshots.add({ createdAt: data.exportedAt, data: JSON.stringify(data) });
    // id 自增，倒序即最新在前；超出上限的旧快照删除
    const all = await db.snapshots.orderBy("id").reverse().toArray();
    const staleIds = all
      .slice(SNAPSHOT_LIMIT)
      .map((s) => s.id)
      .filter((v): v is number => v !== undefined);
    await db.snapshots.bulkDelete(staleIds);
    return id;
  });
}

// 快照列表（只返回 id/createdAt），最新在前
export async function listSnapshots(): Promise<SnapshotSummary[]> {
  const rows = await db.snapshots.orderBy("id").reverse().toArray();
  return rows
    .filter((r): r is SnapshotRecord & { id: number } => r.id !== undefined)
    .map((r) => ({ id: r.id, createdAt: r.createdAt }));
}

/* ---------------- models（思维模型收藏） ---------------- */

export async function addModel(
  input: Omit<ModelRecord, "id" | "createdAt"> & Partial<ModelRecord>,
): Promise<number> {
  return db.models.add({
    title: input.title,
    alt: input.alt,
    svg: input.svg,
    sourceSessionId: input.sourceSessionId,
    createdAt: input.createdAt ?? Date.now(),
  });
}

export async function listModels(): Promise<ModelRecord[]> {
  return db.models.orderBy("createdAt").reverse().toArray();
}

export async function deleteModel(id: number): Promise<void> {
  await db.models.delete(id);
}

/* ---------------- notes（笔记/划线） ---------------- */

export async function addNote(
  input: Omit<NoteRecord, "id" | "createdAt"> & Partial<NoteRecord>,
): Promise<number> {
  return db.notes.add({
    text: input.text,
    anchor: input.anchor,
    sourceType: input.sourceType,
    sourceId: input.sourceId,
    trackId: input.trackId,
    createdAt: input.createdAt ?? Date.now(),
  });
}

export async function listNotes(trackId?: number): Promise<NoteRecord[]> {
  const rows = await db.notes.toArray();
  return rows
    .filter((n) => trackId === undefined || n.trackId === trackId)
    .sort((a, b) => b.createdAt - a.createdAt);
}

export async function deleteNote(id: number): Promise<void> {
  await db.notes.delete(id);
}
