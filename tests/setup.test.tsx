// @vitest-environment jsdom
/**
 * 开卷配置页（SetupPage，方案 B「学习手帐」）行为测试：
 * 1) 文案按视觉稿渲染（扉页 + 开卷卡 + 页脚）；
 * 2) 字段全空：服务商「未选择」，API 地址 / Key / 模型名均为空（含占位提示）；
 * 3) 选中预设自动填服务地址与模型名，Key 保持为空；
 * 4) 「先测试连接」：成功提示 / 失败显示人话错误（401 与网络不通），不保存；
 * 5) 「开卷 · 进入学习台」：验证通过后 saveProvider（地址去尾斜杠、Key/模型去空白）；
 * 6) 缺服务地址或模型名：提示且不发请求；
 * 7) 离线入口调用 enterOffline。
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// vi.mock 工厂会被提升，只能引用 vi.hoisted 初始化的 spy
const spies = vi.hoisted(() => ({
  saveProvider: vi.fn(async (_config: unknown): Promise<void> => {}),
  enterOffline: vi.fn((): void => {}),
}));

vi.mock("../src/config-context", () => ({
  useConfig: () => ({
    provider: null,
    ready: true,
    offlineOnly: false,
    enterOffline: spies.enterOffline,
    saveProvider: spies.saveProvider,
    clearProvider: vi.fn(async () => {}),
  }),
  ConfigProvider: (props: { children?: unknown }) => props.children,
}));

function okResponse(): Response {
  return { ok: true, status: 200, text: async () => "{}" } as unknown as Response;
}

function errResponse(status: number, body: string): Response {
  return { ok: false, status, text: async () => body } as unknown as Response;
}

const fetchMock = vi.fn(
  async (_url: string, _init?: RequestInit): Promise<Response> => okResponse(),
);

import SetupPage from "../src/pages/SetupPage";

describe("开卷配置页（SetupPage）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock.mockImplementation(async () => okResponse());
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("按视觉稿渲染文案：扉页 + 开卷卡 + 页脚", () => {
    render(<SetupPage />);
    expect(screen.getByText("STUDYUP · 学习手帐")).toBeTruthy();
    expect(screen.getByRole("heading", { name: /一本新的手帐/ })).toBeTruthy();
    expect(screen.getByText(/AI 老师 · 本地数据 · 无账号/)).toBeTruthy();
    expect(screen.getByText(/学习的东西都存在你自己这台机器上/)).toBeTruthy();
    expect(screen.getByText(/开\s*卷\s*卡/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "开卷 · 进入学习台" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "先测试连接" })).toBeTruthy();
    expect(
      screen.getByText("数据只在这台机器上，不会上传；导出备份随时带走。"),
    ).toBeTruthy();
    expect(screen.getByText(/先看看怎么获取/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "离线管理本地数据" })).toBeTruthy();
  });

  it("字段全空：服务商未选择，地址 / Key / 模型名均为空", () => {
    render(<SetupPage />);
    const provider = screen.getByLabelText("服务提供商") as HTMLSelectElement;
    expect(provider.value).toBe("");
    expect(screen.getByRole("option", { name: "未选择" })).toBeTruthy();
    expect((screen.getByLabelText("API 地址") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("API Key") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("模型名") as HTMLInputElement).value).toBe("");
    // 空态占位提示
    expect(screen.getByPlaceholderText("选择服务商后自动填写")).toBeTruthy();
    expect(screen.getByPlaceholderText("sk-…（只存本机）")).toBeTruthy();
    expect(screen.getByPlaceholderText("如 gpt-4o-mini")).toBeTruthy();
  });

  it("选中预设自动填服务地址与模型名，Key 保持为空", () => {
    render(<SetupPage />);
    fireEvent.change(screen.getByLabelText("服务提供商"), { target: { value: "mimo" } });
    expect((screen.getByLabelText("API 地址") as HTMLInputElement).value).toBe(
      "https://api.xiaomimimo.com/v1",
    );
    expect((screen.getByLabelText("模型名") as HTMLInputElement).value).toBe("mimo-v2.6-pro");
    expect((screen.getByLabelText("API Key") as HTMLInputElement).value).toBe("");
  });

  it("先测试连接：成功显示提示且不保存", async () => {
    render(<SetupPage />);
    fireEvent.change(screen.getByLabelText("API 地址"), {
      target: { value: "https://api.xiaomimimo.com/v1" },
    });
    fireEvent.change(screen.getByLabelText("模型名"), {
      target: { value: "mimo-v2.6-pro" },
    });
    fireEvent.click(screen.getByRole("button", { name: "先测试连接" }));

    await waitFor(() => expect(screen.getByText("连接成功，随时可以开卷。")).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.xiaomimimo.com/v1/chat/completions");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: "mimo-v2.6-pro",
      stream: false,
    });
    expect(spies.saveProvider).not.toHaveBeenCalled();
  });

  it("连接失败（401）显示人话错误，不保存", async () => {
    fetchMock.mockResolvedValueOnce(errResponse(401, "unauthorized"));
    render(<SetupPage />);
    fireEvent.change(screen.getByLabelText("API 地址"), {
      target: { value: "https://api.xiaomimimo.com/v1" },
    });
    fireEvent.change(screen.getByLabelText("模型名"), {
      target: { value: "mimo-v2.6-pro" },
    });
    fireEvent.click(screen.getByRole("button", { name: "先测试连接" }));

    await waitFor(() =>
      expect(
        screen.getByText("API Key 不对或没有权限（401）。检查 Key 是否复制完整。"),
      ).toBeTruthy(),
    );
    expect(spies.saveProvider).not.toHaveBeenCalled();
  });

  it("网络不通时显示「连不上这个地址」提示", async () => {
    fetchMock.mockImplementationOnce(async () => {
      throw new Error("Failed to fetch");
    });
    render(<SetupPage />);
    fireEvent.change(screen.getByLabelText("API 地址"), {
      target: { value: "http://localhost:11434/v1" },
    });
    fireEvent.change(screen.getByLabelText("模型名"), { target: { value: "qwen2.5:7b" } });
    fireEvent.click(screen.getByRole("button", { name: "先测试连接" }));

    await waitFor(() => expect(screen.getByText(/连不上这个地址/)).toBeTruthy());
    expect(spies.saveProvider).not.toHaveBeenCalled();
  });

  it("开卷提交：验证通过后保存配置（地址去尾斜杠、Key/模型去空白）", async () => {
    render(<SetupPage />);
    fireEvent.change(screen.getByLabelText("API 地址"), {
      target: { value: "https://api.xiaomimimo.com/v1/" },
    });
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: " sk-test " } });
    fireEvent.change(screen.getByLabelText("模型名"), { target: { value: " mimo-v2.6-pro " } });
    fireEvent.click(screen.getByRole("button", { name: "开卷 · 进入学习台" }));

    await waitFor(() =>
      expect(spies.saveProvider).toHaveBeenCalledWith({
        baseUrl: "https://api.xiaomimimo.com/v1",
        apiKey: "sk-test",
        model: "mimo-v2.6-pro",
      }),
    );
    await waitFor(() => expect(screen.getByText("连接成功，正在进入…")).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("缺服务地址或模型名：提示且不发请求", async () => {
    render(<SetupPage />);
    fireEvent.click(screen.getByRole("button", { name: "开卷 · 进入学习台" }));

    await waitFor(() => expect(screen.getByText("请填写服务地址与模型名。")).toBeTruthy());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(spies.saveProvider).not.toHaveBeenCalled();
  });

  it("离线入口调用 enterOffline", () => {
    render(<SetupPage />);
    fireEvent.click(screen.getByRole("button", { name: "离线管理本地数据" }));
    expect(spies.enterOffline).toHaveBeenCalledTimes(1);
  });
});
