// @vitest-environment jsdom
/**
 * 设置页数据安全回归测试：
 * 1) 覆盖导入：二次确认后先 createSnapshot 再 importData（顺序断言），未确认不导入；
 * 2) 导出备份默认脱敏（includeSecrets: false）；
 * 3) 快照列表渲染与恢复按钮（走 importData(replace)）。
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// vi.mock 工厂会被提升，只能引用 vi.hoisted 初始化的状态，不能引用普通文件级变量
const state = vi.hoisted(() => ({
  snapshots: [] as { id: number; createdAt: number }[],
  usage: null as { turns: number; inputChars: number; outputChars: number; updatedAt: number } | null,
  snapshotData:
    '{"version":2,"exportedAt":0,"words":[],"sessions":[],"propositions":[],"settings":[],"tracks":[],"materials":[]}',
}));

vi.mock("../src/store/db", () => ({
  db: {
    snapshots: {
      get: vi.fn(async (id: number) => ({ id, createdAt: 1700000000000, data: state.snapshotData })),
    },
  },
  createSnapshot: vi.fn(async () => 99),
  listSnapshots: vi.fn(async () => state.snapshots),
  getSetting: vi.fn(async (key: string, fallback: unknown) => (key === "usage" ? state.usage : fallback)),
  setSetting: vi.fn(async () => {}),
}));

vi.mock("../src/store/backup", () => ({
  exportData: vi.fn(async () => "{}"),
  importData: vi.fn(async () => {}),
  validateBackup: vi.fn(() => true),
}));

// 绕开 ConfigProvider：useConfig 直接返回一份固定配置
vi.mock("../src/config-context", () => ({
  useConfig: () => ({
    provider: { baseUrl: "http://localhost:1234/v1", apiKey: "", model: "test-model" },
    ready: true,
    saveProvider: async () => {},
    clearProvider: async () => {},
  }),
  ConfigProvider: (props: { children?: unknown }) => props.children,
}));

import SettingsPage from "../src/pages/SettingsPage";
import { createSnapshot, db, setSetting } from "../src/store/db";
import { exportData, importData } from "../src/store/backup";

const BACKUP_JSON = JSON.stringify({
  version: 2,
  exportedAt: 1,
  words: [],
  sessions: [],
  propositions: [],
  settings: [],
  tracks: [],
  materials: [],
});

describe("设置页数据安全", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.snapshots = [];
    state.usage = null;
    vi.spyOn(window, "confirm").mockReturnValue(true);
    // 下载走 <a click>，jsdom 会尝试导航；这里只验证导出参数
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    Object.defineProperty(URL, "createObjectURL", { value: () => "blob:mock", configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: () => undefined, configurable: true });
  });
  afterEach(cleanup);

  it("覆盖导入：确认后先建快照再导入；未确认不导入", async () => {
    render(<SettingsPage />);
    await screen.findByText("本地数据");

    // 未确认：不建快照、不导入
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByText("导入备份（覆盖）"));
    expect(confirmSpy).toHaveBeenCalledWith("将清空当前全部数据并替换为备份内容，是否继续？");
    expect(vi.mocked(createSnapshot)).not.toHaveBeenCalled();
    expect(vi.mocked(importData)).not.toHaveBeenCalled();

    // 确认后选文件：先 createSnapshot，再 importData(replace)
    confirmSpy.mockReturnValue(true);
    fireEvent.click(screen.getByText("导入备份（覆盖）"));
    const fileInput = screen.getByLabelText("备份文件");
    const file = new File([BACKUP_JSON], "backup.json", { type: "application/json" });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => expect(vi.mocked(importData)).toHaveBeenCalledWith(BACKUP_JSON, "replace"));
    expect(vi.mocked(createSnapshot)).toHaveBeenCalledTimes(1);
    const snapshotOrder = vi.mocked(createSnapshot).mock.invocationCallOrder[0];
    const importOrder = vi.mocked(importData).mock.invocationCallOrder[0];
    expect(snapshotOrder).toBeLessThan(importOrder);
  });

  it("导出备份默认不含 API 密钥（includeSecrets: false）", async () => {
    render(<SettingsPage />);
    await screen.findByText("本地数据");

    const checkbox = screen.getByRole("checkbox", { name: "包含 API 密钥（仅本机迁移用）" }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    expect(screen.getByText("默认不含密钥，分享安全。")).toBeTruthy();

    fireEvent.click(screen.getByText("导出备份（JSON）"));
    await waitFor(() => expect(vi.mocked(exportData)).toHaveBeenCalledWith({ includeSecrets: false }));
  });

  it("快照列表渲染，恢复按钮调 importData(replace)", async () => {
    state.snapshots = [
      { id: 11, createdAt: 1700000000000 },
      { id: 12, createdAt: 1690000000000 },
    ];
    render(<SettingsPage />);

    const restoreButtons = await screen.findAllByText("恢复");
    expect(restoreButtons).toHaveLength(2);

    fireEvent.click(restoreButtons[0]);
    await waitFor(() => expect(vi.mocked(importData)).toHaveBeenCalledWith(state.snapshotData, "replace"));
    expect(vi.mocked(db.snapshots.get)).toHaveBeenCalledWith(11);
    // 恢复前同样先建快照
    expect(vi.mocked(createSnapshot)).toHaveBeenCalledTimes(1);
  });

  it("无快照时显示空态文案", async () => {
    render(<SettingsPage />);
    expect(await screen.findByText("还没有快照——导入覆盖前会自动创建")).toBeTruthy();
  });

  it("用量显示与清零", async () => {
    state.usage = { turns: 12, inputChars: 3400, outputChars: 5600, updatedAt: 1700000000000 };
    render(<SettingsPage />);

    expect(await screen.findByText("12")).toBeTruthy();
    expect(screen.getByText("3400")).toBeTruthy();
    expect(screen.getByText("5600")).toBeTruthy();
    expect(screen.getByText(/字符量估算，非计费口径/)).toBeTruthy();

    fireEvent.click(screen.getByText("清零"));
    await waitFor(() => expect(vi.mocked(setSetting)).toHaveBeenCalledWith("usage", null));
    expect(await screen.findByText("暂无记录")).toBeTruthy();
  });
});
