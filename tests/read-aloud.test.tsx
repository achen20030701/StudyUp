// @vitest-environment jsdom
/**
 * J4 ReadAloudButton 朗读无障碍 + J1 PWA 静态资源（manifest / sw / icon）测试。
 * speechSynthesis / SpeechSynthesisUtterance 用 Object.defineProperty 挂 mock，
 * 记录 speak / cancel 调用与 utterance 的语种、语速；afterEach 清理全局与渲染，不留污染。
 * manifest / sw / icon 以 ?raw 读入源文件，做纯文本与 JSON 字段断言。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReadAloudButton } from "../src/components/ReadAloudButton";
import iconRaw from "../public/icon.svg?raw";
import manifestRaw from "../public/manifest.webmanifest?raw";
import swRaw from "../public/sw.js?raw";

/** 假 utterance：承载组件写入的语种 / 语速 / 结束回调 */
class FakeUtterance {
  text: string;
  lang = "";
  rate = 1;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(text: string) {
    this.text = text;
  }
}

/** speak / cancel 调用记录 */
const spoken: FakeUtterance[] = [];
const speak = vi.fn((utterance: FakeUtterance) => {
  spoken.push(utterance);
});
const cancel = vi.fn(() => undefined);

/** 挂载 mock（configurable 以便 afterEach 移除） */
function installSynth(): void {
  Object.defineProperty(window, "speechSynthesis", {
    value: { speak, cancel },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "SpeechSynthesisUtterance", {
    value: FakeUtterance,
    configurable: true,
    writable: true,
  });
}

beforeEach(() => {
  speak.mockClear();
  cancel.mockClear();
  spoken.length = 0;
});

afterEach(() => {
  // 卸载组件（会触发组件的 cancel 兜底，随后由 beforeEach 重置记录）
  cleanup();
  Reflect.deleteProperty(window, "speechSynthesis");
  Reflect.deleteProperty(globalThis, "SpeechSynthesisUtterance");
});

describe("ReadAloudButton 朗读无障碍", () => {
  it("中文文本点击后 speak 被调用，语种 zh-CN、rate 1.0，按钮转 pine 态显示「停止」", () => {
    installSynth();
    const text = "今天天气不错，我们去公园散步吧。";
    render(<ReadAloudButton text={text} />);
    const btn = screen.getByRole("button");

    fireEvent.click(btn);

    expect(speak).toHaveBeenCalledTimes(1);
    expect(spoken).toHaveLength(1);
    expect(spoken[0].text).toBe(text);
    expect(spoken[0].lang).toBe("zh-CN");
    expect(spoken[0].rate).toBe(1);
    // 朗读中：pine 态 + 「停止」
    expect(btn.className.split(/\s+/)).toContain("text-pine");
    expect(btn.className.split(/\s+/)).toContain("bg-pine-soft");
    expect(btn.textContent).toContain("停止");
  });

  it("英文文本点击后语种为 en-US", () => {
    installSynth();
    render(<ReadAloudButton text="Hello, how are you today?" />);
    fireEvent.click(screen.getByRole("button"));

    expect(speak).toHaveBeenCalledTimes(1);
    expect(spoken[0].lang).toBe("en-US");
    expect(spoken[0].rate).toBe(1);
  });

  it("朗读中再点按钮调用 cancel 并回到常态", () => {
    installSynth();
    render(<ReadAloudButton text="这是一个测试句子" />);
    const btn = screen.getByRole("button");

    fireEvent.click(btn); // 开始朗读
    fireEvent.click(btn); // 再点 = 停止

    expect(cancel).toHaveBeenCalledTimes(1);
    expect(btn.textContent).toContain("朗读");
    expect(btn.className.split(/\s+/)).not.toContain("bg-pine-soft");
  });

  it("可选 label 作 aria-label，默认「朗读」", () => {
    installSynth();
    const { unmount } = render(<ReadAloudButton text="hello" />);
    expect(screen.getByRole("button").getAttribute("aria-label")).toBe("朗读");
    unmount();

    render(<ReadAloudButton text="hello" label="朗读这段话" />);
    expect(screen.getByRole("button").getAttribute("aria-label")).toBe("朗读这段话");
  });

  it("不支持 speechSynthesis 时按钮禁用并提示", () => {
    render(<ReadAloudButton text="hello" />);
    const btn = screen.getByRole("button");

    expect(btn).toHaveProperty("disabled", true);
    expect(btn.title).toBe("这个浏览器不支持朗读");
  });

  it("组件卸载时调用 cancel() 取消朗读", () => {
    installSynth();
    const { unmount } = render(<ReadAloudButton text="卸载前应取消朗读" />);

    unmount();

    expect(cancel).toHaveBeenCalled();
  });
});

/** manifest.webmanifest 解析后的关键字段形状 */
interface ManifestShape {
  name: string;
  short_name: string;
  description: string;
  start_url: string;
  display: string;
  background_color: string;
  theme_color: string;
  icons: Array<{ src: string; sizes: string; type: string; purpose: string }>;
}

describe("PWA 静态资源", () => {
  it("manifest.webmanifest 字段完整且符合规范", () => {
    const manifest = JSON.parse(manifestRaw) as ManifestShape;

    expect(manifest.name).toBe("StudyUp");
    expect(manifest.short_name).toBe("StudyUp");
    expect(typeof manifest.description).toBe("string");
    expect(manifest.description.length).toBeGreaterThan(0);
    expect(manifest.start_url).toBe("/");
    expect(manifest.display).toBe("standalone");
    expect(manifest.background_color).toBe("#f4f5f7");
    expect(manifest.theme_color).toBe("#2f6b4f");
    expect(manifest.icons).toEqual([
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ]);
  });

  it("icon.svg 为松绿圆角方底 + 白色书本线条的品牌图标", () => {
    expect(iconRaw).toContain("<svg");
    expect(iconRaw).toContain('viewBox="0 0 128 128"');
    // 松绿方底 + 圆角 + 白色描边
    expect(iconRaw).toContain("#2f6b4f");
    expect(iconRaw).toContain("<rect");
    expect(iconRaw).toContain("rx=");
    expect(iconRaw).toContain("#ffffff");
    // 纯 SVG 绘制，不贴位图
    expect(iconRaw).not.toContain("<image");
    expect(iconRaw).not.toContain("base64");
  });

  it("sw.js 预缓存静态壳、stale-while-revalidate、只拦同源 GET", () => {
    // install：预缓存静态壳
    expect(swRaw).toContain('addEventListener("install"');
    expect(swRaw).toContain("cache.addAll");
    for (const asset of ["/", "/index.html", "/manifest.webmanifest", "/icon.svg"]) {
      expect(swRaw).toContain(`"${asset}"`);
    }
    // activate：清理旧缓存
    expect(swRaw).toContain('addEventListener("activate"');
    expect(swRaw).toContain("caches.delete");
    expect(swRaw).toContain('"studyup-shell-v1"');
    // fetch：只拦同源 GET，忽略 /api/
    expect(swRaw).toContain('request.method !== "GET"');
    expect(swRaw).toContain("url.origin !== self.location.origin");
    expect(swRaw).toContain('pathname.startsWith("/api/")');
    // stale-while-revalidate：先回缓存 + 后台更新
    expect(swRaw).toContain("staleWhileRevalidate");
    expect(swRaw).toContain("cache.match(");
    expect(swRaw).toContain("fetch(event.request)");
    expect(swRaw).toContain("cache.put(");
  });
});
