/**
 * 白板图渲染：draw 整图、steps 分步翻页、compare 对比表、instance 代码/设置实例。
 * - SVG 安全化后插入；显隐不动 SVG 结构：useEffect + querySelectorAll 读 data-step/data-say，
 *   直接写 style（hidden→display:none；dim→opacity 淡化），每次翻页重跑；
 * - 图内注释（C2）：SVG 里带 data-note 的元素点一下弹小卡片，点空白或 Escape 关闭；
 * - 大图查看（C5）：右上角「放大」或双击进全屏浮层（0.5~3 倍缩放、可滚动），浮层内同样可弹注释。
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
} from "react";
import { sanitizeSvg } from "../diagram/sanitize";
import type { CompareData, DiagramStep, InstanceData, StoredDiagram } from "../diagram/schema";
import { visibilityFor } from "../diagram/steps";

/** data-step 窗口翻过去后的透明度：之前出现过的元素变淡，而不是消失 */
const DIM_STEP = "0.25";
/** 翻过去的旧页的话（data-say）：变淡到只留印象 */
const DIM_SAY = "0.45";

/** 按当前页给图里带标注的元素设显隐样式（只改 style，不改 SVG 结构） */
function applyStepStyles(host: Element, step: number): void {
  host.querySelectorAll<SVGElement>("[data-step],[data-say]").forEach((el) => {
    const stepVis = visibilityFor(el.getAttribute("data-step") ?? undefined, step);
    // data-say 是「这一页的话」：属于且只属于一页（不走区间语义）
    const sayAttr = el.getAttribute("data-say");
    const sayPage = sayAttr != null && /^\d+$/.test(sayAttr) ? Number(sayAttr) : null;
    const sayHidden = sayPage != null && sayPage > step;
    const sayDim = sayPage != null && sayPage < step;

    if (stepVis === "hidden" || sayHidden) {
      // 还没到的页：藏起来
      el.style.display = "none";
      el.style.opacity = "";
      return;
    }
    el.style.display = "";
    if (stepVis === "dim") {
      // 窗口翻过去的元素：淡到 0.25（比旧话更淡，两者叠加取更淡值）
      el.style.opacity = DIM_STEP;
    } else if (sayDim) {
      // 翻过去的旧话：淡到 0.45，眼睛只落在这一页的新话上
      el.style.opacity = DIM_SAY;
    } else {
      // 当前页：恢复正常
      el.style.opacity = "";
    }
  });
}

/** 翻页小按钮：8px 方角、发丝线、克制用色 */
const NAV_BTN =
  "rounded-lg border border-hair px-2.5 py-1 text-xs font-medium text-graphite hover:border-pine hover:text-pine disabled:cursor-not-allowed disabled:opacity-40";
/** 标题行右侧的小按钮（复述 / 放大） */
const TOOL_BTN =
  "shrink-0 rounded-lg border border-hair px-2.5 py-1 text-xs font-medium text-graphite hover:border-pine hover:text-pine";
/** 大图浮层工具条按钮：黑底上要一块 surface 才压得住 */
const ZOOM_BTN =
  "rounded-lg border border-hair bg-surface px-2.5 py-1 text-xs font-medium text-graphite hover:border-pine hover:text-pine";
/** 图内注释小卡片：surface 底 + 发丝线 + 圆角，克制不抢图 */
const NOTE_CARD =
  "absolute z-20 max-w-xs rounded-lg border border-hair bg-surface p-2.5 text-xs leading-relaxed text-ink shadow-sm";

/** 注释的落点（相对 SVG 舞台左上角） */
interface NoteState {
  text: string;
  left: number;
  top: number;
}

/** SVG 舞台：安全化插入 + 翻页显隐 + data-note 注释；主图与大图浮层共用一套 */
function SvgStage({
  safeSvg,
  steps,
  current,
  ariaLabel,
  hostClassName,
  note,
  onNote,
  onNoteClose,
  onOpenZoom,
}: {
  safeSvg: string | null;
  steps: DiagramStep[] | null;
  current: number;
  ariaLabel: string;
  hostClassName: string;
  note: NoteState | null;
  onNote: (next: NoteState) => void;
  onNoteClose: () => void;
  onOpenZoom?: () => void;
}): ReactElement {
  const hostRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const host = hostRef.current;
    if (host === null) {
      return;
    }
    const svg = host.querySelector("svg");
    if (svg === null) {
      return;
    }
    // 响应式缩放：宽随容器，高按 viewBox 比例
    svg.classList.add("w-full", "h-auto");
    // 翻页显隐：只改 style
    if (steps !== null) {
      applyStepStyles(host, current);
    }
  }, [safeSvg, steps, current]);

  // C2 事件委托：命中 [data-note] 弹注释，点空白处关闭
  const handleClick = (e: ReactMouseEvent<HTMLDivElement>): void => {
    const target = e.target;
    const el = target instanceof Element ? target.closest("[data-note]") : null;
    const text = el?.getAttribute("data-note") ?? null;
    if (el === null || text === null || text.trim() === "") {
      onNoteClose();
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    onNote({ text, left: e.clientX - rect.left, top: e.clientY - rect.top });
  };

  return (
    <div className="relative">
      <div
        ref={hostRef}
        role="img"
        aria-label={ariaLabel}
        className={hostClassName}
        onClick={handleClick}
        onDoubleClick={
          onOpenZoom === undefined
            ? undefined
            : () => {
                onNoteClose();
                onOpenZoom();
              }
        }
      >
        {safeSvg !== null ? (
          /*
           * 图内文字 fill=currentColor 在这里取色：text-graphite 随深浅主题翻转，
           * 两处渲染（会话页 / 画廊）观感一致；min-w 给缩进小卡的图一个最小渲染宽度，
           * 字号缩放后不糊，溢出由外层 overflow-x-auto 横向滚动消化。
           */
          <div
            className="min-w-[20rem] text-graphite"
            dangerouslySetInnerHTML={{ __html: safeSvg }}
          />
        ) : (
          <p className="text-xs text-faint">这张图没画出来。</p>
        )}
      </div>
      {note !== null ? (
        <div className={NOTE_CARD} style={{ left: note.left, top: note.top }}>
          {note.text}
        </div>
      ) : null}
    </div>
  );
}

/** 对比表：表头 = items、行首列 = aspect（graphite）、单元格 = values；发丝线分隔、无斑马纹 */
function CompareTable({ compare, ariaLabel }: { compare: CompareData; ariaLabel: string }): ReactElement {
  return (
    <div role="img" aria-label={ariaLabel} className="mt-3 w-full">
      <table className="w-full border-collapse bg-surface text-left text-sm">
        <thead>
          <tr className="border-b border-hair">
            <th className="w-24 py-2 pr-4 text-left">
              <span className="sr-only">对比项</span>
            </th>
            {compare.items.map((item) => (
              <th key={item.name} className="py-2 pr-4 text-sm font-medium text-ink">
                {item.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {compare.rows.map((row) => (
            <tr key={row.aspect} className="border-b border-hair last:border-b-0">
              <th scope="row" className="py-2 pr-4 text-left text-sm font-normal text-graphite">
                {row.aspect}
              </th>
              {row.values.map((value, i) => (
                <td key={i} className="py-2 pr-4 text-sm text-ink">
                  {value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {compare.bottom !== undefined ? (
        <p className="mt-3 text-sm font-bold text-ink">{compare.bottom}</p>
      ) : null}
    </div>
  );
}

/** 代码/设置实例：code 渲染行级代码块（marks 行高亮 + 行号位小标），rows 渲染 label/value 两列 */
function InstanceView({ instance, ariaLabel }: { instance: InstanceData; ariaLabel: string }): ReactElement {
  const markByLine = new Map<number, string>();
  for (const mark of instance.marks ?? []) {
    markByLine.set(mark.line, mark.note);
  }
  const lines =
    instance.code === undefined ? [] : instance.code.replace(/\n$/, "").split("\n");

  return (
    <div role="img" aria-label={ariaLabel} className="mt-3 w-full">
      {instance.title !== undefined || instance.lang !== undefined ? (
        <div className="flex items-center gap-2 text-xs text-graphite">
          {instance.title !== undefined ? (
            <span className="font-medium text-ink">{instance.title}</span>
          ) : null}
          {instance.lang !== undefined ? (
            <span className="rounded border border-hair px-1.5 py-0.5">{instance.lang}</span>
          ) : null}
        </div>
      ) : null}

      {instance.code !== undefined ? (
        <pre className="mt-2 overflow-x-auto rounded-lg bg-paper py-2 font-mono text-[13px] leading-6 text-ink">
          {lines.map((line, i) => {
            const note = markByLine.get(i + 1);
            return (
              <span
                key={i}
                className={`flex items-center gap-2 px-3${note !== undefined ? " bg-pine-soft/60" : ""}`}
              >
                {/* 行号位：标注行在这里挂 note 小标 */}
                <span className="flex w-32 shrink-0 select-none items-center justify-end gap-1.5 text-right text-[11px] text-faint">
                  {note !== undefined ? (
                    <span
                      title={note}
                      className="max-w-24 truncate rounded border border-hair bg-surface px-1 py-0.5 font-medium text-pine"
                    >
                      {note}
                    </span>
                  ) : null}
                  <span>{i + 1}</span>
                </span>
                <span className="whitespace-pre">{line}</span>
              </span>
            );
          })}
        </pre>
      ) : null}

      {instance.rows !== undefined && instance.rows.length > 0 ? (
        <dl className="mt-3 space-y-1.5 text-sm">
          {instance.rows.map((row) => (
            <div key={row.label} className="flex gap-4">
              <dt className="w-32 shrink-0 text-graphite">{row.label}</dt>
              <dd className="text-ink">{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

export function DiagramView({
  diagram,
  onRetell,
}: {
  diagram: StoredDiagram;
  onRetell?: () => void;
}): ReactElement {
  const reactId = useId();
  // 每个实例一个 id 前缀：同页多张图的 id 不冲突
  const idPrefix = `dg${reactId.replace(/[^a-zA-Z0-9]/g, "")}`;
  const safeSvg = useMemo(() => sanitizeSvg(diagram.svg, idPrefix), [diagram.svg, idPrefix]);
  // 大图浮层里的同一张图：换个 id 前缀，避免和主图同页串号
  const zoomSvg = useMemo(() => sanitizeSvg(diagram.svg, `${idPrefix}z`), [diagram.svg, idPrefix]);

  // 只有 kind==="steps" 且有 steps 时才分页
  const steps =
    diagram.kind === "steps" && diagram.steps !== undefined && diagram.steps.length > 0
      ? diagram.steps
      : null;
  const total = steps === null ? 0 : steps.length;
  const [step, setStep] = useState(1);
  // 换了图就回到第 1 页
  useEffect(() => {
    setStep(1);
  }, [diagram.svg, total]);
  const current = total > 0 ? Math.min(Math.max(step, 1), total) : 1;

  // C2 注释：主图 / 大图各一个落点，互不干扰
  const [note, setNote] = useState<NoteState | null>(null);
  const [zoomNote, setZoomNote] = useState<NoteState | null>(null);
  // C5 大图：浮层开关 + 缩放倍率（0.5~3）
  const [zoomOpen, setZoomOpen] = useState(false);
  const [scale, setScale] = useState(1);

  const closeNote = (): void => setNote(null);
  const closeZoomNote = (): void => setZoomNote(null);
  const openZoom = (): void => {
    setNote(null);
    setZoomNote(null);
    setScale(1);
    setZoomOpen(true);
  };
  const closeZoom = (): void => {
    setZoomNote(null);
    setZoomOpen(false);
  };

  // Escape：先关注释，再关大图
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") {
        return;
      }
      if (note !== null) {
        setNote(null);
        return;
      }
      if (zoomNote !== null) {
        setZoomNote(null);
        return;
      }
      if (zoomOpen) {
        closeZoom();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [note, zoomNote, zoomOpen]);

  const hasFigure = diagram.kind === "draw" || diagram.kind === "steps";
  const ariaLabel = diagram.alt ?? diagram.title;

  // 手势翻页（J2）：移动端左右滑动切步
  const touchX = useRef<number | null>(null);

  return (
    <div
      className="rounded-lg border border-hair bg-surface p-4"
      onTouchStart={(e) => {
        touchX.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        const start = touchX.current;
        touchX.current = null;
        if (start == null || !steps || steps.length <= 1) return;
        const dx = (e.changedTouches[0]?.clientX ?? start) - start;
        if (Math.abs(dx) < 50) return; // 够长才算滑动，不误伤滚动
        setStep((s) => Math.max(1, Math.min(steps.length, s + (dx < 0 ? 1 : -1))));
      }}
    >
      {/* 顶部一行：标题 + 右上角小按钮（复述 / 放大） */}
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium text-ink">{diagram.title}</h3>
        <div className="flex shrink-0 items-center gap-2">
          {onRetell ? (
            <button
              type="button"
              onClick={onRetell}
              title="复述"
              aria-label="复述"
              className={TOOL_BTN}
            >
              复述
            </button>
          ) : null}
          {hasFigure && safeSvg !== null ? (
            <button
              type="button"
              onClick={openZoom}
              title="放大查看"
              aria-label="放大"
              className={TOOL_BTN}
            >
              放大
            </button>
          ) : null}
        </div>
      </div>

      {/* 对比表（C4）：表头 items、行 aspect/values、表下结论 */}
      {diagram.kind === "compare" && diagram.compare !== undefined ? (
        <CompareTable compare={diagram.compare} ariaLabel={ariaLabel} />
      ) : null}

      {/* 代码/设置实例（C4）：code 代码块 + rows 设置项 */}
      {diagram.kind === "instance" && diagram.instance !== undefined ? (
        <InstanceView instance={diagram.instance} ariaLabel={ariaLabel} />
      ) : null}

      {/* SVG 区：安全化后插入，窄屏横向可滚动；点 data-note 弹注释，双击进大图 */}
      {hasFigure ? (
        <SvgStage
          safeSvg={safeSvg}
          steps={steps}
          current={current}
          ariaLabel={ariaLabel}
          hostClassName="mt-3 w-full overflow-x-auto"
          note={note}
          onNote={setNote}
          onNoteClose={closeNote}
          onOpenZoom={openZoom}
        />
      ) : null}

      {/* 分页控制条：上一步 / 第 x / N 页 / 下一步 + 步骤点 */}
      {steps !== null ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-hair pt-3">
          <button
            type="button"
            className={NAV_BTN}
            disabled={current <= 1}
            onClick={() => setStep(current - 1)}
          >
            上一步
          </button>
          <div className="flex items-center gap-2">
            <span className="text-xs text-graphite">
              第 {current} / {total} 页
            </span>
            <span className="flex items-center gap-1.5">
              {steps.map((s, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={`第 ${i + 1} 页`}
                  title={s.say}
                  onClick={() => setStep(i + 1)}
                  className={`h-1.5 w-1.5 rounded-full p-0 ${
                    i + 1 === current ? "bg-pine" : "bg-hair"
                  }`}
                />
              ))}
            </span>
          </div>
          <button
            type="button"
            className={NAV_BTN}
            disabled={current >= total}
            onClick={() => setStep(current + 1)}
          >
            下一步
          </button>
        </div>
      ) : null}

      {/* 大图浮层（C5）：居中 90vw 画布，0.5~3 倍缩放、可滚动；浮层内也能弹注释 */}
      {zoomOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="大图查看"
          className="fixed inset-0 z-50 flex flex-col bg-black/60"
        >
          <div className="flex items-center justify-end gap-2 p-3">
            <button
              type="button"
              className={ZOOM_BTN}
              onClick={() => setScale((s) => Math.min(3, s + 0.25))}
            >
              放大 +
            </button>
            <button
              type="button"
              className={ZOOM_BTN}
              onClick={() => setScale((s) => Math.max(0.5, s - 0.25))}
            >
              缩小 −
            </button>
            <button type="button" className={ZOOM_BTN} onClick={() => setScale(1)}>
              复位
            </button>
            <button type="button" className={ZOOM_BTN} onClick={closeZoom}>
              关闭
            </button>
          </div>
          <div className="flex-1 overflow-auto">
            <div
              className="mx-auto"
              style={{ width: "90vw", transform: `scale(${scale})`, transformOrigin: "top left" }}
            >
              <SvgStage
                safeSvg={zoomSvg}
                steps={steps}
                current={current}
                ariaLabel={ariaLabel}
                hostClassName="w-full"
                note={zoomNote}
                onNote={setZoomNote}
                onNoteClose={closeZoomNote}
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
