/**
 * SVG 安全化：AI 画的图在进页面之前先洗一遍——
 * 去脚本、外部资源、事件属性，id 加前缀防止多张图串号。浏览器 DOMParser；测试用 jsdom。
 */

/** 整棵删掉的元素（防脚本、外部引用与 HTML 混排） */
const DROP_TAGS = new Set(["script", "style", "image", "foreignobject", "a", "set", "use"]);

function shouldDrop(localName: string): boolean {
  const name = localName.toLowerCase();
  // animate*：animate / animateMotion / animateTransform 等动画元素
  return DROP_TAGS.has(name) || name.startsWith("animate");
}

/** 值里带 javascript: 协议（容忍大小写与穿插空白/控制符）→ 危险 */
function hasJsProtocol(value: string): boolean {
  const flat = value.replace(/[\u0000-\u0020]/g, "").toLowerCase();
  return flat.startsWith("javascript:") || flat.includes("url(javascript:");
}

/** 把属性值里的 url(#id) 与整值 #id 引用同步改名 */
function rewriteRefs(value: string, idMap: Map<string, string>): string {
  const out = value.replace(
    /url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g,
    (match: string, _quote: string, id: string): string => {
      const mapped = idMap.get(id);
      return mapped === undefined ? match : `url(#${mapped})`;
    },
  );
  const single = /^#([^#\s]+)$/.exec(out.trim());
  if (single !== null) {
    const mapped = idMap.get(single[1]);
    return mapped === undefined ? out : `#${mapped}`;
  }
  return out;
}

/** 具名灰阶色的通道值（0-255）：只收 CSS 灰名，其余名字不认 */
const GRAY_NAME_LEVEL: Map<string, number> = new Map([
  ["black", 0],
  ["white", 255],
  ["gray", 128],
  ["grey", 128],
  ["silver", 192],
  ["dimgray", 105],
  ["dimgrey", 105],
  ["darkgray", 169],
  ["darkgrey", 169],
  ["lightgray", 211],
  ["lightgrey", 211],
  ["whitesmoke", 245],
  ["gainsboro", 220],
]);

/** 近白灰阶的相对亮度下限：白字压在深色块上是合法用法，归一别碰它 */
const NEAR_WHITE_LUMA = 0.6;

/**
 * 灰阶色值 → 三通道（0-255）；带色相 / 看不懂 → null。
 * 只认具名灰、#rgb / #rrggbb 与 rgb()/rgba() 整数通道，且三通道接近（差 ≤ 12）才算灰阶。
 */
function grayChannels(value: string): [number, number, number] | null {
  const v = value.trim().toLowerCase();
  const named = GRAY_NAME_LEVEL.get(v);
  if (named !== undefined) {
    return [named, named, named];
  }
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v);
  if (hex !== null) {
    const full = hex[1].length === 3 ? hex[1].replace(/./g, "$&$&") : hex[1];
    return [
      parseInt(full.slice(0, 2), 16),
      parseInt(full.slice(2, 4), 16),
      parseInt(full.slice(4, 6), 16),
    ];
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:[,/][^)]*)?\)$/.exec(v);
  if (rgb !== null) {
    return [parseInt(rgb[1], 10), parseInt(rgb[2], 10), parseInt(rgb[3], 10)];
  }
  return null;
}

/** 灰阶色值 → WCAG 相对亮度；彩色 / 未知 → null */
function grayLuma(value: string): number | null {
  const channels = grayChannels(value);
  if (channels === null) {
    return null;
  }
  const [r, g, b] = channels;
  if (Math.max(r, g, b) - Math.min(r, g, b) > 12) {
    return null;
  }
  const lin = (raw: number): number => {
    const c = raw / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** style 属性里的 fill 声明值（没有 → null） */
function styleFillValue(style: string): string | null {
  const m = /(?:^|;)\s*fill\s*:\s*([^;]+)/i.exec(style);
  return m === null ? null : m[1].trim();
}

/** 把 style 里的 fill 声明值换成给定值（没有声明则原样返回） */
function replaceStyleFill(style: string, value: string): string {
  return style.replace(/(^|;)(\s*fill\s*:\s*)[^;]*/i, `$1$2${value}`);
}

/** 元素自身的 fill：style 声明盖过 fill 属性（CSS 优先），都没有 → null */
function ownFill(el: Element): string | null {
  const style = el.getAttribute("style");
  if (style !== null) {
    const styled = styleFillValue(style);
    if (styled !== null && styled !== "") {
      return styled;
    }
  }
  const attr = el.getAttribute("fill");
  return attr !== null && attr.trim() !== "" ? attr.trim() : null;
}

/** 向上找最近的继承 fill（fill 可继承）；一路都没有 → null（SVG 默认黑色） */
function inheritedFill(el: Element): string | null {
  let node: Element | null = el.parentElement;
  while (node !== null) {
    const value = ownFill(node);
    if (value !== null) {
      return value;
    }
    node = node.parentElement;
  }
  return null;
}

/**
 * 图内文字归一成主题色：灰阶硬编码 fill（含 SVG 默认黑色）→ currentColor，
 * 由外层容器的文字色接管，深浅两套主题都不糊。彩色、近白（白字压深色块）、
 * none / url() / var() / 已是主题色的原样保留，不破坏多色示意图的合法填色。
 */
function normalizeTextFill(el: Element): void {
  const value = ownFill(el) ?? inheritedFill(el);
  if (value === null) {
    // 一路没有 fill：SVG 默认黑色，深浅主题必有一边看不见
    el.setAttribute("fill", "currentColor");
    return;
  }
  const lower = value.toLowerCase();
  if (
    lower === "none" ||
    lower === "transparent" ||
    lower === "currentcolor" ||
    lower === "inherit" ||
    lower.startsWith("url(") ||
    lower.startsWith("var(")
  ) {
    return;
  }
  const luma = grayLuma(value);
  if (luma === null || luma >= NEAR_WHITE_LUMA) {
    return;
  }
  const style = el.getAttribute("style");
  if (style !== null && styleFillValue(style) !== null) {
    // style 声明盖过属性：只改属性留不住，得把声明一起换掉
    el.setAttribute("style", replaceStyleFill(style, "currentColor"));
  }
  el.setAttribute("fill", "currentColor");
}

/**
 * 清洗一段 SVG 文本，返回序列化后的 svg 字符串；解析失败或根节点不是 svg → null。
 * - 删元素：script、style、image、foreignObject、a、animate*、set、use；
 * - 删所有 on* 事件属性与 javascript: 协议值；删 href/xlink:href（保留 # 开头的内部引用并改名）；
 * - id → `${idPrefix}-${id}`，url(#id) / href="#id" 引用同步改名；
 * - text/tspan 的灰阶硬编码 fill 归一为 currentColor（图内文字走主题色）；
 * - 保留 viewBox，移除根节点 width/height（响应式缩放）。
 */
export function sanitizeSvg(raw: string, idPrefix: string): string | null {
  if (typeof raw !== "string" || !/<svg[\s/>]/i.test(raw)) {
    return null;
  }
  const doc = new DOMParser().parseFromString(raw, "image/svg+xml");
  if (doc.getElementsByTagName("parsererror").length > 0) {
    return null;
  }
  const root = doc.documentElement;
  if (root === null || root.localName.toLowerCase() !== "svg") {
    return null;
  }

  // 1. 删危险元素（整棵删）
  root.querySelectorAll("*").forEach((el) => {
    if (shouldDrop(el.localName)) {
      el.remove();
    }
  });

  // 2. 先建 id 改名表：id → 前缀-id
  const idMap = new Map<string, string>();
  root.querySelectorAll("[id]").forEach((el) => {
    const id = el.getAttribute("id");
    if (id !== null && id !== "") {
      idMap.set(id, `${idPrefix}-${id}`);
    }
  });

  // 3. 逐个属性：删事件属性 / javascript: / 外部 href，内部引用改名，id 改名
  const all: Element[] = [root, ...Array.from(root.querySelectorAll("*"))];
  for (const el of all) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const value = attr.value;
      if (name.startsWith("on") || hasJsProtocol(value)) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (
        name === "href" ||
        name === "xlink:href" ||
        attr.localName.toLowerCase() === "href"
      ) {
        // 只留 # 开头的内部引用
        if (!value.trim().startsWith("#")) {
          el.removeAttribute(attr.name);
          continue;
        }
      }
      const next = rewriteRefs(value, idMap);
      if (next !== value) {
        el.setAttribute(attr.name, next);
      }
      if (name === "id") {
        const mapped = idMap.get(value);
        if (mapped !== undefined) {
          el.setAttribute(attr.name, mapped);
        }
      }
    }
  }

  // 4. 响应式缩放：保留 viewBox，去掉根节点 width/height
  root.removeAttribute("width");
  root.removeAttribute("height");

  // 5. 图内文字走主题色：灰阶硬编码 fill 归一为 currentColor，交由容器文字色上色
  root.querySelectorAll("text, tspan").forEach((el) => {
    normalizeTextFill(el);
  });

  return new XMLSerializer().serializeToString(root);
}
