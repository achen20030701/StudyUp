// @vitest-environment jsdom
/**
 * 响应式布局（O5）+ 深色模式（S2）回归测试：
 * 1) useTheme：默认跟随 system、setTheme 落盘并同步 <html data-theme>；
 * 2) App 侧边栏：桌面（≥768px）常驻可见；窄屏默认收起，汉堡按钮滑出抽屉，
 *    遮罩点击与任意导航链接点击都会自动关闭。
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* ── 依赖 mock：数据层返回空数据，配置视为已就绪（本文件只测外壳与主题） ── */
vi.mock("../src/store/db", () => ({
  listTracks: vi.fn(async () => []),
  getTrack: vi.fn(async () => undefined),
  createTrack: vi.fn(async () => 1),
  updateTrack: vi.fn(async () => {}),
  deleteTrack: vi.fn(async () => {}),
  getSetting: vi.fn(async (_key: string, fallback: unknown) => fallback),
  setSetting: vi.fn(async () => {}),
  deleteSetting: vi.fn(async () => {}),
  listSnapshots: vi.fn(async () => []),
  createSnapshot: vi.fn(async () => 1),
}));

vi.mock("../src/config-context", () => ({
  ConfigProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useConfig: () => ({
    provider: { baseUrl: "http://localhost/v1", apiKey: "test", model: "test-model" },
    ready: true,
    saveProvider: async () => {},
    clearProvider: async () => {},
  }),
  PROVIDER_SETTING_KEY: "provider",
}));

import App from "../src/App";
import { useTheme } from "../src/hooks/useTheme";

/* ── 测试辅助 ── */

/** 伪造 matchMedia（jsdom 无真实深浅偏好），可切换 matches 并触发 change 事件 */
function installMatchMedia(initialMatches: boolean): {
  setMatches: (value: boolean) => void;
  fire: () => void;
} {
  const listeners = new Set<() => void>();
  const mediaQueryList = {
    matches: initialMatches,
    media: "(prefers-color-scheme: dark)",
    onchange: null,
    addEventListener: (_type: string, listener: () => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_type: string, listener: () => void) => {
      listeners.delete(listener);
    },
    addListener: (listener: () => void) => {
      listeners.add(listener);
    },
    removeListener: (listener: () => void) => {
      listeners.delete(listener);
    },
    dispatchEvent: () => true,
  };
  vi.stubGlobal("matchMedia", vi.fn(() => mediaQueryList));
  return {
    setMatches: (value: boolean) => {
      mediaQueryList.matches = value;
    },
    fire: () => {
      for (const listener of listeners) listener();
    },
  };
}

/** 伪造假视口宽度（jsdom 不做真实布局，这里配合 md: 断点类名断言） */
function setViewportWidth(width: number): void {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
}

/** 抽屉滑出状态对应的类名（md:translate-x-0 不算打开，须整词匹配） */
const DRAWER_OPEN = /(?:^|\s)translate-x-0(?:\s|$)/;
const DRAWER_CLOSED = /(?:^|\s)-translate-x-full(?:\s|$)/;

function renderApp(): void {
  render(
    <MemoryRouter initialEntries={["/"]}>
      <App />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* ── 深色模式 ── */
describe("useTheme（S2 深色模式）", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
  });

  it("默认跟随 system：系统偏好深色时解析为 dark", async () => {
    installMatchMedia(true);
    const { result } = renderHook(() => useTheme());
    await waitFor(() => expect(result.current.resolved).toBe("dark"));
    expect(result.current.theme).toBe("system");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("setTheme(\"dark\") 后 <html data-theme> 与 localStorage 同步", () => {
    installMatchMedia(false);
    const { result } = renderHook(() => useTheme());
    act(() => {
      result.current.setTheme("dark");
    });
    expect(result.current.theme).toBe("dark");
    expect(result.current.resolved).toBe("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("studyup-theme")).toBe("dark");
  });

  it("system 跟随系统偏好变化；显式主题不再跟随系统", async () => {
    const media = installMatchMedia(false);
    const { result } = renderHook(() => useTheme());
    expect(result.current.resolved).toBe("light");

    // 系统切到深色：system 模式跟随
    act(() => {
      media.setMatches(true);
      media.fire();
    });
    await waitFor(() => expect(result.current.resolved).toBe("dark"));

    // 显式选 light 后不再跟随系统
    act(() => {
      result.current.setTheme("light");
    });
    act(() => {
      media.setMatches(false);
      media.fire();
    });
    expect(result.current.resolved).toBe("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem("studyup-theme")).toBe("light");
  });
});

/* ── 移动端响应式 ── */
describe("App 侧边栏（O5 移动端响应式）", () => {
  it("窄屏：侧边栏默认收起为抽屉，汉堡滑出，遮罩与导航链接自动关闭", async () => {
    setViewportWidth(375);
    renderApp();

    const aside = await screen.findByLabelText("主导航");
    // 初始收起：抽屉整体移出视口左侧
    expect(aside.className).toMatch(DRAWER_CLOSED);

    // 移动头栏 48px（h-12），仅窄屏显示；汉堡按钮就在头栏内，随头栏显隐
    const banner = screen.getByRole("banner");
    expect(banner.className).toContain("h-12");
    expect(banner.className).toContain("md:hidden");
    const burger = screen.getByRole("button", { name: "打开导航菜单" });

    // 点汉堡按钮：抽屉滑出、遮罩显示
    fireEvent.click(burger);
    expect(aside.className).toMatch(DRAWER_OPEN);
    const mask = screen.getByRole("button", { name: "关闭导航菜单" });
    expect(mask.className).not.toContain("opacity-0");

    // 点遮罩关闭
    fireEvent.click(mask);
    expect(aside.className).toMatch(DRAWER_CLOSED);

    // 重新打开后点任意导航链接自动关闭
    fireEvent.click(burger);
    expect(aside.className).toMatch(DRAWER_OPEN);
    fireEvent.click(screen.getByRole("link", { name: "设置" }));
    await waitFor(() => expect(aside.className).toMatch(DRAWER_CLOSED));
  });

  it("宽屏（≥768px）：侧边栏常驻可见、移动头栏隐藏", async () => {
    setViewportWidth(1280);
    renderApp();

    const aside = await screen.findByLabelText("主导航");
    // md 断点下侧边栏 sticky 常驻、宽 14rem，且 translate-x-0 覆盖抽屉收起位移
    expect(aside.className).toContain("md:sticky");
    expect(aside.className).toContain("md:w-56");
    expect(aside.className).toContain("md:translate-x-0");
    // 导航内容可查
    expect(screen.getByRole("navigation")).toBeTruthy();
    // 移动头栏（含其内汉堡按钮）只在窄屏显示
    expect(screen.getByRole("banner").className).toContain("md:hidden");
    expect(screen.getByRole("button", { name: "打开导航菜单" })).toBeTruthy();
  });
});
