// @vitest-environment jsdom
/**
 * SpeechInput 语音提问按钮测试：
 * 覆盖 点击创建识别器并 start、onresult 触发 onText、getTarget 光标处插入、
 * 不支持浏览器禁用降级、再点停止调 stop、onerror 恢复常态。
 * 全局 SpeechRecognition 用 Object.defineProperty 挂 mock，afterEach 清理，不留全局污染。
 */
import { type ReactElement, useRef } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SpeechInput } from "../src/components/SpeechInput";

/** 假识别结果事件（与组件最小接口同形） */
interface FakeResultEvent {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

type Handler<E> = ((event: E) => void) | null;

/** 假识别器实例记录（构造时入栈） */
const instances: FakeSpeechRecognition[] = [];

/** 假构造器：记录实例与 start/stop 调用 */
class FakeSpeechRecognition {
  lang = "";
  continuous = true;
  onresult: Handler<FakeResultEvent> = null;
  onerror: Handler<Event> = null;
  readonly start = vi.fn(() => undefined);
  readonly stop = vi.fn(() => undefined);

  constructor() {
    instances.push(this);
  }
}

/** 挂载 mock（configurable 以便 afterEach 移除） */
function installSpeechRecognition(): void {
  Object.defineProperty(window, "SpeechRecognition", {
    value: FakeSpeechRecognition,
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "SpeechRecognition");
  Reflect.deleteProperty(window, "webkitSpeechRecognition");
  instances.length = 0;
});

describe("SpeechInput 语音提问", () => {
  it("点击按钮创建识别器并 start（zh-CN、单次识别）", () => {
    installSpeechRecognition();
    render(<SpeechInput onText={() => undefined} />);
    const btn = screen.getByRole("button");

    fireEvent.click(btn);

    expect(instances).toHaveLength(1);
    expect(instances[0].start).toHaveBeenCalledTimes(1);
    expect(instances[0].lang).toBe("zh-CN");
    expect(instances[0].continuous).toBe(false);
    // 识别中：clay 色 + 呼吸动画 + 停止提示
    expect(btn.title).toBe("正在听…点击停止");
    expect(btn.className).toContain("animate-pulse");
    expect(btn.className).toContain("text-clay");
  });

  it("onresult 取 results[0][0].transcript 触发 onText", () => {
    installSpeechRecognition();
    const onText = vi.fn((_text: string) => undefined);
    render(<SpeechInput onText={onText} />);
    const btn = screen.getByRole("button");

    fireEvent.click(btn);
    // 识别回调在 React 事件外触发，用 act 包住以同步刷新状态
    act(() => {
      instances[0].onresult?.({ results: [[{ transcript: "这道题怎么做" }]] });
    });

    expect(onText).toHaveBeenCalledTimes(1);
    expect(onText).toHaveBeenCalledWith("这道题怎么做");
    // 单次识别结束，按钮恢复常态
    expect(btn.title).toBe("语音输入");
    expect(btn.className).not.toContain("animate-pulse");
  });

  it("getTarget 存在时把识别文本插入输入框光标处", () => {
    installSpeechRecognition();

    function Harness(): ReactElement {
      const ref = useRef<HTMLInputElement>(null);
      return (
        <div>
          <input ref={ref} aria-label="答案" defaultValue="ac" />
          <SpeechInput onText={() => undefined} getTarget={() => ref.current} />
        </div>
      );
    }

    render(<Harness />);
    const input = screen.getByLabelText("答案") as HTMLInputElement;
    input.focus();
    input.setSelectionRange(1, 1); // 光标停在 a|c

    fireEvent.click(screen.getByRole("button"));
    act(() => {
      instances[0].onresult?.({ results: [[{ transcript: "b" }]] });
    });

    expect(input.value).toBe("abc");
  });

  it("不支持的浏览器渲染为禁用态，点击不崩", () => {
    render(<SpeechInput onText={() => undefined} />);
    const btn = screen.getByRole("button") as HTMLButtonElement;

    expect(btn.disabled).toBe(true);
    expect(btn.title).toBe("这个浏览器不支持语音输入");
    fireEvent.click(btn); // 不崩
    expect(instances).toHaveLength(0);
  });

  it("识别中再次点击调用 stop 并恢复常态", () => {
    installSpeechRecognition();
    render(<SpeechInput onText={() => undefined} />);
    const btn = screen.getByRole("button");

    fireEvent.click(btn); // 开始
    fireEvent.click(btn); // 停止

    expect(instances[0].start).toHaveBeenCalledTimes(1);
    expect(instances[0].stop).toHaveBeenCalledTimes(1);
    expect(btn.title).toBe("语音输入");
    expect(btn.className).not.toContain("animate-pulse");
  });

  it("onerror 恢复按钮常态（不弹 alert）", () => {
    installSpeechRecognition();
    render(<SpeechInput onText={() => undefined} />);
    const btn = screen.getByRole("button");

    fireEvent.click(btn);
    act(() => {
      instances[0].onerror?.(new Event("error"));
    });

    expect(btn.title).toBe("语音输入");
    expect(btn.className).not.toContain("animate-pulse");
  });
});
