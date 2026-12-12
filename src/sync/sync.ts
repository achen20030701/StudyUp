// 服务器同步引擎：把本地数据快照自动同步到自己的 WebDAV 目录。
// 配置存在 localStorage（设备本地），不进备份文件——换设备要配一次，
// 但也不会把 WebDAV 密码随备份/快照泄漏出去。
//
// 自动同步策略（保守、可预期）：
//   · 本地数据变更 → 防抖 30 秒后自动上传（快照脱敏：API 密钥不上服务器）。
//   · 启动时：本地干净且远端更新 → 自动合并拉回（merge，不覆盖本地已有数据）；
//     本地有改动 → 上传本地（本地优先）；本地为空 → 拉回远端（新设备恢复）。
//   · 本地数据库是空的时候绝不上传，避免空快照覆盖服务器上的好数据。

import { exportData, importData, validateBackup } from "../store/backup";
import { db } from "../store/db";
import {
  downloadSnapshot,
  testConnection,
  uploadSnapshot,
  type WebDavConfig,
} from "./webdav";

/** 同步配置（WebDAV + 自动开关） */
export interface SyncSettings extends WebDavConfig {
  /** 自动同步：数据变更自动上传；启动时按策略自动拉回 */
  autoSync: boolean;
}

const CONFIG_KEY = "studyup-sync"; // 同步配置（设备本地，永不进备份）
const MARK_KEY = "studyup-sync-mark"; // 同步水位

/** 同步水位：上次成功同步的时间，以及之后本地有没有改过 */
interface SyncMark {
  syncedAt: number;
  dirtyAfter: boolean;
}

/** 同步状态（供设置页显示） */
export interface SyncStatus {
  state: "idle" | "syncing" | "error";
  /** 上次成功同步时间（无则 null） */
  lastSyncAt: number | null;
  message: string | null;
}

/* ---------------- 配置持久化（localStorage） ---------------- */

export function loadSyncSettings(): SyncSettings | null {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<SyncSettings>;
    if (typeof d.url !== "string" || !d.url.trim()) return null;
    return {
      url: d.url,
      username: typeof d.username === "string" ? d.username : "",
      password: typeof d.password === "string" ? d.password : "",
      autoSync: d.autoSync === true,
    };
  } catch {
    return null;
  }
}

export function saveSyncSettings(s: SyncSettings | null): void {
  if (s) {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(s));
  } else {
    localStorage.removeItem(CONFIG_KEY);
  }
}

function loadMark(): SyncMark {
  try {
    const raw = localStorage.getItem(MARK_KEY);
    if (!raw) return { syncedAt: 0, dirtyAfter: true }; // 没水位时按「本地有改动」处理（本地优先）
    const m = JSON.parse(raw) as Partial<SyncMark>;
    return {
      syncedAt: typeof m.syncedAt === "number" ? m.syncedAt : 0,
      dirtyAfter: m.dirtyAfter !== false,
    };
  } catch {
    return { syncedAt: 0, dirtyAfter: true };
  }
}

function saveMark(m: SyncMark): SyncMark {
  localStorage.setItem(MARK_KEY, JSON.stringify(m));
  return m;
}

/* ---------------- 状态事件 ---------------- */

let status: SyncStatus = { state: "idle", lastSyncAt: loadMark().syncedAt || null, message: null };
const listeners = new Set<(s: SyncStatus) => void>();

export function getSyncStatus(): SyncStatus {
  return status;
}

/** 订阅状态变化；返回取消订阅函数 */
export function onSyncStatus(fn: (s: SyncStatus) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function setStatus(patch: Partial<SyncStatus>): void {
  status = { ...status, ...patch };
  for (const fn of listeners) fn(status);
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/* ---------------- 变更监听 + 防抖上传 ---------------- */

const AUTO_DEBOUNCE_MS = 30_000;
let hooksInstalled = false;
let suppress = false; // 程序化导入（拉回恢复）期间不打脏标记，避免回声上传
let timer: ReturnType<typeof setTimeout> | null = null;

/** 打脏标记：数据变了，安排自动上传 */
export function markDirty(): void {
  if (suppress) return;
  saveMark({ ...loadMark(), dirtyAfter: true });
  scheduleAutoUpload();
}

/** 给数据表挂 Dexie 钩子（幂等）。表不可用（如测试 mock 了 db）时静默跳过，不影响主流程 */
export function installChangeHooks(): void {
  if (hooksInstalled) return;
  hooksInstalled = true;
  try {
    const tables = [
      db.words,
      db.sessions,
      db.propositions,
      db.settings,
      db.tracks,
      db.materials,
      db.models,
      db.notes,
    ];
    for (const t of tables) {
      t.hook("creating", () => markDirty());
      t.hook("updating", () => markDirty());
      t.hook("deleting", () => markDirty());
    }
  } catch {
    /* 钩子装不上不阻塞功能：手动「立即同步」仍可用 */
  }
}

function scheduleAutoUpload(): void {
  const s = loadSyncSettings();
  if (!s?.autoSync) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void pushToServer().catch(() => {
      /* 失败已进状态，下一次变更重试 */
    });
  }, AUTO_DEBOUNCE_MS);
}

/* ---------------- 核心操作 ---------------- */

/** 本地是否有数据（空库保护：绝不拿空快照覆盖服务器） */
async function localHasData(): Promise<boolean> {
  const counts = await Promise.all([
    db.tracks.count(),
    db.words.count(),
    db.sessions.count(),
    db.propositions.count(),
    db.materials.count(),
    db.notes.count(),
  ]);
  return counts.some((c) => c > 0);
}

/** 立即上传快照到服务器（自动/手动共用）。uploaded=false 表示空库保护跳过 */
export async function pushToServer(): Promise<{ uploaded: boolean }> {
  const s = loadSyncSettings();
  if (!s) throw new Error("还没有配置服务器同步");
  setStatus({ state: "syncing", message: null });
  try {
    if (!(await localHasData())) {
      setStatus({ state: "idle", message: "本地还没有学习数据，跳过上传（避免覆盖服务器上的备份）。" });
      return { uploaded: false };
    }
    const json = await exportData(); // 脱敏：API 密钥不上服务器
    await uploadSnapshot(s, json);
    const m = saveMark({ syncedAt: Date.now(), dirtyAfter: false });
    setStatus({ state: "idle", lastSyncAt: m.syncedAt, message: "已同步到服务器。" });
    return { uploaded: true };
  } catch (e) {
    setStatus({ state: "error", message: errText(e) });
    throw e;
  }
}

/**
 * 从服务器拉回并合并（保守：merge 不覆盖本地已有数据）。
 * 服务器上没有快照时返回 { restored: false }。
 */
export async function pullFromServer(): Promise<{ restored: boolean }> {
  const s = loadSyncSettings();
  if (!s) throw new Error("还没有配置服务器同步");
  setStatus({ state: "syncing", message: null });
  try {
    const json = await downloadSnapshot(s);
    if (!json) {
      setStatus({ state: "idle", message: "服务器上还没有备份。" });
      return { restored: false };
    }
    const parsed: unknown = JSON.parse(json);
    if (!validateBackup(parsed)) throw new Error("服务器上的备份格式不正确");
    suppress = true;
    try {
      await importData(json, "merge");
    } finally {
      suppress = false;
    }
    const m = saveMark({ syncedAt: Date.now(), dirtyAfter: false });
    setStatus({ state: "idle", lastSyncAt: m.syncedAt, message: "已从服务器合并恢复。" });
    return { restored: true };
  } catch (e) {
    setStatus({ state: "error", message: errText(e) });
    throw e;
  }
}

/** 应用启动调用：装钩子 + 按策略自动同步一次 */
export async function startAutoSync(): Promise<void> {
  installChangeHooks();
  const s = loadSyncSettings();
  if (!s?.autoSync) return;
  try {
    const json = await downloadSnapshot(s);
    const mark = loadMark();
    if (!json) {
      // 服务器还没有数据：本地有数据就传上去
      if (mark.dirtyAfter && (await localHasData())) await pushToServer();
      return;
    }
    const parsed: unknown = JSON.parse(json);
    const remoteAt =
      validateBackup(parsed) && typeof (parsed as { exportedAt?: number }).exportedAt === "number"
        ? (parsed as { exportedAt: number }).exportedAt
        : 0;
    const empty = !(await localHasData());
    if (empty) {
      // 新设备：直接拉回整份数据
      suppress = true;
      try {
        if (validateBackup(parsed)) await importData(json, "merge");
      } finally {
        suppress = false;
      }
      saveMark({ syncedAt: Date.now(), dirtyAfter: false });
      setStatus({ state: "idle", lastSyncAt: Date.now(), message: "已从服务器恢复数据。" });
    } else if (mark.dirtyAfter) {
      // 本地有改动：本地优先上传
      await pushToServer();
    } else if (remoteAt > mark.syncedAt) {
      // 本地干净、远端更新：合并拉回
      suppress = true;
      try {
        if (validateBackup(parsed)) await importData(json, "merge");
      } finally {
        suppress = false;
      }
      saveMark({ syncedAt: Date.now(), dirtyAfter: false });
      setStatus({ state: "idle", lastSyncAt: Date.now(), message: "已合并服务器上的最新数据。" });
    }
  } catch (e) {
    // 启动同步失败不打扰使用，错误进状态栏
    setStatus({ state: "error", message: errText(e) });
  }
}

/** 测试连接并保存配置（设置页「测试并保存」） */
export async function saveAndTest(cfg: SyncSettings): Promise<void> {
  await testConnection(cfg);
  saveSyncSettings(cfg);
}
