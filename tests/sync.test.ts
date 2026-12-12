// @vitest-environment jsdom
// 服务器同步（WebDAV）测试：mock fetch + fake-indexeddb，覆盖客户端、
// 配置持久化、空库保护、自动上传防抖、启动拉回与回声防护。
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  authHeader,
  downloadSnapshot,
  normalizeDavUrl,
  snapshotUrl,
  testConnection,
  uploadSnapshot,
  SNAPSHOT_FILE,
  type WebDavConfig,
} from "../src/sync/webdav";
import {
  getSyncStatus,
  loadSyncSettings,
  markDirty,
  pullFromServer,
  pushToServer,
  saveSyncSettings,
  startAutoSync,
  type SyncSettings,
} from "../src/sync/sync";
import { addWord, createTrack, db, listWords } from "../src/store/db";

const cfg: WebDavConfig = { url: "https://dav.example.com/studyup/", username: "u", password: "p" };

function res(status: number, body = ""): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
  } as unknown as Response;
}

/** 简单路由 mock：按「方法+地址」给响应 */
function mockFetch(routes: Array<{ match: (url: string, init?: RequestInit) => boolean; response: () => Response }>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const route = routes.find((r) => r.match(url, init));
    if (!route) return res(404);
    return route.response();
  });
}

beforeEach(async () => {
  localStorage.clear();
  vi.unstubAllGlobals();
  await db.tables.reduce(async (prev, t) => {
    await prev;
    await t.clear();
  }, Promise.resolve());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("webdav 客户端", () => {
  it("normalizeDavUrl 去空白并补结尾斜杠", () => {
    expect(normalizeDavUrl(" https://x/dav ")).toBe("https://x/dav/");
    expect(normalizeDavUrl("https://x/dav/")).toBe("https://x/dav/");
  });

  it("authHeader 是 Basic + base64(user:pass)", () => {
    expect(authHeader("u", "p")).toBe(`Basic ${btoa("u:p")}`);
  });

  it("snapshotUrl 拼出固定文件名", () => {
    expect(snapshotUrl(cfg)).toBe("https://dav.example.com/studyup/" + SNAPSHOT_FILE);
  });

  it("testConnection：PROPFIND 207 视为通", async () => {
    const f = mockFetch([{ match: (_u, i) => i?.method === "PROPFIND", response: () => res(207) }]);
    vi.stubGlobal("fetch", f);
    await expect(testConnection(cfg)).resolves.toBeUndefined();
  });

  it("testConnection：401/403/网络错误给出人话", async () => {
    vi.stubGlobal("fetch", mockFetch([{ match: () => true, response: () => res(401) }]));
    await expect(testConnection(cfg)).rejects.toThrow("认证失败：用户名或密码不对");

    vi.stubGlobal("fetch", mockFetch([{ match: () => true, response: () => res(403) }]));
    await expect(testConnection(cfg)).rejects.toThrow("没有权限");

    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    await expect(testConnection(cfg)).rejects.toThrow("无法连接服务器");
  });

  it("uploadSnapshot PUT 带认证头与正文；downloadSnapshot GET 404 返回 null", async () => {
    const f = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method).toBe("PUT");
      expect((init?.headers as Record<string, string>).Authorization).toBe(authHeader("u", "p"));
      expect(init?.body).toBe("{\"a\":1}");
      return res(201);
    });
    vi.stubGlobal("fetch", f);
    await uploadSnapshot(cfg, '{"a":1}');
    expect(f).toHaveBeenCalledTimes(1);

    vi.stubGlobal("fetch", mockFetch([{ match: () => true, response: () => res(404) }]));
    await expect(downloadSnapshot(cfg)).resolves.toBeNull();

    vi.stubGlobal("fetch", mockFetch([
      { match: (u) => u.endsWith(SNAPSHOT_FILE), response: () => res(200, "{\"v\":2}") },
    ]));
    await expect(downloadSnapshot(cfg)).resolves.toBe("{\"v\":2}");
  });
});

describe("同步配置", () => {
  it("存取往返；损坏 JSON 返回 null；清除后为空", () => {
    const s: SyncSettings = { ...cfg, autoSync: true };
    saveSyncSettings(s);
    expect(loadSyncSettings()).toEqual(s);
    saveSyncSettings(null);
    expect(loadSyncSettings()).toBeNull();
    localStorage.setItem("studyup-sync", "{broken");
    expect(loadSyncSettings()).toBeNull();
  });
});

describe("上传（pushToServer）", () => {
  it("空库保护：本地没数据时不上传", async () => {
    saveSyncSettings({ ...cfg, autoSync: false });
    const f = vi.fn(async () => res(201));
    vi.stubGlobal("fetch", f);
    const r = await pushToServer();
    expect(r.uploaded).toBe(false);
    expect(f).not.toHaveBeenCalled();
    expect(getSyncStatus().message).toContain("跳过上传");
  });

  it("有数据时上传脱敏快照并把水位标干净", async () => {
    saveSyncSettings({ ...cfg, autoSync: false });
    await createTrack({ title: "线性代数", kind: "general" });
    const f = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      const body = String(init?.body);
      expect(body).toContain("线性代数");
      expect(body).not.toContain("sk-"); // 密钥不上服务器
      return res(201);
    });
    vi.stubGlobal("fetch", f);
    const r = await pushToServer();
    expect(r.uploaded).toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
    const mark = JSON.parse(localStorage.getItem("studyup-sync-mark") ?? "{}") as { dirtyAfter?: boolean };
    expect(mark.dirtyAfter).toBe(false);
  });
});

describe("拉回（pullFromServer/startAutoSync）", () => {
  it("服务器没有备份时 restored=false", async () => {
    saveSyncSettings({ ...cfg, autoSync: false });
    vi.stubGlobal("fetch", mockFetch([{ match: () => true, response: () => res(404) }]));
    await expect(pullFromServer()).resolves.toEqual({ restored: false });
  });

  it("拉回合并进本地，且回声不打脏标记", async () => {
    saveSyncSettings({ ...cfg, autoSync: false });
    const backup = JSON.stringify({
      version: 2,
      exportedAt: Date.now(),
      words: [],
      sessions: [],
      propositions: [],
      settings: [],
      tracks: [{ title: "微积分", kind: "general", goal: "", createdAt: 1, updatedAt: 1 }],
      materials: [],
      models: [],
      notes: [],
    });
    vi.stubGlobal("fetch", mockFetch([{ match: () => true, response: () => res(200, backup) }]));
    const r = await pullFromServer();
    expect(r.restored).toBe(true);
    expect((await db.tracks.toArray()).map((t) => t.title)).toContain("微积分");
    // 恢复过程中的写入不打脏标记（防回声再上传）
    const mark = JSON.parse(localStorage.getItem("studyup-sync-mark") ?? "{}") as { dirtyAfter?: boolean };
    expect(mark.dirtyAfter).toBe(false);
  });

  it("启动：未配置时不动网络", async () => {
    const f = vi.fn(async () => res(200));
    vi.stubGlobal("fetch", f);
    await startAutoSync();
    expect(f).not.toHaveBeenCalled();
  });

  it("启动：新设备（本地空）自动拉回远端数据", async () => {
    saveSyncSettings({ ...cfg, autoSync: true });
    const backup = JSON.stringify({
      version: 2,
      exportedAt: Date.now(),
      words: [],
      sessions: [],
      propositions: [],
      settings: [],
      tracks: [{ title: "英语", kind: "english", goal: "", createdAt: 1, updatedAt: 1 }],
      materials: [],
      models: [],
      notes: [],
    });
    vi.stubGlobal("fetch", mockFetch([{ match: () => true, response: () => res(200, backup) }]));
    await startAutoSync();
    expect((await db.tracks.toArray()).map((t) => t.title)).toContain("英语");
  });

  it("启动：本地有改动则本地优先上传，不拉回", async () => {
    saveSyncSettings({ ...cfg, autoSync: true });
    await createTrack({ title: "本地课", kind: "general" });
    const backup = JSON.stringify({
      version: 2,
      exportedAt: Date.now() + 99999,
      words: [],
      sessions: [],
      propositions: [],
      settings: [],
      tracks: [{ title: "远端课", kind: "general", goal: "", createdAt: 1, updatedAt: 1 }],
      materials: [],
      models: [],
      notes: [],
    });
    const f = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "PUT" ? res(201) : res(200, backup),
    );
    vi.stubGlobal("fetch", f);
    await startAutoSync();
    const titles = (await db.tracks.toArray()).map((t) => t.title);
    expect(titles).toContain("本地课");
    expect(titles).not.toContain("远端课");
    const puts = f.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "PUT");
    expect(puts.length).toBeGreaterThan(0);
  });
});

describe("自动上传防抖", () => {
  it("数据变更后 30 秒自动上传；关闭自动同步则不传", async () => {
    saveSyncSettings({ ...cfg, autoSync: true });
    await createTrack({ title: "防抖课", kind: "general" });
    const f = vi.fn(async () => res(201));
    vi.stubGlobal("fetch", f);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      markDirty();
      await vi.advanceTimersByTimeAsync(29_000);
      expect(f).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1_500);
      await vi.waitFor(() => expect(f).toHaveBeenCalled());
    } finally {
      vi.useRealTimers();
    }

    // 关闭自动同步：脏了也不传
    vi.unstubAllGlobals();
    saveSyncSettings({ ...cfg, autoSync: false });
    const g = vi.fn(async () => res(201));
    vi.stubGlobal("fetch", g);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      markDirty();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(g).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("addWord 走同步钩子", () => {
  it("写词会打脏标记（30 秒后自动上传）", async () => {
    saveSyncSettings({ ...cfg, autoSync: true });
    await startAutoSync(); // 装钩子
    const f = vi.fn(async () => res(201));
    vi.stubGlobal("fetch", f);
    await addWord({ word: "algebra", meaning: "代数", usage: [{ en: "Algebra is fun." }] });
    expect((await listWords()).map((w) => w.word)).toContain("algebra");
    const mark = JSON.parse(localStorage.getItem("studyup-sync-mark") ?? "{}") as { dirtyAfter?: boolean };
    expect(mark.dirtyAfter).toBe(true);
  });
});
