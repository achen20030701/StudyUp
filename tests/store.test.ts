// 本地数据层行为测试：真实走 Dexie + fake-indexeddb（内存版 IndexedDB）。
import "fake-indexeddb/auto";

import Dexie from "dexie";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  db,
  addWord,
  listWords,
  updateWord,
  deleteWord,
  findDueWords,
  findErrorWords,
  findFavorites,
  saveSession,
  createSession,
  getSession,
  listSessions,
  deleteSession,
  addPropositions,
  listPropositions,
  setUnderstood,
  deleteProposition,
  createTrack,
  listTracks,
  getTrack,
  updateTrack,
  deleteTrack,
  addMaterial,
  addModel,
  addNote,
  listMaterials,
  getMaterial,
  deleteMaterial,
  migrateLegacyData,
  getSetting,
  setSetting,
  deleteSetting,
  createSnapshot,
  listSnapshots,
  type FsrsState,
  type SessionRecord,
  type WordRecord,
} from "../src/store/db";
import { exportData, importData, validateBackup, type BackupFile } from "../src/store/backup";

// 构造一条 FsrsState，只关心 due
function fsrsAt(due: number): FsrsState {
  return { due, stability: 1.5, difficulty: 5, reps: 1, lapses: 0, lastReview: null, state: "review" };
}

// 构造一条带对话历史的会话
function makeSession(id: string, createdAt: number, title = "会话"): SessionRecord {
  return {
    id,
    title,
    goal: "提升英语",
    phase: "teach",
    messages: [
      { role: "user", content: "教我一般过去时" },
      { role: "assistant", content: "好的", toolCalls: [{ id: "t1", name: "add_word", arguments: "{}" }] },
    ],
    createdAt,
    updatedAt: createdAt,
  };
}

beforeEach(async () => {
  // 每个用例前清空全部表，保证互不影响
  await Promise.all([
    db.words.clear(),
    db.sessions.clear(),
    db.propositions.clear(),
    db.settings.clear(),
    db.snapshots.clear(),
    db.tracks.clear(),
    db.materials.clear(),
  ]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("words", () => {
  it("addWord 归一化 word 并填充默认值", async () => {
    const id = await addWord({ word: "  Hello ", meaning: "你好", usage: [{ en: "hello world", zh: "你好世界" }] });
    const words = await listWords();
    expect(words).toHaveLength(1);
    const w = words[0];
    expect(w.id).toBe(id);
    expect(w.word).toBe("hello");
    expect(w.status).toBe("learning");
    expect(w.errorCount).toBe(0);
    expect(w.favorite).toBe(false);
    expect(typeof w.createdAt).toBe("number");
  });

  it("addWord 同 word 去重：合并 usage 并返回既有 id", async () => {
    const id1 = await addWord({ word: "run", meaning: "跑", usage: [{ en: "run fast", zh: "跑得快" }] });
    const id2 = await addWord({
      word: "  RUN ",
      meaning: "跑步（不应覆盖既有记录）",
      usage: [{ en: "run fast" }, { en: "run a company", note: "经营公司" }],
    });
    expect(id2).toBe(id1);
    const words = await listWords();
    expect(words).toHaveLength(1);
    expect(words[0].meaning).toBe("跑");
    expect(words[0].usage.map((u) => u.en)).toEqual(["run fast", "run a company"]);
  });

  it("findDueWords 返回到期词与新词（新词视同可学），按 due 升序", async () => {
    await addWord({ word: "a", meaning: "a", usage: [{ en: "a" }], fsrs: fsrsAt(200), status: "reviewing" });
    await addWord({ word: "b", meaning: "b", usage: [{ en: "b" }], fsrs: fsrsAt(100), status: "learning" });
    await addWord({ word: "c", meaning: "c", usage: [{ en: "c" }], fsrs: fsrsAt(150), status: "mastered" });
    await addWord({ word: "d", meaning: "d", usage: [{ en: "d" }], fsrs: fsrsAt(500) });
    await addWord({ word: "e", meaning: "e", usage: [{ en: "e" }] }); // 无 fsrs：新词，立即可学（R4）
    const due = await findDueWords(250);
    expect(due.map((w) => w.word)).toEqual(["e", "b", "a"]);
  });

  it("findErrorWords 只返回 errorCount>0 的单词", async () => {
    const id1 = await addWord({ word: "apple", meaning: "苹果", usage: [{ en: "an apple" }] });
    await addWord({ word: "banana", meaning: "香蕉", usage: [{ en: "a banana" }] });
    await updateWord(id1, { errorCount: 3 });
    expect((await findErrorWords()).map((w) => w.word)).toEqual(["apple"]);
  });

  it("findFavorites 只返回收藏的单词", async () => {
    const id1 = await addWord({ word: "cat", meaning: "猫", usage: [{ en: "a cat" }] });
    await updateWord(id1, { favorite: true });
    expect((await findFavorites()).map((w) => w.word)).toEqual(["cat"]);
    await updateWord(id1, { favorite: false });
    expect(await findFavorites()).toHaveLength(0);
  });

  it("updateWord 局部更新并忽略 patch.id；deleteWord 删除记录", async () => {
    const id = await addWord({ word: "dog", meaning: "狗", usage: [{ en: "a dog" }] });
    await updateWord(id, { status: "mastered", meaning: "小狗", id: 999 });
    const w = (await listWords())[0];
    expect(w.id).toBe(id); // patch.id 被忽略，主键不变
    expect(w.status).toBe("mastered");
    expect(w.meaning).toBe("小狗");
    await deleteWord(id);
    expect(await listWords()).toHaveLength(0);
  });
});

describe("sessions", () => {
  it("createSession 自动生成 id，以 measure 阶段和空消息起步", async () => {
    const id = await createSession({ goal: "搞定时态", title: "时态" });
    expect(typeof id).toBe("string");
    expect(id.length).toBeGreaterThan(0);
    const rec = await getSession(id);
    expect(rec?.goal).toBe("搞定时态");
    expect(rec?.title).toBe("时态");
    expect(rec?.phase).toBe("measure");
    expect(rec?.messages).toEqual([]);
    expect(rec?.createdAt).toBe(rec?.updatedAt);

    // id 唯一；title 缺省取 goal 前 30 个字符
    const id2 = await createSession({ goal: "x".repeat(50) });
    expect(id2).not.toBe(id);
    expect((await getSession(id2))?.title).toBe("x".repeat(30));
  });

  it("saveSession 全量保存并刷新 updatedAt；getSession 返回含 messages 的记录", async () => {
    const before = Date.now();
    await saveSession(makeSession("s1", 123, "现在完成时"));
    const after = Date.now();
    const got = await getSession("s1");
    expect(got).toBeDefined();
    expect(got?.title).toBe("现在完成时");
    expect(got?.messages).toHaveLength(2);
    expect(got?.updatedAt).toBeGreaterThanOrEqual(before);
    expect(got?.updatedAt).toBeLessThanOrEqual(after);
    expect(await getSession("missing")).toBeUndefined();
  });

  it("listSessions 返回摘要（不含 messages）并按 updatedAt 倒序", async () => {
    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValue(1000);
    await saveSession(makeSession("a", 1, "A"));
    nowSpy.mockReturnValue(3000);
    await saveSession(makeSession("b", 1, "B"));
    nowSpy.mockReturnValue(2000);
    await saveSession(makeSession("c", 1, "C"));
    const list = await listSessions();
    expect(list.map((s) => s.id)).toEqual(["b", "c", "a"]);
    expect(list[0].updatedAt).toBe(3000);
    for (const s of list) {
      expect(s).not.toHaveProperty("messages");
    }
  });

  it("deleteSession 删除会话", async () => {
    await saveSession(makeSession("s1", 1));
    await deleteSession("s1");
    expect(await getSession("s1")).toBeUndefined();
    expect(await listSessions()).toHaveLength(0);
  });
});

describe("propositions", () => {
  it("addPropositions 按 text 归一去重（含批内重复）", async () => {
    await addPropositions([{ text: " present perfect ", kind: "grammar", dependsOn: [], understood: false }]);
    const added = await addPropositions([
      { text: "present perfect", kind: "grammar", dependsOn: [], understood: true },
      { text: " phrasal verb ", kind: "usage", dependsOn: ["present perfect"], understood: false },
      { text: "phrasal verb", kind: "usage", dependsOn: [], understood: false },
    ]);
    expect(added).toHaveLength(1);
    const all = await listPropositions();
    expect(all.map((p) => p.text)).toEqual(["present perfect", "phrasal verb"]);
  });

  it("addPropositions 允许省略 dependsOn（缺省存 []）", async () => {
    const [id] = await addPropositions([{ text: "省略依赖", kind: "usage", understood: false }]);
    const p = (await listPropositions())[0];
    expect(p.id).toBe(id);
    expect(p.dependsOn).toEqual([]);
  });

  it("setUnderstood 与 deleteProposition 生效", async () => {
    const [id] = await addPropositions([{ text: "概念", kind: "concept", dependsOn: [], understood: false }]);
    await setUnderstood(id, true);
    expect((await listPropositions())[0].understood).toBe(true);
    await deleteProposition(id);
    expect(await listPropositions()).toHaveLength(0);
  });
});

describe("settings", () => {
  it("getSetting 缺省返回 fallback；setSetting / deleteSetting 生效", async () => {
    expect(await getSetting("theme", "light")).toBe("light");
    await setSetting("theme", "dark");
    expect(await getSetting("theme", "light")).toBe("dark");
    await setSetting("profile", { level: 3 });
    expect(await getSetting("profile", null)).toEqual({ level: 3 });
    await deleteSetting("theme");
    expect(await getSetting("theme", "light")).toBe("light");
  });
});

describe("snapshots", () => {
  it("createSnapshot 序列化四张表并只保留最近 3 条", async () => {
    await addWord({ word: "apple", meaning: "苹果", usage: [{ en: "an apple" }] });
    const ids: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      ids.push(await createSnapshot());
    }
    const snaps = await listSnapshots();
    expect(snaps).toHaveLength(3);
    expect(snaps.map((s) => s.id)).toEqual([ids[4], ids[3], ids[2]]); // 最新在前
    const raw = await db.snapshots.get(ids[4]);
    const data: unknown = JSON.parse(raw?.data ?? "{}");
    if (!validateBackup(data)) throw new Error("快照数据结构非法");
    expect(data.words.map((w) => w.word)).toEqual(["apple"]);
    expect(data.sessions).toEqual([]);
    expect(data.propositions).toEqual([]);
    expect(data.settings).toEqual([]);
  });
});

describe("backup", () => {
  it("exportData 导出完整结构", async () => {
    await addWord({ word: "apple", meaning: "苹果", usage: [{ en: "an apple" }] });
    await saveSession(makeSession("s1", 1));
    await addPropositions([{ text: "知识点", kind: "concept", dependsOn: [], understood: false }]);
    await setSetting("theme", "dark");
    const data: unknown = JSON.parse(await exportData());
    if (!validateBackup(data)) throw new Error("导出结构非法");
    expect(data.version).toBe(2);
    expect(typeof data.exportedAt).toBe("number");
    expect(data.words.map((w) => w.word)).toEqual(["apple"]);
    expect(data.sessions.map((s) => s.id)).toEqual(["s1"]);
    expect(data.propositions.map((p) => p.text)).toEqual(["知识点"]);
    expect(data.settings).toEqual([{ key: "theme", value: "dark" }]);
    expect(data.tracks).toEqual([]);
    expect(data.materials).toEqual([]);
  });

  it("importData replace 清空四张表后写入备份内容", async () => {
    const id = await addWord({ word: "apple", meaning: "苹果", usage: [{ en: "an apple" }] });
    await saveSession(makeSession("s1", 1, "旧会话"));
    await setSetting("theme", "dark");
    const json = await exportData();

    // 打乱数据库
    await addWord({ word: "banana", meaning: "香蕉", usage: [{ en: "a banana" }] });
    await deleteSession("s1");
    await setSetting("tmp", 1);

    await importData(json, "replace");
    const words = await listWords();
    expect(words.map((w) => w.word)).toEqual(["apple"]);
    expect(words[0].id).toBe(id); // 保留备份里的主键
    expect((await getSession("s1"))?.title).toBe("旧会话");
    expect(await getSetting("tmp", null)).toBeNull(); // 备份之外的数据被清掉
    expect(await getSetting("theme", "")).toBe("dark");
  });

  it("importData replace 往返保真：再导出与原备份一致", async () => {
    await addWord({ word: "apple", meaning: "苹果", usage: [{ en: "an apple" }], fsrs: fsrsAt(1000) });
    await saveSession(makeSession("s1", 1));
    await addPropositions([{ text: "p1", kind: "vocabulary", dependsOn: [], understood: true }]);
    await setSetting("theme", "dark");
    const trackId = await createTrack({ title: "线性代数", kind: "general", goal: "期末 90" });
    await addMaterial({ trackId, title: "教材.pdf", format: "pdf", chunks: [{ page: 1, text: "第一章" }] });
    const json1 = await exportData();
    await importData(json1, "replace");
    const a: unknown = JSON.parse(json1);
    const b: unknown = JSON.parse(await exportData());
    if (!validateBackup(a) || !validateBackup(b)) throw new Error("结构非法");
    expect(b.words).toEqual(a.words);
    expect(b.sessions).toEqual(a.sessions);
    expect(b.propositions).toEqual(a.propositions);
    expect(b.settings).toEqual(a.settings);
    expect(b.tracks).toEqual(a.tracks);
    expect(b.materials).toEqual(a.materials);
  });

  it("importData merge 按去重键合并且保留已存在记录", async () => {
    await addWord({ word: "apple", meaning: "苹果", usage: [{ en: "eat an apple" }] });
    await saveSession(makeSession("s1", 1, "旧会话"));
    await addPropositions([{ text: "p1", kind: "concept", dependsOn: [], understood: true }]);
    await setSetting("k1", "old");

    const backup: BackupFile = {
      version: 2,
      exportedAt: 10,
      words: [
        {
          id: 900,
          word: "Apple", // 归一化后与既有 "apple" 冲突，应被跳过
          meaning: "苹果B",
          usage: [{ en: "another" }],
          createdAt: 1,
          status: "reviewing",
          errorCount: 5,
          favorite: true,
        },
        {
          id: 901,
          word: "banana",
          meaning: "香蕉",
          usage: [{ en: "a banana" }],
          createdAt: 2,
          status: "learning",
          errorCount: 0,
          favorite: false,
        },
      ],
      sessions: [{ ...makeSession("s1", 2, "新会话") }, makeSession("s2", 3, "会话2")],
      propositions: [
        { id: 900, text: "p1", kind: "concept", dependsOn: [], createdAt: 1, understood: false },
        { id: 901, text: "p2", kind: "grammar", dependsOn: ["p1"], createdAt: 2, understood: false },
      ],
      settings: [
        { key: "k1", value: "new" },
        { key: "k2", value: 2 },
      ],
      tracks: [],
      materials: [],
    };
    await importData(JSON.stringify(backup), "merge");

    const words = await listWords();
    expect(words.map((w) => w.word).sort()).toEqual(["apple", "banana"]);
    const apple = words.find((w) => w.word === "apple");
    expect(apple?.meaning).toBe("苹果"); // 已存在记录保留
    expect(apple?.usage.map((u) => u.en)).toEqual(["eat an apple"]);
    expect(words.find((w) => w.word === "banana")?.meaning).toBe("香蕉");

    expect((await listSessions()).map((s) => s.id).sort()).toEqual(["s1", "s2"]);
    expect((await getSession("s1"))?.title).toBe("旧会话");

    const props = await listPropositions();
    expect(props.map((p) => p.text).sort()).toEqual(["p1", "p2"]);
    expect(props.find((p) => p.text === "p1")?.understood).toBe(true);

    expect(await getSetting("k1", "")).toBe("old");
    expect(await getSetting("k2", 0)).toBe(2);
  });

  it("validateBackup 拒绝坏数据", () => {
    expect(validateBackup(null)).toBe(false);
    expect(validateBackup("x")).toBe(false);
    expect(validateBackup(1)).toBe(false);
    expect(validateBackup([])).toBe(false);
    expect(validateBackup({})).toBe(false);
    expect(validateBackup({ version: 2, words: [], sessions: [], propositions: [], settings: [] })).toBe(false);
    expect(validateBackup({ version: 1, words: {}, sessions: [], propositions: [], settings: [] })).toBe(false);
    expect(validateBackup({ version: 1, words: [], sessions: [], propositions: [] })).toBe(false);
    expect(validateBackup({ version: 1, words: [], sessions: [], propositions: [], settings: [] })).toBe(true);
    // v2：六张表都为数组才合法（v1 的 tracks/materials 视为空数组）
    expect(validateBackup({ version: 2, words: [], sessions: [], propositions: [], settings: [], tracks: [], materials: [] })).toBe(true);
    expect(
      validateBackup({ version: 2, words: [], sessions: [], propositions: [], settings: [], tracks: {}, materials: [] }),
    ).toBe(false);
    expect(
      validateBackup({ version: 2, words: [], sessions: [], propositions: [], settings: [], tracks: [], materials: {} }),
    ).toBe(false);
  });

  it("importData 对非法 JSON 与坏结构抛出格式错误", async () => {
    await expect(importData("not-json", "replace")).rejects.toThrow("备份文件格式不正确");
    await expect(importData("null", "replace")).rejects.toThrow("备份文件格式不正确");
    await expect(
      importData(JSON.stringify({ version: 2, words: [], sessions: [], propositions: [], settings: [] }), "merge"),
    ).rejects.toThrow("备份文件格式不正确");
  });
});

describe("tracks", () => {
  it("createTrack 校验 title 并补默认值", async () => {
    await expect(createTrack({ title: "   ", kind: "general" })).rejects.toThrow("学习内容名称不能为空");
    const id = await createTrack({ title: " 线性代数 ", kind: "general" });
    const t = await getTrack(id);
    expect(t?.title).toBe("线性代数"); // title trim
    expect(t?.kind).toBe("general");
    expect(t?.goal).toBe(""); // goal 缺省 ""
    expect(typeof t?.createdAt).toBe("number");
    expect(t?.createdAt).toBe(t?.updatedAt);

    const id2 = await createTrack({ title: "英语", kind: "english", goal: "英语学习" });
    const t2 = await getTrack(id2);
    expect(t2?.goal).toBe("英语学习");
    expect(t2?.kind).toBe("english");
  });

  it("listTracks 按 updatedAt 倒序；updateTrack 忽略 patch.id 并 bump updatedAt", async () => {
    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValue(1000);
    const a = await createTrack({ title: "A", kind: "general" });
    nowSpy.mockReturnValue(3000);
    const b = await createTrack({ title: "B", kind: "general" });
    nowSpy.mockReturnValue(2000);
    const c = await createTrack({ title: "C", kind: "general" });
    expect((await listTracks()).map((t) => t.id)).toEqual([b, c, a]);

    nowSpy.mockReturnValue(5000);
    await updateTrack(a, { title: "A2", goal: "新目标", id: 999 });
    const got = await getTrack(a);
    expect(got?.id).toBe(a); // patch.id 被忽略
    expect(got?.title).toBe("A2");
    expect(got?.goal).toBe("新目标");
    expect(got?.updatedAt).toBe(5000); // bump 到当前时间
    expect((await listTracks()).map((t) => t.id)).toEqual([a, b, c]);
  });

  it("deleteTrack 级联删除其下 words/sessions/propositions/materials", async () => {
    const t1 = await createTrack({ title: "T1", kind: "english" });
    const t2 = await createTrack({ title: "T2", kind: "general" });
    await addWord({ word: "w1", meaning: "m", usage: [{ en: "e" }], trackId: t1 });
    await addWord({ word: "w2", meaning: "m", usage: [{ en: "e" }], trackId: t2 });
    const s1 = await createSession({ goal: "g1", trackId: t1 });
    const s2 = await createSession({ goal: "g2", trackId: t2 });
    await addPropositions([
      { text: "p1", kind: "concept", dependsOn: [], understood: false, trackId: t1 },
      { text: "p2", kind: "concept", dependsOn: [], understood: false, trackId: t2 },
    ]);
    await addMaterial({ trackId: t1, title: "m1", format: "txt", chunks: [{ text: "x" }] });
    await addMaterial({ trackId: t2, title: "m2", format: "pdf", chunks: [{ page: 1, text: "y" }] });

    await deleteTrack(t1);
    expect(await getTrack(t1)).toBeUndefined();
    expect((await listWords()).map((w) => w.word)).toEqual(["w2"]);
    expect((await listSessions()).map((s) => s.id)).toEqual([s2]);
    expect((await listPropositions()).map((p) => p.text)).toEqual(["p2"]);
    expect(await listMaterials(t1)).toHaveLength(0);
    expect(await getSession(s1)).toBeUndefined();

    // t2 及其数据不受影响
    expect(await getTrack(t2)).toBeDefined();
    expect(await listMaterials(t2)).toHaveLength(1);
    expect((await listWords())[0].trackId).toBe(t2);
  });
});

describe("materials", () => {
  it("addMaterial 补 importedAt 默认值；listMaterials 倒序；get/delete 生效", async () => {
    const t = await createTrack({ title: "线性代数", kind: "general" });
    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValue(1000);
    const m1 = await addMaterial({ trackId: t, title: "教材.txt", format: "txt", chunks: [{ text: "第一章" }] });
    nowSpy.mockReturnValue(2000);
    const m2 = await addMaterial({
      trackId: t,
      title: "讲义.md",
      format: "md",
      chunks: [{ page: 2, text: "第二章" }],
      importedAt: 3000,
    });

    const got1 = await getMaterial(m1);
    expect(got1?.title).toBe("教材.txt");
    expect(got1?.importedAt).toBe(1000); // 缺省取当前时间
    expect(got1?.chunks).toEqual([{ text: "第一章" }]);
    expect((await getMaterial(m2))?.importedAt).toBe(3000); // 显式传入不被覆盖

    // importedAt 倒序
    expect((await listMaterials(t)).map((m) => m.id)).toEqual([m2, m1]);

    await deleteMaterial(m2);
    expect(await getMaterial(m2)).toBeUndefined();
    expect((await listMaterials(t)).map((m) => m.id)).toEqual([m1]);
  });
});

describe("审查 P0 回归", () => {
  it("addMaterial 保留章节与剪藏来源（章节导航不能失效）", async () => {
    const id = await addMaterial({
      trackId: 1,
      title: "认知心理学",
      format: "pdf",
      chunks: [{ text: "第一章" }],
      chapters: [{ title: "第一章", startChunk: 0 }],
      sourceUrl: "https://example.com/book",
    });
    const rec = await getMaterial(id);
    expect(rec?.chapters).toEqual([{ title: "第一章", startChunk: 0 }]);
    expect(rec?.sourceUrl).toBe("https://example.com/book");
  });

  it("快照恢复不丢思维模型与笔记", async () => {
    await addModel({ title: "AI 模型两阶段", svg: "<svg viewBox='0 0 10 10'></svg>" });
    await addNote({ text: "重要结论", sourceType: "manual" });
    await createSnapshot();
    // 清库模拟灾难
    await db.models.clear();
    await db.notes.clear();
    // 从快照恢复（与 SettingsPage 同路径）
    const snap = await db.snapshots.orderBy("id").reverse().first();
    const { importData } = await import("../src/store/backup");
    await importData(snap!.data, "replace");
    expect((await db.models.toArray()).map((m) => m.title)).toContain("AI 模型两阶段");
    expect((await db.notes.toArray()).map((n) => n.text)).toContain("重要结论");
  });
});

describe("trackId 过滤", () => {
  it("listWords / findDueWords / findErrorWords / findFavorites 按 track 过滤，不传返回全部", async () => {
    const t1 = await createTrack({ title: "T1", kind: "english" });
    const t2 = await createTrack({ title: "T2", kind: "general" });
    await addWord({ word: "w1", meaning: "m", usage: [{ en: "e" }], trackId: t1, fsrs: fsrsAt(100), status: "learning" });
    await addWord({ word: "w2", meaning: "m", usage: [{ en: "e" }], trackId: t2, fsrs: fsrsAt(100), status: "learning" });
    const w3 = await addWord({ word: "w3", meaning: "m", usage: [{ en: "e" }], trackId: t1 });
    await updateWord(w3, { errorCount: 2, favorite: true });

    expect((await listWords()).map((w) => w.word)).toEqual(["w1", "w2", "w3"]);
    expect((await listWords(t1)).map((w) => w.word)).toEqual(["w1", "w3"]);
    expect((await listWords(t2)).map((w) => w.word)).toEqual(["w2"]);
    // w3 是新词（无 fsrs）：也进智能复习且排最前（R4 新语义）
    expect((await findDueWords(250)).map((w) => w.word)).toEqual(["w3", "w1", "w2"]);
    expect((await findDueWords(250, t1)).map((w) => w.word)).toEqual(["w3", "w1"]);
    expect((await findDueWords(250, t2)).map((w) => w.word)).toEqual(["w2"]);
    expect((await findErrorWords()).map((w) => w.word)).toEqual(["w3"]);
    expect((await findErrorWords(t1)).map((w) => w.word)).toEqual(["w3"]);
    expect(await findErrorWords(t2)).toHaveLength(0);
    expect((await findFavorites()).map((w) => w.word)).toEqual(["w3"]);
    expect((await findFavorites(t1)).map((w) => w.word)).toEqual(["w3"]);
    expect(await findFavorites(t2)).toHaveLength(0);
  });

  it("listSessions / listPropositions 按 track 过滤，不传返回全部", async () => {
    const t1 = await createTrack({ title: "T1", kind: "general" });
    const t2 = await createTrack({ title: "T2", kind: "english" });
    await createSession({ goal: "g1", trackId: t1 });
    const s2 = await createSession({ goal: "g2", trackId: t2 });
    await createSession({ goal: "g3" }); // 无归属

    expect(await listSessions()).toHaveLength(3);
    expect((await listSessions(t1)).map((s) => s.goal)).toEqual(["g1"]);
    expect((await listSessions(t2)).map((s) => s.id)).toEqual([s2]);

    await addPropositions([
      { text: "p1", kind: "concept", dependsOn: [], understood: false, trackId: t1 },
      { text: "p2", kind: "concept", dependsOn: [], understood: false, trackId: t2 },
      { text: "p3", kind: "concept", dependsOn: [], understood: false },
    ]);
    expect((await listPropositions()).map((p) => p.text)).toEqual(["p1", "p2", "p3"]);
    expect((await listPropositions(t1)).map((p) => p.text)).toEqual(["p1"]);
    expect((await listPropositions(t2)).map((p) => p.text)).toEqual(["p2"]);
  });
});

describe("migrateLegacyData", () => {
  it("无 trackId 的旧数据归入「我的学习」/「英语」，且幂等", async () => {
    await db.words.add({
      word: "apple",
      meaning: "苹果",
      usage: [{ en: "an apple" }],
      createdAt: 1,
      status: "learning",
      errorCount: 0,
      favorite: false,
    });
    await db.sessions.put(makeSession("s1", 1));
    await db.propositions.add({ text: "p1", kind: "concept", dependsOn: [], createdAt: 1, understood: false });

    await migrateLegacyData();

    const tracks = await listTracks();
    expect(tracks.map((t) => t.title).sort()).toEqual(["我的学习", "英语"].sort());
    const general = tracks.find((t) => t.title === "我的学习");
    const english = tracks.find((t) => t.title === "英语");
    expect(general?.kind).toBe("general");
    expect(general?.goal).toBe("");
    expect(english?.kind).toBe("english");
    expect(english?.goal).toBe("英语学习");
    expect((await getSession("s1"))?.trackId).toBe(general?.id);
    expect((await listPropositions())[0].trackId).toBe(general?.id);
    expect((await listWords())[0].trackId).toBe(english?.id);

    // 幂等：再跑一遍不重复建 track，也不改既有归属
    await migrateLegacyData();
    expect(await listTracks()).toHaveLength(2);
    expect(await listWords()).toHaveLength(1);
    expect(await listSessions()).toHaveLength(1);
    expect(await listPropositions()).toHaveLength(1);
    expect((await listWords())[0].trackId).toBe(english?.id);
  });

  it("已有 trackId 的行不动；tracks 非空时整段跳过", async () => {
    await db.words.add({
      word: "kept",
      meaning: "保留",
      usage: [{ en: "k" }],
      createdAt: 1,
      status: "learning",
      errorCount: 0,
      favorite: false,
      trackId: 999,
    });
    await db.words.add({
      word: "legacy",
      meaning: "旧",
      usage: [{ en: "l" }],
      createdAt: 1,
      status: "learning",
      errorCount: 0,
      favorite: false,
    });
    await migrateLegacyData();

    const words = await listWords();
    expect(words.find((w) => w.word === "kept")?.trackId).toBe(999); // 已有归属不动
    const english = (await listTracks()).find((t) => t.kind === "english");
    expect(words.find((w) => w.word === "legacy")?.trackId).toBe(english?.id);

    // tracks 非空时跳过迁移
    await db.words.add({
      word: "later",
      meaning: "后来",
      usage: [{ en: "a" }],
      createdAt: 1,
      status: "learning",
      errorCount: 0,
      favorite: false,
    });
    await migrateLegacyData();
    expect((await listTracks()).map((t) => t.title).sort()).toEqual(["我的学习", "英语"].sort());
    expect((await listWords()).find((w) => w.word === "later")?.trackId).toBeUndefined();
  });
});

describe("数据库升级 v1 → v2", () => {
  it("打开 v1 旧库时自动迁移旧数据", async () => {
    await db.delete(); // 删掉当前库，重建一个 v1 结构的旧库
    const legacy = new Dexie("studyup");
    legacy.version(1).stores({
      words: "++id, word, status, favorite, errorCount, createdAt",
      sessions: "id, updatedAt, createdAt",
      propositions: "++id, text, kind, createdAt",
      settings: "key",
      snapshots: "++id, createdAt",
    });
    await legacy.table<WordRecord, number>("words").add({
      word: "old",
      meaning: "旧",
      usage: [{ en: "old word" }],
      createdAt: 1,
      status: "learning",
      errorCount: 0,
      favorite: false,
    });
    await legacy.table<SessionRecord, string>("sessions").add(makeSession("s1", 1));
    await legacy.close();

    await db.open(); // 触发 v1 → v2 upgrade（内部调用 migrateLegacyData）

    const tracks = await db.tracks.toArray();
    expect(tracks.map((t) => t.title).sort()).toEqual(["我的学习", "英语"].sort());
    const general = tracks.find((t) => t.kind === "general");
    const english = tracks.find((t) => t.kind === "english");
    expect((await getSession("s1"))?.trackId).toBe(general?.id);
    expect((await listWords())[0].trackId).toBe(english?.id);
  });
});

describe("backup v2（tracks/materials）", () => {
  it("importData merge：tracks/materials 按键去重并重映射 trackId", async () => {
    // 库内已有同名 track 与同 (title+format) 资料
    const localId = await createTrack({ title: "线性代数", kind: "general", goal: "库内目标" });
    await addMaterial({ trackId: localId, title: "教材.pdf", format: "pdf", chunks: [] });

    const backup: BackupFile = {
      version: 2,
      exportedAt: 10,
      words: [
        {
          id: 900,
          word: "apple",
          meaning: "苹果",
          usage: [{ en: "a" }],
          createdAt: 1,
          status: "learning",
          errorCount: 0,
          favorite: false,
          trackId: 78,
        },
      ],
      sessions: [{ ...makeSession("s1", 1, "会话1"), trackId: 77 }],
      propositions: [{ id: 900, text: "p1", kind: "concept", dependsOn: [], createdAt: 1, understood: false, trackId: 77 }],
      settings: [],
      tracks: [
        { id: 77, title: "线性代数", kind: "general", goal: "备份目标", createdAt: 1, updatedAt: 1 }, // (title+kind) 已存在
        { id: 78, title: "英语", kind: "english", goal: "英语学习", createdAt: 1, updatedAt: 1 }, // 新增
      ],
      materials: [
        { id: 501, trackId: 77, title: "教材.pdf", format: "pdf", chunks: [], importedAt: 2 }, // (title+format) 已存在
        { id: 502, trackId: 78, title: "单词本.txt", format: "txt", chunks: [{ text: "a" }], importedAt: 3 },
      ],
    };
    await importData(JSON.stringify(backup), "merge");

    // tracks 去重：只新增「英语」
    const tracks = await listTracks();
    expect(tracks.map((t) => t.title).sort()).toEqual(["英语", "线性代数"].sort());
    const localEnglish = tracks.find((t) => t.title === "英语");
    expect(localEnglish?.kind).toBe("english");

    // trackId 重映射：备份 77 → 库内线性代数；备份 78 → 新增的英语
    expect((await getSession("s1"))?.trackId).toBe(localId);
    expect((await listPropositions())[0].trackId).toBe(localId);
    expect((await listWords())[0].trackId).toBe(localEnglish?.id);

    // materials 去重 + 重映射：已存在的不动，新增的归入英语
    const all = await db.materials.toArray();
    expect(all.map((m) => m.title).sort()).toEqual(["单词本.txt", "教材.pdf"]);
    expect(all.find((m) => m.title === "单词本.txt")?.trackId).toBe(localEnglish?.id);
    expect(all.find((m) => m.title === "教材.pdf")?.trackId).toBe(localId); // 既有记录保留
  });

  it("importData 接受 v1 备份（tracks/materials 视为空数组）", async () => {
    const v1: unknown = {
      version: 1,
      exportedAt: 1,
      words: [
        {
          id: 1,
          word: "apple",
          meaning: "苹果",
          usage: [{ en: "a" }],
          createdAt: 1,
          status: "learning",
          errorCount: 0,
          favorite: false,
        },
      ],
      sessions: [],
      propositions: [],
      settings: [],
    };
    expect(validateBackup(v1)).toBe(true);
    await importData(JSON.stringify(v1), "replace");
    expect((await listWords()).map((w) => w.word)).toEqual(["apple"]);
    expect((await listWords())[0].trackId).toBeUndefined();
    expect(await listTracks()).toHaveLength(0);
  });
});
