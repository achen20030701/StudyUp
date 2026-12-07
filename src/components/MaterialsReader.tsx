/**
 * MaterialsReader —— 资料阅读器（「学习手帐」书页）
 * D3 阅读主体 · D4 划线批注入口 · D1 章节导航 · D2 引用跳转落点
 *
 * 视觉（方案 B 书页）：
 * - 顶栏「书脊行」：衬线书名 + 格式 Tag，来源信息收成 kicker 小字行；
 * - 三栏书页（窄屏竖排）：左「目　录」点线目录行（当前章左侧 pine 粗线 + 松绿字）|
 *   中正文（衬线、行间 1.9、段首缩进 2em、章首 .rule-line 分节）| 右页边笔记（.margin-note）；
 * - 窄屏章节下拉折为顶部横条（.field-line 下划线式），与目录共用同一套定位逻辑。
 *
 * 行为（保持不变）：
 * - 章节定位：点目录行 / 下拉 → jumpTo(startChunk) → scrollIntoView + 1.5s 高亮（bg-pine-soft）淡出；
 * - 选中 2~300 字浮出细边框小胶囊「问老师 / 存为笔记 / 朗读」，笔记走 addNote 落库并抄到页边；
 * - initialChunk（引用跳转落点）：自动加载到包含该段 → 滚动定位 → 高亮淡出；
 * - 长文分片：首屏 60 段，「继续加载」每次 +60。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";

import { addNote, type MaterialRecord } from "../store/db";
import { Tag } from "./ui";

const FORMAT_LABEL: Record<MaterialRecord["format"], string> = {
  txt: "TXT",
  md: "Markdown",
  pdf: "PDF",
};

/** 长文分片：首屏 60 段，每次「继续加载」再加 60 段 */
const INITIAL_VISIBLE = 60;
const LOAD_STEP = 60;
/** 选中字数区间：2~300 字才浮出工具条 */
const MIN_QUOTE = 2;
const MAX_QUOTE = 300;
/** 定位高亮停留毫秒数，之后淡出还原 */
const HIGHLIGHT_MS = 1500;
/** 目录行标题后的点线引（书目 leader，超出部分自然裁掉） */
const TOC_LEADER = " ····························";

/** 工具条状态：挂在选区所在段落的下标上 */
interface SelectionMenu {
  chunkIndex: number;
  text: string;
  saved: boolean;
}

/** 从选区锚点向上找最近的段落容器下标 */
function chunkIndexOf(node: Node | null): number | null {
  let cur: Node | null = node;
  while (cur !== null) {
    if (cur instanceof HTMLElement && cur.dataset.chunk !== undefined) {
      return Number(cur.dataset.chunk);
    }
    cur = cur.parentNode;
  }
  return null;
}

export function MaterialsReader({
  material,
  initialChunk,
  onAsk,
  onSavedNote,
}: {
  material: MaterialRecord;
  initialChunk?: number;
  onAsk?: (quote: string) => void;
  onSavedNote?: (text: string) => void;
}): ReactElement {
  const total = material.chunks.length;
  const chapters = material.chapters ?? [];
  const materialKey = material.id ?? material.title;

  const [visibleCount, setVisibleCount] = useState(() => Math.min(total, INITIAL_VISIBLE));
  const [highlight, setHighlight] = useState<{ index: number; nonce: number } | null>(null);
  const [menu, setMenu] = useState<SelectionMenu | null>(null);
  const [chapter, setChapter] = useState("");
  const [notes, setNotes] = useState<string[]>([]);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const nonceRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 换资料：回到首屏分片，清掉工具条、章节选择与页边笔记
  useEffect(() => {
    setVisibleCount(Math.min(total, INITIAL_VISIBLE));
    setMenu(null);
    setChapter("");
    setNotes([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 换资料（materialKey 变化）才重置
  }, [materialKey]);

  /** 定位到某段：必要时先扩展分片，再标记高亮（滚动在高亮生效后进行） */
  const jumpTo = useCallback(
    (index: number) => {
      if (index < 0 || index >= total) return;
      setVisibleCount((prev) =>
        Math.max(prev, Math.min(total, Math.ceil((index + 1) / LOAD_STEP) * LOAD_STEP)),
      );
      nonceRef.current += 1;
      setHighlight({ index, nonce: nonceRef.current });
    },
    [total],
  );

  // D2 引用跳转落点：initialChunk 变化时定位
  useEffect(() => {
    if (initialChunk === undefined) return;
    jumpTo(initialChunk);
  }, [initialChunk, jumpTo]);

  // 高亮段滚动进视口，1.5s 后淡出还原
  useEffect(() => {
    if (highlight === null) return;
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-chunk="${highlight.index}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
    timerRef.current = setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [highlight]);

  // 朗读兜底：离开阅读器时取消仍在进行的朗读，不留后台声音
  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  /** 选中收尾：2~300 字时把工具条挂到所在段落下方 */
  const handleMouseUp = (): void => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const text = sel.toString().trim();
    if (text.length < MIN_QUOTE || text.length > MAX_QUOTE) return;
    const index = chunkIndexOf(sel.anchorNode ?? sel.focusNode);
    if (index === null) return;
    // 同段重复选中同一句不重置「已记」状态，避免重复落库
    setMenu((cur) => ({
      chunkIndex: index,
      text,
      saved: cur !== null && cur.text === text && cur.chunkIndex === index ? cur.saved : false,
    }));
  };

  /** 存为笔记：落库后按钮转「已记 ✓」、句子抄到页边笔记，并通知父级 */
  const handleSave = (): void => {
    if (menu === null || menu.saved) return;
    const { text } = menu;
    void addNote({
      text,
      anchor: material.title,
      sourceType: "material",
      sourceId: String(material.id),
      trackId: material.trackId,
    }).then(() => {
      setMenu((cur) => (cur === null ? cur : { ...cur, saved: true }));
      setNotes((prev) => [...prev, text]);
      onSavedNote?.(text);
    });
  };

  /** 朗读选中句：Web Speech API，中文优先 zh-CN；不支持的浏览器按钮禁用 */
  const speakSupported = typeof window !== "undefined" && "speechSynthesis" in window;
  const handleReadAloud = (): void => {
    if (menu === null || !speakSupported) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(menu.text);
    const cjkCount = menu.text.match(/[\u4e00-\u9fff]/g)?.length ?? 0;
    utterance.lang = cjkCount > 0 ? "zh-CN" : "en-US";
    synth.speak(utterance);
  };

  // 章首分节：startChunk → 章名（正文里渲染章节标题，标题前 .rule-line 分节）
  const chapterByChunk = new Map<number, string>();
  for (const c of chapters) {
    chapterByChunk.set(c.startChunk, c.title);
  }

  // 目录当前章：优先下拉/目录点选的章，其次按高亮段推算
  const activeChapter: number | null =
    chapter !== ""
      ? Number(chapter)
      : highlight === null
        ? null
        : chapters.reduce<number | null>(
            (acc, c, i) => (c.startChunk <= highlight.index ? i : acc),
            null,
          );

  return (
    <section className="flex w-full flex-col overflow-hidden rounded-xl border border-hair bg-surface">
      {/* 书脊行：书名 + 格式；来源信息收成 kicker 小字行（关闭按钮由父级渲染） */}
      <header className="border-b border-hair px-5 pb-3 pt-5 sm:px-8">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="min-w-0 flex-1 truncate font-serif text-[17px] font-semibold text-ink">
            {material.title}
          </h2>
          <Tag tone="gray">{FORMAT_LABEL[material.format]}</Tag>
        </div>
        <div className="mt-2 flex flex-wrap items-baseline gap-x-5 gap-y-1">
          <span className="kicker">
            {chapters.length > 0 ? `${chapters.length} 章 · ` : ""}
            {total} 段
          </span>
          {material.sourceUrl ? (
            <>
              <span className="kicker">来　源</span>
              <a
                href={material.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs tracking-[0.28em] text-graphite underline decoration-hair transition-colors hover:text-pine"
              >
                原文链接
              </a>
            </>
          ) : null}
        </div>
      </header>

      {/* D1 章节导航（窄屏）：目录折为顶部横条，下划线式章节下拉 */}
      {chapters.length > 0 ? (
        <div className="border-b border-hair px-5 py-2.5 sm:px-8 lg:hidden">
          <div className="field-line">
            <select
              aria-label="章节导航"
              value={chapter}
              onChange={(e) => {
                const value = e.target.value;
                setChapter(value);
                if (value === "") return;
                const picked = chapters[Number(value)];
                if (picked) jumpTo(picked.startChunk);
              }}
              className="text-sm text-ink"
            >
              <option value="">跳转到章节…</option>
              {chapters.map((c, i) => (
                <option key={`${c.title}-${c.startChunk}`} value={String(i)}>
                  {`▸ ${c.title}`}
                </option>
              ))}
            </select>
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-8 px-5 py-6 sm:px-8 lg:flex-row lg:gap-10">
        {/* D1 章节导航（宽屏）：「目　录」点线目录行，当前章左侧 pine 粗线 */}
        {chapters.length > 0 ? (
          <nav aria-label="目录" className="hidden w-[190px] shrink-0 lg:block">
            <div className="kicker">目　录</div>
            <ul className="mt-2">
              {chapters.map((c, i) => (
                <li key={`${c.title}-${c.startChunk}`}>
                  <button
                    type="button"
                    onClick={() => {
                      setChapter(String(i));
                      jumpTo(c.startChunk);
                    }}
                    className={`rule-dot flex w-full items-baseline border-l-2 py-2 pl-2.5 pr-1 text-left text-[13.5px] transition-colors ${
                      activeChapter === i
                        ? "border-pine font-semibold text-pine"
                        : "border-transparent text-graphite hover:text-pine"
                    }`}
                  >
                    <span className="flex-1 overflow-hidden whitespace-nowrap">
                      {`${c.title}${TOC_LEADER}`}
                    </span>
                    <span className="ml-2 shrink-0 text-xs text-faint">第 {c.startChunk + 1} 段</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}

        {/* 正文：chunks 顺序渲染（长文分片 + 继续加载） */}
        <div
          ref={scrollRef}
          onMouseUp={handleMouseUp}
          className="max-h-[70vh] min-w-0 flex-1 overflow-y-auto"
        >
          {material.chunks.slice(0, visibleCount).map((chunk, i) => {
            const chapterTitle = chapterByChunk.get(i);
            return (
              <div
                key={i}
                data-chunk={i}
                className={`mb-6 rounded-sm transition-colors duration-500 ${
                  highlight?.index === i ? "bg-pine-soft" : ""
                }`}
              >
                {chapterTitle !== undefined ? (
                  <div className="mb-4 mt-8 first:mt-0">
                    <div className="rule-line" />
                    <h3 className="mt-4 font-serif text-[22px] font-semibold text-ink">
                      {chapterTitle}
                    </h3>
                  </div>
                ) : null}
                {chunk.page !== undefined ? (
                  <div className="kicker mb-1.5">第 {chunk.page} 页</div>
                ) : null}
                <p className="select-text indent-[2em] font-serif text-[15px] leading-[1.9] text-ink">
                  {chunk.text}
                </p>
                {menu !== null && menu.chunkIndex === i ? (
                  <div
                    className="ml-[2em] mt-3 inline-flex items-center gap-3 rounded-full border border-hair bg-surface px-4 py-1.5 text-xs"
                    onMouseDown={(e) => e.preventDefault()}
                  >
                    <button
                      type="button"
                      onClick={() => onAsk?.(menu.text)}
                      className="font-medium text-pine transition-colors hover:text-pine-deep"
                    >
                      <span aria-hidden="true">▸</span> 问老师
                    </button>
                    <span aria-hidden="true" className="h-3 w-px bg-hair" />
                    <button
                      type="button"
                      onClick={handleSave}
                      disabled={menu.saved}
                      className={
                        menu.saved
                          ? "font-medium text-pine"
                          : "text-graphite transition-colors hover:text-pine disabled:cursor-not-allowed disabled:opacity-60"
                      }
                    >
                      {menu.saved ? "已记 ✓" : "存为笔记"}
                    </button>
                    <span aria-hidden="true" className="h-3 w-px bg-hair" />
                    <button
                      type="button"
                      onClick={handleReadAloud}
                      disabled={!speakSupported}
                      title={speakSupported ? "朗读选中句" : "这个浏览器不支持朗读"}
                      className="text-graphite transition-colors hover:text-pine disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      朗读
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}

          {visibleCount < total ? (
            <div className="mt-8 flex justify-center">
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => Math.min(total, prev + LOAD_STEP))}
                className="rounded-full border border-hair px-5 py-2 text-xs tracking-[0.2em] text-graphite transition-colors hover:border-pine hover:text-pine"
              >
                继续加载
              </button>
            </div>
          ) : null}
        </div>

        {/* 页边笔记（窄屏落到正文下方）：.margin-note 形制 */}
        <aside className="w-full shrink-0 border-t border-hair pt-6 lg:w-[230px] lg:border-t-0 lg:pt-0">
          <div className="kicker">页边笔记</div>
          <ul className="mt-3 space-y-4">
            {notes.map((text, i) => (
              <li key={i} className="margin-note text-xs text-graphite">
                {text}
              </li>
            ))}
            {notes.length === 0 ? (
              <li className="text-xs leading-[1.9] text-faint">
                划线选出的句子，会抄在这里，像书页旁的铅笔小注。
              </li>
            ) : null}
          </ul>
          <div className="kicker mt-8">批　注</div>
          <p className="mt-2 text-xs italic leading-[1.9] text-graphite">
            像在书上画线写旁注：选中正文，浮条把句子带给老师，或留在页边。
          </p>
        </aside>
      </div>
    </section>
  );
}
