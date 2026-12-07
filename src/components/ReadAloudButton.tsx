/**
 * J4 朗读无障碍按钮：
 * 点击用 Web Speech API（speechSynthesis）朗读传入文本；朗读中转 pine 态并显示「停止」，再点停止。
 * 语种按内容判断：中文字多 → zh-CN，否则 en-US；rate 固定 1.0。
 * 不支持 speechSynthesis 的浏览器渲染为禁用态并给出 title 提示；组件卸载时取消朗读，不留后台声音。
 */

import { type ReactElement, useEffect, useState } from "react";

/** 判断是否英文为主的内容（拉丁字母显著多于中文且够长） */
export function isEnglishText(text: string): boolean {
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  return latin > 15 && latin > cjk * 2;
}

/**
 * 英文旁的小喇叭（只朗读英文，en-US）：
 * 挂在每段/每句英文末尾，中文内容不出现。
 */
export function SpeakInline({
  text,
  className = "",
}: {
  text: string;
  className?: string;
}): ReactElement | null {
  const [speaking, setSpeaking] = useState(false);
  const supported = typeof window !== "undefined" && "speechSynthesis" in window;
  useEffect(
    () => () => {
      if (supported) window.speechSynthesis.cancel();
    },
    [supported],
  );
  if (!supported || !isEnglishText(text)) return null;
  return (
    <button
      type="button"
      title={speaking ? "停止朗读" : "朗读这段英文"}
      aria-label="朗读"
      className={`ml-1 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md align-middle text-faint transition-colors hover:bg-pine-soft hover:text-pine ${className}`}
      onClick={() => {
        if (speaking) {
          window.speechSynthesis.cancel();
          setSpeaking(false);
          return;
        }
        const u = new SpeechSynthesisUtterance(text);
        u.lang = "en-US";
        u.onend = () => setSpeaking(false);
        u.onerror = () => setSpeaking(false);
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(u);
        setSpeaking(true);
      }}
    >
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
        <path d="M2 4.5v3h2l2.5 2V2.5L4 4.5H2z" fill="currentColor" />
        <path d="M8.2 4c.7.6.7 3.4 0 4" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
      </svg>
    </button>
  );
}

/** 判断朗读语种：中文字多 → zh-CN，否则 en-US */
function detectLang(text: string): string {
  const cjkCount = text.match(/[\u4e00-\u9fff]/g)?.length ?? 0;
  const latinCount = text.match(/[A-Za-z]/g)?.length ?? 0;
  return cjkCount > latinCount ? "zh-CN" : "en-US";
}

/** 小喇叭图标（纯 SVG，无 emoji） */
function SpeakerIcon(): ReactElement {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-3.5 w-3.5 shrink-0"
    >
      <path d="M11 5 6 9H3v6h3l5 4V5Z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7" />
    </svg>
  );
}

export function ReadAloudButton({
  text,
  label,
}: {
  /** 要朗读的文本 */
  text: string;
  /** 可选：按钮的 aria-label，默认「朗读」 */
  label?: string;
}): ReactElement {
  const [speaking, setSpeaking] = useState(false);
  const supported = typeof window !== "undefined" && "speechSynthesis" in window;

  // 卸载兜底：离开页面时取消仍在进行的朗读
  useEffect(() => {
    return () => {
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, []);

  function handleClick(): void {
    const synth = window.speechSynthesis;
    if (speaking) {
      // 朗读中再点 = 停止
      synth.cancel();
      setSpeaking(false);
      return;
    }

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = detectLang(text);
    utterance.rate = 1;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    synth.speak(utterance);
    setSpeaking(true);
  }

  const name = label ?? "朗读";

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={!supported}
      aria-label={speaking ? "停止朗读" : name}
      title={supported ? (speaking ? "停止朗读" : name) : "这个浏览器不支持朗读"}
      className={
        speaking
          ? "inline-flex items-center gap-1 rounded-lg border border-pine bg-pine-soft px-2 py-1 text-xs font-medium text-pine"
          : "inline-flex items-center gap-1 rounded-lg border border-hair px-2 py-1 text-xs font-medium text-graphite transition-colors hover:border-pine hover:text-pine disabled:cursor-not-allowed disabled:opacity-50"
      }
    >
      <SpeakerIcon />
      {speaking ? "停止" : "朗读"}
    </button>
  );
}
