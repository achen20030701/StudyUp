/**
 * A9 语音提问：点一下说话，识别结果交给调用方（或直接插到输入框光标处）。
 * 单次识别（continuous=false），说完一句自动停；识别中按钮转 clay 色轻呼吸。
 * 不支持 Web Speech API 的浏览器渲染为禁用态，不弹任何系统弹窗。
 */

import { type ReactElement, useEffect, useRef, useState } from "react";
import { insertAtCaret } from "./SymbolPad";

/** 识别结果事件（只用 results[0][0].transcript，窄化到最小形状） */
interface SpeechResultEventLike {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

/** Web Speech API 最小接口：用 as 窄化到这 6 个成员，不引入 any */
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  onresult: ((event: SpeechResultEventLike) => void) | null;
  onerror: ((event: Event) => void) | null;
  start(): void;
  stop(): void;
}

interface SpeechRecognitionCtor {
  new (): SpeechRecognitionLike;
}

/** window 上的两个构造器入口：标准名 + WebKit 前缀名 */
interface SpeechWindowLike {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
}

/** 取识别器构造器（window.SpeechRecognition ?? window.webkitSpeechRecognition） */
function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const w = window as Window & SpeechWindowLike;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function SpeechInput({
  onText,
  getTarget,
}: {
  /** 识别结果回调（追加或填充由调用方决定） */
  onText: (text: string) => void;
  /** 可选：识别结果直接插入的输入框（复用 SymbolPad 的 insertAtCaret 思路） */
  getTarget?: () => HTMLInputElement | HTMLTextAreaElement | null;
}): ReactElement {
  const [listening, setListening] = useState(false);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const supported = getSpeechRecognitionCtor() !== null;

  // 卸载兜底：离开页面时关掉还在跑的识别，不留后台麦克风
  useEffect(() => {
    return () => {
      recRef.current?.stop();
      recRef.current = null;
    };
  }, []);

  function handleClick(): void {
    const running = recRef.current;
    if (running) {
      // 识别中再点 = 手动停止
      running.stop();
      recRef.current = null;
      setListening(false);
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return; // 禁用态本就不会触发，双保险

    const rec = new Ctor();
    rec.continuous = false; // 单次识别：说完一句停
    rec.lang = "zh-CN";
    rec.onresult = (event) => {
      const text = event.results[0][0].transcript;
      recRef.current = null;
      setListening(false); // 单次识别结束，恢复常态
      onText(text);
      insertAtCaret(getTarget ? getTarget() : null, text);
    };
    rec.onerror = () => {
      // 出错恢复常态，不弹 alert
      recRef.current = null;
      setListening(false);
    };

    recRef.current = rec;
    setListening(true);
    rec.start();
  }

  const title = !supported
    ? "这个浏览器不支持语音输入"
    : listening
      ? "正在听…点击停止"
      : "语音输入";

  return (
    <button
      type="button"
      title={title}
      aria-label="语音输入"
      aria-pressed={listening}
      disabled={!supported}
      onClick={handleClick}
      className={
        listening
          ? "flex h-9 w-9 shrink-0 animate-pulse items-center justify-center rounded-full border border-clay bg-clay-soft text-clay transition-colors"
          : "flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-hair bg-surface text-graphite transition-colors hover:border-pine hover:text-pine disabled:cursor-not-allowed disabled:border-hair disabled:bg-paper disabled:text-faint"
      }
    >
      {/* 麦克风：线条图标（无 emoji） */}
      <svg
        viewBox="0 0 24 24"
        className="h-4 w-4"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z" />
        <path d="M19 11a7 7 0 0 1-14 0" />
        <path d="M12 18v3" />
      </svg>
    </button>
  );
}
