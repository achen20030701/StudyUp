/**
 * 翻页显隐的纯函数：解析元素上的 data-step 页码窗口，算出它在当前页显示成什么样。
 * 不碰 DOM，方便单测；DOM 操作在 DiagramView 里。
 */

/** 闭区间页码窗口（页码从 1 起） */
export interface StepWindow {
  start: number;
  end: number;
}

/**
 * 解析 data-step："3" → {3,3}；"2-4" → {2,4}；非法 → null。
 * 非法包括：非数字、缺端点、页码小于 1、end < start。
 */
export function parseDataStep(value: string): StepWindow | null {
  const m = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(value);
  if (m === null) {
    return null;
  }
  const start = Number(m[1]);
  // 单值 = 第 start 页起一直在（vibe-learning 语义）；只在一页出现写 "N-N"
  const end = m[2] === undefined ? Number.MAX_SAFE_INTEGER : Number(m[2]);
  if (start < 1 || end < 1 || end < start) {
    return null;
  }
  return { start, end };
}

/**
 * 元素在某一页的显隐：
 * - 无标注 = 一直可见；
 * - step 在窗口内 → "visible"；
 * - 过了 end → "dim"（半透明：之前的元素变淡，而不是消失）；
 * - 没到 start → "hidden"。
 * 标注坏了（非法）时不干预，按一直可见处理，别把内容弄丢。
 */
export function visibilityFor(
  attr: string | undefined,
  step: number,
): "visible" | "hidden" | "dim" {
  if (attr === undefined) {
    return "visible";
  }
  const win = parseDataStep(attr);
  if (win === null) {
    return "visible";
  }
  if (step < win.start) {
    return "hidden";
  }
  if (step > win.end) {
    return "dim";
  }
  return "visible";
}
