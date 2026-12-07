/**
 * 轻量排版渲染器：把 AI 教学文本渲染成干净的阅读排版。
 * 覆盖段落、标题（剥掉 # 符号）、有序/无序列表、加粗、行内代码、公式（$...$ / $$...$$ → KaTeX）、分隔线。
 *
 * 有序编号注意：编号按**全文连续递增**渲染（跨块不重置、不用 CSS 计数器），
 * 避免"每段一个列表、每段都从 1 开始"的重号问题；编号用文字呈现，任何块边界都不受影响。
 */
import { memo, type ReactNode } from "react";
import katex from "katex";
import { SpeakInline } from "./ReadAloudButton";

/** 公式渲染：失败时原样显示源码，不打断阅读 */
function renderMathHtml(tex: string, display: boolean): string {
  try {
    return katex.renderToString(tex, { throwOnError: true, displayMode: display, output: "html" });
  } catch {
    return "";
  }
}

function MathInline({ tex }: { tex: string }) {
  const html = renderMathHtml(tex, false);
  if (!html) return <span>{`$${tex}$`}</span>;
  return <span dangerouslySetInnerHTML={{ __html: html }} />;
}

function MathBlock({ tex }: { tex: string }) {
  const html = renderMathHtml(tex, true);
  if (!html) return <p className="font-mono text-sm text-graphite">{tex}</p>;
  return <div className="my-2 overflow-x-auto" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** 资料引用标记：[资料:《书名》第N段] → 可点击跳转（D2） */
const CITATION_RE = /^\[资料:《(.+?)》第(\d+)段\]$/;

function renderInline(text: string, keyBase: string, onCitation?: (title: string, chunk: number) => void): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\$[^$\n]+\$|\[资料:《.+?》第\d+段\])/g);
  return parts.filter(Boolean).map((p, i) => {
    const key = `${keyBase}-${i}`;
    if (p.length > 4 && p.startsWith("**") && p.endsWith("**")) {
      return <strong key={key}>{p.slice(2, -2)}</strong>;
    }
    if (p.length > 2 && p.startsWith("`") && p.endsWith("`")) {
      return (
        <code key={key} className="rounded-md bg-paper px-1 py-0.5 font-mono text-[0.85em] text-graphite">
          {p.slice(1, -1)}
        </code>
      );
    }
    if (p.length > 2 && p.startsWith("$") && p.endsWith("$")) {
      return <MathInline key={key} tex={p.slice(1, -1)} />;
    }
    const cite = CITATION_RE.exec(p);
    if (cite) {
      const title = cite[1];
      const chunk = Number(cite[2]);
      return (
        <button
          key={key}
          type="button"
          onClick={() => onCitation?.(title, chunk)}
          title="点击查看原文"
          className="mx-0.5 inline rounded-md bg-pine-soft/60 px-1.5 py-0.5 text-xs text-pine transition-colors hover:bg-pine-soft"
        >
          《{title}》第{chunk}段
        </button>
      );
    }
    return <span key={key}>{p}</span>;
  });
}

const HEADING_RE = /^\s{0,3}#{1,6}\s+(.*)$/;
const BULLET_RE = /^\s*[-*•]\s+/;
const ORDERED_RE = /^\s*\d+[.、)]\s+/;
const HR_RE = /^\s*([-*_])\1{2,}\s*$/;

type LineKind = "heading" | "bullet" | "ordered" | "text";

function classify(line: string): LineKind {
  if (HEADING_RE.test(line)) return "heading";
  if (ORDERED_RE.test(line)) return "ordered";
  if (BULLET_RE.test(line)) return "bullet";
  return "text";
}

export const MarkdownLite = memo(function MarkdownLite({
  text,
  onCitation,
}: {
  text: string;
  onCitation?: (title: string, chunk: number) => void;
}) {
  const blocks = text.split(/\n{2,}/);
  // 有序编号：全文连续递增（标题/无序列表/分隔线才会重新开始）
  let orderedCounter = 0;

  return (
    <div className="max-w-[72ch] space-y-3 text-[15px] leading-[1.75] text-ink">
      {blocks.map((block, bi) => {
        const lines = block.split("\n").filter((l, i, arr) => l.trim() !== "" || i < arr.length - 1);

        // 分隔线整块
        if (lines.length === 0 || lines.every((l) => l.trim() === "" || HR_RE.test(l))) {
          orderedCounter = 0;
          return <hr key={bi} className="border-0 border-t border-hair" />;
        }

        // $$...$$ 整块公式（KaTeX）
        const mathBlock = /^\s*\$\$([\s\S]+)\$\$\s*$/.exec(block);
        if (mathBlock) {
          orderedCounter = 0;
          return <MathBlock key={bi} tex={mathBlock[1].trim()} />;
        }

        // 按行分类后分组：连续同类行合成一个元素
        const groups: { kind: LineKind; lines: string[] }[] = [];
        for (const line of lines) {
          if (line.trim() === "") continue;
          const kind = classify(line);
          const last = groups[groups.length - 1];
          if (last && last.kind === kind) {
            last.lines.push(line);
          } else {
            groups.push({ kind, lines: [line] });
          }
        }

        return (
          <div key={bi} className="space-y-3">
            {groups.map((g, gi) => {
              if (g.kind === "heading") {
                orderedCounter = 0;
                return (
                  <h3 key={gi} className="font-serif text-base font-semibold leading-snug text-ink">
                    {g.lines.map((l, li) => (
                      <span key={li}>
                        {renderInline((HEADING_RE.exec(l)?.[1] ?? l), `h-${bi}-${gi}-${li}`, onCitation)}
                      </span>
                    ))}
                  </h3>
                );
              }

              if (g.kind === "bullet") {
                orderedCounter = 0;
                return (
                  <ul key={gi} className="list-disc space-y-1 pl-5 marker:text-faint">
                    {g.lines.map((l, li) => (
                      <li key={li} className="pl-0.5">
                        {renderInline(l.replace(BULLET_RE, ""), `b-${bi}-${gi}-${li}`, onCitation)}
                        <SpeakInline text={l.replace(BULLET_RE, "")} />
                      </li>
                    ))}
                  </ul>
                );
              }

              if (g.kind === "ordered") {
                // 编号连续递增，用文字呈现（不受块边界影响）
                return (
                  <div key={gi} className="space-y-1">
                    {g.lines.map((l, li) => {
                      orderedCounter += 1;
                      return (
                        <p key={li} className="pl-7 -indent-7">
                          <span className="tabular-nums text-graphite">{orderedCounter}.</span>{" "}
                          {renderInline(l.replace(ORDERED_RE, ""), `o-${bi}-${gi}-${li}`, onCitation)}
                          <SpeakInline text={l.replace(ORDERED_RE, "")} />
                        </p>
                      );
                    })}
                  </div>
                );
              }

              // 普通段落（块内单换行视为软换行）；英文段落末尾挂朗读小喇叭
              return (
                <p key={gi}>
                  {g.lines.map((l, li) => (
                    <span key={li}>
                      {renderInline(l, `t-${bi}-${gi}-${li}`, onCitation)}
                      {li < g.lines.length - 1 ? <br /> : null}
                    </span>
                  ))}
                  <SpeakInline text={g.lines.join(" ")} />
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
});
