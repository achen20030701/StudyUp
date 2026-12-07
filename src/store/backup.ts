// 备份导出/导入：把本地数据库序列化为 JSON 文件，或从 JSON 恢复。
// 与 db.ts 配套使用，供 UI 的「导出备份 / 导入备份」调用。

import {
  db,
  type WordRecord,
  type SessionRecord,
  type PropositionRecord,
  type SettingRecord,
  type TrackRecord,
  type MaterialRecord,
  type ModelRecord,
  type NoteRecord,
} from "./db";

// 备份文件格式（version 固定为 2，六类数据全量导出；v1 备份没有 tracks/materials，视为空数组）
export interface BackupFile {
  version: 2;
  exportedAt: number;
  words: WordRecord[];
  sessions: SessionRecord[];
  propositions: PropositionRecord[];
  settings: SettingRecord[];
  tracks: TrackRecord[];
  materials: MaterialRecord[];
  /** 思维模型收藏（旧备份没有，可选） */
  models?: ModelRecord[];
  /** 笔记/划线（旧备份没有，可选） */
  notes?: NoteRecord[];
}

/** 课程包：单个学习内容的全量导出（D7 分享/迁移用） */
export interface CoursePack {
  kind: "course-pack";
  version: 1;
  exportedAt: number;
  track: TrackRecord;
  materials: MaterialRecord[];
  words: WordRecord[];
  sessions: SessionRecord[];
  propositions: PropositionRecord[];
  notes: NoteRecord[];
}

// 结构不合法时统一抛出的错误文案
const FORMAT_ERROR = "备份文件格式不正确";

// word 归一化（与 db.ts 一致：去首尾空格 + 小写）
function normalizeWord(word: string): string {
  return word.trim().toLowerCase();
}

// knowledge point text 归一化（与 db.ts 一致：去首尾空格）
function normalizeText(text: string): string {
  return text.trim();
}

// 去掉自增主键，导入时让数据库重新分配
function withoutWordId(w: WordRecord): WordRecord {
  const copy: WordRecord = { ...w };
  delete copy.id;
  return copy;
}

function withoutPropositionId(p: PropositionRecord): PropositionRecord {
  const copy: PropositionRecord = { ...p };
  delete copy.id;
  return copy;
}

function withoutTrackId(t: TrackRecord): TrackRecord {
  const copy: TrackRecord = { ...t };
  delete copy.id;
  return copy;
}

function withoutMaterialId(m: MaterialRecord): MaterialRecord {
  const copy: MaterialRecord = { ...m };
  delete copy.id;
  return copy;
}

// trackId 重映射：按「备份 track (title+kind) → 库内 track 新 id」映射；未匹配则保留原值
function remapTrackId(trackId: number | undefined, idMap: Map<number, number>): number | undefined {
  return trackId === undefined ? undefined : (idMap.get(trackId) ?? trackId);
}

// 结构校验：接受 version 1 与 2（v1 视 tracks/materials 为空数组）。导出供 UI 预检用户上传的文件
export function validateBackup(data: unknown): data is BackupFile {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return false;
  const d = data as Record<string, unknown>;
  if (d.version !== 1 && d.version !== 2) return false;
  if (
    !Array.isArray(d.words) ||
    !Array.isArray(d.sessions) ||
    !Array.isArray(d.propositions) ||
    !Array.isArray(d.settings)
  ) {
    return false;
  }
  // v2 必须带 tracks/materials；v1 视为空数组
  return d.version === 1 || (Array.isArray(d.tracks) && Array.isArray(d.materials));
}

// 导出全部数据为 JSON 字符串（version 2，六类数据全导出）。
// 默认**脱敏**：模型服务/搜索的 API Key 不进备份文件（分享备份不泄密）；
// 传 includeSecrets: true 才携带密钥（用于本机完整迁移）。
export async function exportData(opts: { includeSecrets?: boolean } = {}): Promise<string> {
  const includeSecrets = opts.includeSecrets === true;
  const settings = await db.settings.toArray();
  const payload: BackupFile = {
    version: 2,
    exportedAt: Date.now(),
    words: await db.words.toArray(),
    sessions: await db.sessions.toArray(),
    propositions: await db.propositions.toArray(),
    settings: includeSecrets ? settings : settings.map(redactSetting),
    tracks: await db.tracks.toArray(),
    materials: await db.materials.toArray(),
    models: await db.models.toArray(),
    notes: await db.notes.toArray(),
  };
  return JSON.stringify(payload);
}

/** 脱敏设置项：对象里的 apiKey 一律抹掉 */
function redactSetting(s: SettingRecord): SettingRecord {
  if (s.value != null && typeof s.value === "object" && !Array.isArray(s.value)) {
    const v = s.value as Record<string, unknown>;
    if (typeof v.apiKey === "string" && v.apiKey.length > 0) {
      return { key: s.key, value: { ...v, apiKey: "" } };
    }
  }
  return s;
}

// 导入备份：
//   replace —— 清空六张表后全量写入（保留备份里的主键）
//   merge   —— 按去重键合并（words 按 word、propositions 按 text、sessions 按 id、settings 按 key、
//              tracks 按 title+kind、materials 按 title+format），保留已存在记录；
//              导入行的 trackId 按「备份 track (title+kind) → 库内 track 新 id」重映射后再写入
export async function importData(json: string, mode: "replace" | "merge"): Promise<void> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error(FORMAT_ERROR);
  }
  if (!validateBackup(parsed)) throw new Error(FORMAT_ERROR);
  const backup = parsed;
  // v1 备份没有 tracks/materials/models/notes，视为空数组
  const tracks = backup.tracks ?? [];
  const materials = backup.materials ?? [];
  const models = backup.models ?? [];
  const notes = backup.notes ?? [];

  if (mode === "replace") {
    await db.transaction(
      "rw",
      [db.words, db.sessions, db.propositions, db.settings, db.tracks, db.materials, db.models, db.notes],
      async () => {
        await db.words.clear();
        await db.sessions.clear();
        await db.propositions.clear();
        await db.settings.clear();
        await db.tracks.clear();
        await db.materials.clear();
        await db.models.clear();
        await db.notes.clear();
        await db.words.bulkAdd(backup.words);
        await db.sessions.bulkAdd(backup.sessions);
        await db.propositions.bulkAdd(backup.propositions);
        await db.settings.bulkAdd(backup.settings);
        await db.tracks.bulkAdd(tracks);
        await db.materials.bulkAdd(materials);
        await db.models.bulkAdd(models);
        await db.notes.bulkAdd(notes);
      },
    );
    return;
  }

  await db.transaction("rw", [db.words, db.sessions, db.propositions, db.settings, db.tracks, db.materials, db.models, db.notes], async () => {
    // tracks：按 (title+kind) 去重，保留已存在记录；记录「备份主键 → 库内主键」映射供 trackId 重映射
    const trackKey = (t: TrackRecord): string => `${t.title}\u0000${t.kind}`;
    const keyToId = new Map<string, number>();
    for (const t of await db.tracks.toArray()) {
      if (t.id !== undefined) keyToId.set(trackKey(t), t.id);
    }
    const idMap = new Map<number, number>();
    for (const t of tracks) {
      const key = trackKey(t);
      let targetId = keyToId.get(key);
      if (targetId === undefined) {
        targetId = await db.tracks.add(withoutTrackId(t));
        keyToId.set(key, targetId);
      }
      if (t.id !== undefined) idMap.set(t.id, targetId);
    }

    // words：按 (word + trackId) 去重（同一词可分属不同学习内容），保留已存在记录
    const wordKeys = new Set(
      (await db.words.toArray()).map((w) => `${normalizeWord(w.word)}\u0000${w.trackId ?? ""}`),
    );
    const wordAdds: WordRecord[] = [];
    for (const w of backup.words) {
      const rec = withoutWordId(w);
      rec.word = normalizeWord(w.word);
      rec.trackId = remapTrackId(w.trackId, idMap);
      const key = `${rec.word}\u0000${rec.trackId ?? ""}`;
      if (wordKeys.has(key)) continue;
      wordKeys.add(key);
      wordAdds.push(rec);
    }
    await db.words.bulkAdd(wordAdds);

    // sessions：按 id 去重，保留已存在记录
    const sessionIds = new Set((await db.sessions.toArray()).map((s) => s.id));
    const sessionAdds: SessionRecord[] = [];
    for (const s of backup.sessions) {
      if (sessionIds.has(s.id)) continue;
      sessionIds.add(s.id);
      const rec: SessionRecord = { ...s };
      rec.trackId = remapTrackId(s.trackId, idMap);
      sessionAdds.push(rec);
    }
    await db.sessions.bulkAdd(sessionAdds);

    // propositions：按 text 归一 trim 去重，保留已存在记录
    const propTexts = new Set((await db.propositions.toArray()).map((p) => normalizeText(p.text)));
    const propAdds: PropositionRecord[] = [];
    for (const p of backup.propositions) {
      const text = normalizeText(p.text);
      if (propTexts.has(text)) continue;
      propTexts.add(text);
      const rec = withoutPropositionId(p);
      rec.text = text;
      rec.trackId = remapTrackId(p.trackId, idMap);
      propAdds.push(rec);
    }
    await db.propositions.bulkAdd(propAdds);

    // materials：按 (title+format+trackId) 去重（跨科目同名资料不误合并），保留已存在记录
    const materialKeys = new Set(
      (await db.materials.toArray()).map((m) => `${m.title}\u0000${m.format}\u0000${m.trackId ?? ""}`),
    );
    const materialAdds: MaterialRecord[] = [];
    for (const m of materials) {
      const rec = withoutMaterialId(m);
      rec.trackId = remapTrackId(m.trackId, idMap) ?? m.trackId;
      const key = `${rec.title}\u0000${rec.format}\u0000${rec.trackId ?? ""}`;
      if (materialKeys.has(key)) continue;
      materialKeys.add(key);
      materialAdds.push(rec);
    }
    await db.materials.bulkAdd(materialAdds);

    // models（思维模型）：按 title 去重，保留已存在记录
    const modelKeys = new Set((await db.models.toArray()).map((m) => m.title));
    const modelAdds: ModelRecord[] = [];
    for (const m of models) {
      if (modelKeys.has(m.title)) continue;
      modelKeys.add(m.title);
      const rec: ModelRecord = { ...m };
      delete rec.id;
      modelAdds.push(rec);
    }
    await db.models.bulkAdd(modelAdds);

    // notes：按 (text+anchor) 去重，保留已存在记录
    const noteKeys = new Set((await db.notes.toArray()).map((n) => `${n.text}\u0000${n.anchor ?? ""}`));
    const noteAdds: NoteRecord[] = [];
    for (const n of notes) {
      const key = `${n.text}\u0000${n.anchor ?? ""}`;
      if (noteKeys.has(key)) continue;
      noteKeys.add(key);
      const rec: NoteRecord = { ...n };
      delete rec.id;
      noteAdds.push(rec);
    }
    await db.notes.bulkAdd(noteAdds);

    // settings：按 key 去重，保留已存在记录
    const settingKeys = new Set((await db.settings.toArray()).map((s) => s.key));
    const settingAdds: SettingRecord[] = [];
    for (const s of backup.settings) {
      if (settingKeys.has(s.key)) continue;
      settingKeys.add(s.key);
      settingAdds.push(s);
    }
    await db.settings.bulkAdd(settingAdds);
  });
}

/* ---------------- 课程包（D7：单个学习内容整包分享/迁移） ---------------- */

/** 导出某个学习内容的整包 JSON（含资料/词/会话/知识点/笔记） */
export async function exportTrack(trackId: number): Promise<string> {
  const track = await db.tracks.get(trackId);
  if (!track) throw new Error("找不到这个学习内容");
  const pack: CoursePack = {
    kind: "course-pack",
    version: 1,
    exportedAt: Date.now(),
    track,
    materials: (await db.materials.toArray()).filter((m) => m.trackId === trackId),
    words: (await db.words.toArray()).filter((w) => w.trackId === trackId),
    sessions: (await db.sessions.toArray()).filter((s) => s.trackId === trackId),
    propositions: (await db.propositions.toArray()).filter((p) => p.trackId === trackId),
    notes: (await db.notes.toArray()).filter((n) => n.trackId === trackId),
  };
  return JSON.stringify(pack);
}

/**
 * 导入课程包：新建学习内容并整体迁入（原 id 全部重映射）。
 * 同名同类型的学习内容已存在时，在标题后缀「(导入)」避免混淆。
 */
export async function importTrack(json: string): Promise<number> {
  let pack: CoursePack;
  try {
    pack = JSON.parse(json) as CoursePack;
  } catch {
    throw new Error("课程包格式不正确");
  }
  if (pack?.kind !== "course-pack" || pack.version !== 1 || !pack.track?.title) {
    throw new Error("课程包格式不正确");
  }
  return db.transaction(
    "rw",
    [db.tracks, db.materials, db.words, db.sessions, db.propositions, db.notes],
    async () => {
      const newTrackId = await db.tracks.add({
        title: pack.track.title,
        kind: pack.track.kind,
        goal: pack.track.goal ?? "",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      // 会话 id 保留（课程包内自包含，冲突时改后缀）
      for (const s of pack.sessions ?? []) {
        const exists = await db.sessions.get(s.id);
        await db.sessions.put({ ...s, trackId: newTrackId, id: exists ? `${s.id}-imported` : s.id });
      }
      for (const m of pack.materials ?? []) {
        const rec: MaterialRecord = { ...m };
        delete rec.id;
        rec.trackId = newTrackId;
        await db.materials.add(rec);
      }
      for (const w of pack.words ?? []) {
        const rec: WordRecord = { ...w };
        delete rec.id;
        rec.trackId = newTrackId;
        await db.words.add(rec);
      }
      for (const p of pack.propositions ?? []) {
        const rec: PropositionRecord = { ...p };
        delete rec.id;
        rec.trackId = newTrackId;
        await db.propositions.add(rec);
      }
      for (const n of pack.notes ?? []) {
        const rec: NoteRecord = { ...n };
        delete rec.id;
        rec.trackId = newTrackId;
        await db.notes.add(rec);
      }
      return newTrackId;
    },
  );
}
