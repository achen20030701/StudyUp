/**
 * 设置页：模型端点管理 + 本地数据备份/恢复。
 * 「学习手帐」（方案 B）书卷化：分节 kicker「模　型 / 观　感 / 存　档 / 数　据」，
 * 点线字段行（.rule-dot + .field-line），危险操作用陶土红，导出/导入/快照按钮胶囊化。
 * 安全逻辑（脱敏导出、二次确认、自动快照、快照恢复）零改动。
 */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AiError, normalizeBaseUrl, testConnection } from "../ai/client";
import type { SearchConfig } from "../ai/search";
import type { ProviderConfig } from "../ai/types";
import { useConfig } from "../config-context";
import { CUSTOM_PRESET_ID, PROVIDER_PRESETS, findPreset } from "../providers";
import { exportData, importData } from "../store/backup";
import { useTheme, type Theme } from "../hooks/useTheme";
import {
  createSnapshot,
  db,
  getSetting,
  listSnapshots,
  setSetting,
  type SnapshotSummary,
} from "../store/db";
import {
  getSyncStatus,
  loadSyncSettings,
  onSyncStatus,
  pullFromServer,
  pushToServer,
  saveAndTest,
  saveSyncSettings,
  type SyncStatus,
} from "../sync/sync";

// 用量统计（设置 key "usage"）：只负责显示，不参与计费
interface UsageStats {
  turns: number;
  inputChars: number;
  outputChars: number;
  updatedAt: number;
}

/** 胶囊按钮：保存类（松绿实底）；禁用态不用透明度洗白，灰底墨字可辨 */
const PILL_CLASS =
  "inline-flex items-center justify-center rounded-full bg-pine px-5 py-1.5 text-sm text-white transition-colors hover:bg-pine-deep disabled:cursor-not-allowed disabled:bg-hair disabled:text-graphite disabled:opacity-100";

/** 胶囊按钮：常规操作（描边书签式） */
const PILL_GHOST_CLASS =
  "inline-flex items-center justify-center rounded-full border border-hair px-5 py-1.5 text-sm text-graphite transition-colors hover:border-pine hover:text-pine disabled:cursor-not-allowed disabled:opacity-50";

/** 胶囊按钮：危险操作（清空数据 / 删除，陶土红） */
const PILL_CLAY_CLASS =
  "inline-flex items-center justify-center rounded-full border border-clay/30 px-5 py-1.5 text-sm text-clay transition-colors hover:bg-clay-soft disabled:cursor-not-allowed disabled:opacity-50";

/** 分节：kicker 小标 + 一行说明 */
function Section({ title, desc, children }: { title: string; desc: ReactNode; children: ReactNode }) {
  return (
    <section>
      <h2 className="kicker">{title}</h2>
      <p className="mt-2 max-w-[46rem] text-sm leading-relaxed text-graphite">{desc}</p>
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** 点线字段行：左键右值；值是输入时套 .field-line 下划线输入 */
function FieldLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="rule-dot flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5 py-3">
      <span className="shrink-0 text-[13px] text-graphite">{label}</span>
      <span className="field-line min-w-[220px] max-w-[340px] flex-1">{children}</span>
    </label>
  );
}

/** 段选按钮（开/关、模型自带/搜索服务）：书签式胶囊；未选中描边 graphite/30，按钮外形可辨 */
function segCls(active: boolean) {
  return `rounded-full border px-3.5 py-1 text-sm transition-colors ${
    active ? "border-pine bg-pine-soft text-pine" : "border-graphite/30 text-graphite hover:border-pine hover:text-pine"
  }`;
}

/** 段选字段行：同 FieldLine 形制，但值是按钮组（不用 label 包按钮） */
function SegLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rule-dot flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-3">
      <span className="shrink-0 text-[13px] text-graphite">{label}</span>
      <span className="flex min-w-[220px] max-w-[340px] flex-1 justify-end gap-2">{children}</span>
    </div>
  );
}

export default function SettingsPage() {
  const { provider, saveProvider, clearProvider } = useConfig();
  const { theme, setTheme } = useTheme();
  const [presetId, setPresetId] = useState(
    PROVIDER_PRESETS.find((p) => p.baseUrl === provider?.baseUrl)?.id ?? CUSTOM_PRESET_ID,
  );
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? "");
  const [apiKey, setApiKey] = useState(provider?.apiKey ?? "");
  const [model, setModel] = useState(provider?.model ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // 数据安全：导出脱敏选项、快照列表、用量统计
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([]);
  const [usage, setUsage] = useState<UsageStats | null>(null);
  const [dataMsg, setDataMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // 快照与用量一起刷新（导入/恢复后也复用）
  const refreshData = useCallback(async () => {
    const [u, snaps] = await Promise.all([getSetting<UsageStats | null>("usage", null), listSnapshots()]);
    setUsage(u);
    setSnapshots(snaps);
  }, []);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  // 联网搜索（方案一·自动双轨）：模型自带联网优先，自动降级搜索服务
  const [webSearch, setWebSearch] = useState(false);
  const [searchRoute, setSearchRoute] = useState<"native" | "service">("native");
  const [searchProvider, setSearchProvider] = useState<"off" | "tavily" | "brave">("off");
  const [searchKey, setSearchKey] = useState("");
  const [searchMsg, setSearchMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // 首次进入时读取已保存的联网开关与搜索服务配置
  useEffect(() => {
    void (async () => {
      const [ws, route, c] = await Promise.all([
        getSetting<boolean>("webSearch", false),
        getSetting<"native" | "service">("searchRoute", "native"),
        getSetting<SearchConfig | null>("search", null),
      ]);
      setWebSearch(Boolean(ws));
      setSearchRoute(route === "service" ? "service" : "native");
      if (c) {
        setSearchProvider(c.provider);
        setSearchKey(c.apiKey);
      }
    })();
  }, []);

  async function saveSearch() {
    await setSetting("webSearch", webSearch);
    await setSetting("searchRoute", searchRoute);
    if (searchProvider === "off") {
      await setSetting("search", null);
    } else {
      await setSetting("search", { provider: searchProvider, apiKey: searchKey.trim() } satisfies SearchConfig);
    }
    if (!webSearch) {
      setSearchMsg({ ok: true, text: "已关闭联网搜索。" });
      return;
    }
    setSearchMsg({
      ok: true,
      text:
        searchRoute === "native"
          ? "已保存：优先模型自带联网，不支持时自动用搜索服务。"
          : "已保存：走搜索服务检索。",
    });
  }

  // 联网现状一句话：能力与配置组合出真实行为
  const activePreset = findPreset(presetId);
  const serviceName = searchProvider === "tavily" ? "Tavily" : searchProvider === "brave" ? "Brave" : null;
  const searchStatus = !webSearch
    ? "已关闭联网。"
    : searchRoute === "service"
      ? serviceName
        ? `走搜索服务检索（${serviceName}）`
        : "走搜索服务，但还没配服务——联网不会生效。"
      : activePreset?.nativeSearch
        ? `正在用模型自带联网（${activePreset.label} · ${model.trim() || "当前模型"}）`
        : serviceName
          ? `当前服务商不支持模型自带联网，将自动改用搜索服务（${serviceName}）`
          : "当前服务商不支持模型自带联网，也没配搜索服务——联网不会生效。";

  /** 下拉切换：自动填充服务地址与模型名（仍可手动修改） */
  function applyPreset(id: string) {
    setPresetId(id);
    const p = findPreset(id);
    if (p) {
      setBaseUrl(p.baseUrl);
      setModel(p.model);
    }
  }

  async function saveEndpoint(e: FormEvent) {
    e.preventDefault();
    const config: ProviderConfig = {
      baseUrl: normalizeBaseUrl(baseUrl),
      apiKey: apiKey.trim(),
      model: model.trim(),
    };
    if (!config.baseUrl || !config.model) {
      setMsg({ ok: false, text: "请填写服务地址与模型名。" });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      await testConnection(config);
      await saveProvider(config);
      setMsg({ ok: true, text: "连接成功，配置已保存。" });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof AiError ? err.message : `连接失败：${(err as Error).message}` });
    } finally {
      setBusy(false);
    }
  }

  // 服务器同步（WebDAV）：配置存 localStorage（设备本地，不进备份文件）
  const [syncUrl, setSyncUrl] = useState("");
  const [syncUser, setSyncUser] = useState("");
  const [syncPass, setSyncPass] = useState("");
  const [syncAuto, setSyncAuto] = useState(false);
  const [syncMsg, setSyncMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);

  useEffect(() => {
    const c = loadSyncSettings();
    if (c) {
      setSyncUrl(c.url);
      setSyncUser(c.username);
      setSyncPass(c.password);
      setSyncAuto(c.autoSync);
    }
    setSyncStatus(getSyncStatus());
    return onSyncStatus(setSyncStatus);
  }, []);

  /** 自动同步开关：已保存过配置就立即生效，否则等「测试并保存」一起落盘 */
  function setAutoAndPersist(v: boolean) {
    setSyncAuto(v);
    const c = loadSyncSettings();
    if (c) {
      saveSyncSettings({ ...c, autoSync: v });
      setSyncMsg({ ok: true, text: v ? "自动同步已开启。" : "自动同步已关闭。" });
    }
  }

  async function saveSync() {
    if (!syncUrl.trim()) {
      setSyncMsg({ ok: false, text: "请填写 WebDAV 目录地址。" });
      return;
    }
    setSyncBusy(true);
    try {
      await saveAndTest({
        url: syncUrl.trim(),
        username: syncUser.trim(),
        password: syncPass,
        autoSync: syncAuto,
      });
      setSyncMsg({ ok: true, text: "连接成功，配置已保存。" });
    } catch (err) {
      setSyncMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSyncBusy(false);
    }
  }

  async function manualPush() {
    setSyncBusy(true);
    try {
      const { uploaded } = await pushToServer();
      setSyncMsg({
        ok: true,
        text: uploaded ? "已同步到服务器。" : "本地还没有学习数据，跳过上传。",
      });
    } catch (err) {
      setSyncMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSyncBusy(false);
    }
  }

  async function manualPull() {
    if (!window.confirm("从服务器合并恢复？只补充本地没有的数据，不会覆盖已有记录。")) return;
    setSyncBusy(true);
    try {
      const { restored } = await pullFromServer();
      setSyncMsg({ ok: true, text: restored ? "已从服务器合并恢复。" : "服务器上还没有备份。" });
      void refreshData();
    } catch (err) {
      setSyncMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSyncBusy(false);
    }
  }

  async function downloadBackup() {
    // 默认脱敏：API Key 不进备份文件；勾选后才随文件导出（仅本机迁移用）
    const json = await exportData({ includeSecrets });
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `studyup-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setDataMsg({ ok: true, text: includeSecrets ? "备份已下载（含 API 密钥，仅自己使用，勿分享）。" : "备份已下载（不含 API 密钥，可安全分享）。" });
  }

  async function handleImport(file: File, mode: "replace" | "merge") {
    setBusy(true);
    setDataMsg(null);
    try {
      const text = await file.text();
      // 备份若不含密钥（默认脱敏导出），提前说清后果（第二轮走查 #4）
      try {
        const parsed = JSON.parse(text) as { settings?: { key?: string; value?: { apiKey?: string } }[] };
        const secretRows = (parsed.settings ?? []).filter(
          (s) => (s.key === "provider" || s.key === "search") && typeof s.value?.apiKey === "string",
        );
        const hasEmptyKey = secretRows.some((s) => s.value?.apiKey === "");
        if (hasEmptyKey) {
          const go = window.confirm(
            "这个备份不含 API 密钥（默认脱敏导出）。导入后模型服务/搜索的 Key 需要重新填写，继续吗？",
          );
          if (!go) {
            setBusy(false);
            return;
          }
        }
      } catch {
        // 结构不合法交给 importData 校验报错
      }
      if (mode === "replace") {
        // 覆盖会清空全部数据：导入前先自动存一份快照，误操作可以恢复
        await createSnapshot();
      }
      await importData(text, mode);
      setDataMsg({ ok: true, text: mode === "replace" ? "已恢复备份（覆盖）。" : "已合并导入。" });
      await refreshData();
    } catch (err) {
      setDataMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  /** 覆盖导入：先二次确认，确认后让用户选文件（选完自动建快照再覆盖） */
  function startReplaceImport() {
    if (!window.confirm("将清空当前全部数据并替换为备份内容，是否继续？")) return;
    const input = fileRef.current;
    if (input) {
      input.dataset.mode = "replace";
      input.click();
    }
  }

  /** 恢复快照：确认后先建快照保住当前状态，再整体替换 */
  async function restoreSnapshot(id: number) {
    if (!window.confirm("将清空当前全部数据并替换为该快照内容，是否继续？")) return;
    setBusy(true);
    setDataMsg(null);
    try {
      const rec = await db.snapshots.get(id);
      if (rec === undefined) {
        setDataMsg({ ok: false, text: "快照不存在，可能已被自动清理。" });
        return;
      }
      await createSnapshot();
      await importData(rec.data, "replace");
      setDataMsg({ ok: true, text: "已恢复到快照。" });
      await refreshData();
    } catch (err) {
      setDataMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  /** 用量清零 */
  async function clearUsage() {
    await setSetting("usage", null);
    setUsage(null);
    setDataMsg({ ok: true, text: "用量已清零。" });
  }

  return (
    <div className="space-y-10 pb-10">
      {/* 页首：kicker + 衬线标题 + 细线分隔带 */}
      <div>
        <p className="kicker">设　置</p>
        <h1 className="mt-2 font-serif text-[2.125rem] font-semibold leading-snug text-ink">
          设置<span className="font-normal text-graphite">，把手帐调成你的样子</span>
        </h1>
        <div className="rule-line mt-4" />
      </div>

      {/* ── 模　型 ───────────────────────────────── */}
      <Section
        title="模　型"
        desc="支持自部署模型（Ollama / vLLM / LM Studio / one-api 等）。教学、规划、练习都由该模型驱动。"
      >
        <form onSubmit={saveEndpoint}>
          <FieldLine label="选择服务商">
            <select value={presetId} onChange={(e) => applyPreset(e.target.value)} className="text-sm text-ink">
              {PROVIDER_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
              <option value={CUSTOM_PRESET_ID}>自定义（手动填写地址）</option>
            </select>
          </FieldLine>
          <FieldLine label="服务地址">
            <input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              spellCheck={false}
              className="text-sm text-ink"
            />
          </FieldLine>
          <FieldLine label="API Key">
            <input
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              type="password"
              autoComplete="off"
              className="text-sm text-ink"
            />
          </FieldLine>
          <FieldLine label="模型名">
            <input
              value={model}
              onChange={(e) => setModel(e.target.value)}
              spellCheck={false}
              className="text-sm text-ink"
            />
          </FieldLine>
          {msg ? (
            <p className={`mt-3 text-sm ${msg.ok ? "text-pine" : "text-clay"}`}>{msg.text}</p>
          ) : null}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className={PILL_CLASS}>
              {busy ? "处理中…" : "测试并保存"}
            </button>
            <button
              type="button"
              className={PILL_CLAY_CLASS}
              onClick={() => {
                if (window.confirm("清除配置后将回到初始配置页，确定？")) void clearProvider();
              }}
            >
              清除配置
            </button>
          </div>
        </form>

        {/* 联网搜索（方案一·自动双轨）：模型自带优先，搜索服务兜底 */}
        <div className="rule-line mt-8 mb-4" />
        <p className="text-[11px] tracking-[0.28em] text-faint">联 网 搜 索（可 选）</p>
        <p className="mt-2 max-w-[46rem] text-sm leading-relaxed text-graphite">
          打开后，AI 教学需要最新或事实性内容时自动联网检索，讲完附「来源」。默认模型自带联网（零配置），模型不支持时自动改用搜索服务。
        </p>
        <div className="mt-3">
          <SegLine label="联　网">
            <button type="button" className={segCls(webSearch)} onClick={() => setWebSearch(true)}>
              开
            </button>
            <button type="button" className={segCls(!webSearch)} onClick={() => setWebSearch(false)}>
              关
            </button>
          </SegLine>
          {webSearch ? (
            <SegLine label="走　哪　条">
              <button type="button" className={segCls(searchRoute === "native")} onClick={() => setSearchRoute("native")}>
                模型自带
              </button>
              <button
                type="button"
                className={segCls(searchRoute === "service")}
                onClick={() => setSearchRoute("service")}
              >
                搜索服务
              </button>
            </SegLine>
          ) : null}
          <div className="rule-dot flex flex-wrap items-baseline gap-x-4 gap-y-1 py-3">
            <span className="shrink-0 text-[13px] text-graphite">现　状</span>
            <span className="font-serif text-[15px] text-ink">{searchStatus}</span>
          </div>
          {searchMsg ? (
            <p className={`mt-2 text-sm ${searchMsg.ok ? "text-pine" : "text-clay"}`}>{searchMsg.text}</p>
          ) : null}

          {/* 高级 · 搜索服务（兜底） */}
          <div className="mt-5 rounded-xl border border-hair bg-paper/50 px-5 py-3">
            <p className="text-[11px] tracking-[0.28em] text-faint">高　级 · 搜 索 服 务（兜底）</p>
            <FieldLine label="搜索服务">
              <select
                value={searchProvider}
                onChange={(e) => setSearchProvider(e.target.value as "off" | "tavily" | "brave")}
                className="text-sm text-ink"
              >
                <option value="off">不启用</option>
                <option value="tavily">Tavily（tavily.com）</option>
                <option value="brave">Brave Search（brave.com/api）</option>
              </select>
            </FieldLine>
            {searchProvider !== "off" ? (
              <FieldLine label="搜索 API Key">
                <input
                  value={searchKey}
                  onChange={(e) => setSearchKey(e.target.value)}
                  type="password"
                  autoComplete="off"
                  placeholder={`在 ${searchProvider === "tavily" ? "tavily.com" : "brave.com/api"} 创建`}
                  className="text-sm text-ink"
                />
              </FieldLine>
            ) : null}
          </div>
          <div className="mt-4">
            <button type="button" className={PILL_GHOST_CLASS} onClick={() => void saveSearch()}>
              保存搜索配置
            </button>
          </div>
        </div>
      </Section>

      {/* ── 观　感 ───────────────────────────────── */}
      <Section title="观　感" desc="深浅两用，随时换。">
        <div className="flex flex-wrap gap-2">
          {(
            [
              { key: "light", label: "浅色" },
              { key: "dark", label: "深色" },
              { key: "system", label: "跟随系统" },
            ] as { key: Theme; label: string }[]
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTheme(t.key)}
              className={`rounded-md border px-3.5 py-1.5 text-sm transition-colors ${
                theme === t.key
                  ? "border-pine bg-pine-soft text-pine"
                  : "border-graphite/30 text-graphite hover:border-pine hover:text-pine"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </Section>

      {/* ── 存　档 ───────────────────────────────── */}
      <Section
        title="存　档"
        desc="所有学习数据保存在本机浏览器（IndexedDB）。换设备或清理浏览器前，请先导出备份。"
      >
        {/* 导出：默认脱敏 */}
        <div className="rule-dot flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2 py-3.5">
          <span className="shrink-0 text-[13px] text-graphite">本地数据</span>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <label className="flex items-center gap-2 text-xs text-graphite">
              <input
                type="checkbox"
                className="accent-pine"
                checked={includeSecrets}
                onChange={(e) => setIncludeSecrets(e.target.checked)}
              />
              包含 API 密钥（仅本机迁移用）
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={() => void downloadBackup()}
              className={PILL_GHOST_CLASS}
            >
              导出备份（JSON）
            </button>
          </div>
        </div>
        <p className="mt-2 text-xs text-faint">默认不含密钥，分享安全。</p>

        {/* 导入：覆盖是危险操作，陶土红 + 二次确认 + 自动快照 */}
        <div className="rule-dot mt-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2 py-3.5">
          <span className="shrink-0 text-[13px] text-graphite">导入备份</span>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <button type="button" disabled={busy} onClick={startReplaceImport} className={PILL_CLAY_CLASS}>
              导入备份（覆盖）
            </button>
            <button
              type="button"
              disabled={busy}
              className={PILL_GHOST_CLASS}
              onClick={() => {
                const input = fileRef.current;
                if (input) {
                  input.dataset.mode = "merge";
                  input.click();
                }
              }}
            >
              导入备份（合并）
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json"
              aria-label="备份文件"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                const mode = e.target.dataset.mode === "merge" ? "merge" : "replace";
                e.target.dataset.mode = "";
                if (file) void handleImport(file, mode);
                e.target.value = "";
              }}
            />
          </div>
        </div>
        <p className="mt-2 text-xs text-faint">
          「导入备份（覆盖）」会清空当前全部数据再写入，点击后会二次确认，并自动先创建快照。
        </p>
        {dataMsg ? (
          <p className={`mt-3 text-sm ${dataMsg.ok ? "text-pine" : "text-clay"}`}>{dataMsg.text}</p>
        ) : null}

        {/* 自动快照 */}
        <div className="rule-dot mt-6 py-3.5">
          <p className="text-[13px] text-graphite">
            自动快照 —— 完整数据存档，自动保留最近 3 份；覆盖导入和恢复前也会自动创建。
          </p>
          {snapshots.length === 0 ? (
            <p className="mt-3 text-sm text-graphite">还没有快照——导入覆盖前会自动创建</p>
          ) : (
            <ul className="mt-3">
              {snapshots.map((s) => (
                <li key={s.id} className="flex items-baseline justify-between gap-3 py-2">
                  <span className="text-sm text-graphite">{new Date(s.createdAt).toLocaleString("zh-CN")}</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void restoreSnapshot(s.id)}
                    className={PILL_GHOST_CLASS}
                  >
                    恢复
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <p className="mt-2 text-xs text-faint">恢复会清空当前全部数据并替换为快照内容，点击后会二次确认。</p>
      </Section>

      {/* ── 同　步 ───────────────────────────────── */}
      <Section
        title="同　步"
        desc="把学习数据自动同步到你自己的服务器（WebDAV 目录），换设备或重装后自动恢复。配置只保存在本机浏览器，不进备份文件。"
      >
        <FieldLine label="服务地址">
          <input
            value={syncUrl}
            onChange={(e) => setSyncUrl(e.target.value)}
            spellCheck={false}
            placeholder="https://example.com/dav/studyup/"
            className="text-sm text-ink"
          />
        </FieldLine>
        <FieldLine label="用户名">
          <input
            value={syncUser}
            onChange={(e) => setSyncUser(e.target.value)}
            spellCheck={false}
            autoComplete="off"
            className="text-sm text-ink"
          />
        </FieldLine>
        <FieldLine label="密码">
          <input
            value={syncPass}
            onChange={(e) => setSyncPass(e.target.value)}
            type="password"
            autoComplete="off"
            className="text-sm text-ink"
          />
        </FieldLine>
        <SegLine label="自动同步">
          <button type="button" onClick={() => setAutoAndPersist(true)} className={segCls(syncAuto)}>
            开
          </button>
          <button type="button" onClick={() => setAutoAndPersist(false)} className={segCls(!syncAuto)}>
            关
          </button>
        </SegLine>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" disabled={syncBusy} onClick={() => void saveSync()} className={PILL_CLASS}>
            {syncBusy ? "处理中…" : "测试并保存"}
          </button>
          <button type="button" disabled={syncBusy} onClick={() => void manualPush()} className={PILL_GHOST_CLASS}>
            立即同步
          </button>
          <button type="button" disabled={syncBusy} onClick={() => void manualPull()} className={PILL_GHOST_CLASS}>
            从服务器恢复
          </button>
        </div>
        <p className="mt-3 text-xs text-faint">
          自动同步开启后：数据改动 30 秒内自动上传；启动时若服务器上数据更新，会自动合并回来（不覆盖本地已有记录）。
          本地没有数据时不会上传，避免空备份覆盖服务器上的好数据。
        </p>
        {syncStatus?.lastSyncAt ? (
          <p className="mt-2 text-xs text-graphite">
            上次同步：{new Date(syncStatus.lastSyncAt).toLocaleString("zh-CN")}
          </p>
        ) : null}
        {syncMsg ? (
          <p className={`mt-3 text-sm ${syncMsg.ok ? "text-pine" : "text-clay"}`}>{syncMsg.text}</p>
        ) : syncStatus?.message ? (
          <p className={`mt-3 text-sm ${syncStatus.state === "error" ? "text-clay" : "text-graphite"}`}>
            {syncStatus.message}
          </p>
        ) : null}
      </Section>

      {/* ── 数　据 ───────────────────────────────── */}
      <Section title="数　据" desc="本机累计的模型调用量（字符量估算，非计费口径）。">
        {usage ? (
          <div>
            <dl>
              <div className="rule-dot flex items-baseline justify-between gap-3 py-2.5">
                <dt className="text-[13px] text-graphite">回合数</dt>
                <dd className="font-serif text-lg font-semibold text-ink">{usage.turns}</dd>
              </div>
              <div className="rule-dot flex items-baseline justify-between gap-3 py-2.5">
                <dt className="text-[13px] text-graphite">输入字符</dt>
                <dd className="font-serif text-lg font-semibold text-ink">{usage.inputChars}</dd>
              </div>
              <div className="rule-dot flex items-baseline justify-between gap-3 py-2.5">
                <dt className="text-[13px] text-graphite">输出字符</dt>
                <dd className="font-serif text-lg font-semibold text-ink">{usage.outputChars}</dd>
              </div>
            </dl>
            <div className="mt-4">
              <button type="button" onClick={() => void clearUsage()} className={PILL_CLAY_CLASS}>
                清零
              </button>
            </div>
          </div>
        ) : (
          <p className="text-sm text-graphite">暂无记录</p>
        )}
      </Section>

      <p className="pb-4 text-xs text-faint">
        StudyUp · AGPL-3.0 开源 · 融合 LearnHarness（AGPL-3.0）与 TypeWords（GPL-3.0）的学习理念
      </p>
    </div>
  );
}
