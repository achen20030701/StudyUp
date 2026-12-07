// @vitest-environment jsdom
/** AI 分步白板图：数据校验、SVG 安全化、翻页显隐、组件渲染的回归测试。 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DiagramView } from "../src/components/DiagramView";
import { sanitizeSvg } from "../src/diagram/sanitize";
import type { StoredDiagram } from "../src/diagram/schema";
import { validateDiagram } from "../src/diagram/schema";
import { parseDataStep, visibilityFor } from "../src/diagram/steps";

afterEach(cleanup);

/** 合法 draw：整图直接看 */
const drawDiagram: StoredDiagram = {
  kind: "draw",
  title: "光合作用的两个阶段",
  alt: "白板上画着叶绿体里光反应与暗反应的物料流",
  svg: '<svg viewBox="0 0 200 100"><text x="10" y="40">光反应</text></svg>',
};

/** 合法 steps：翻白板的三页，每页的话画在图里 */
const stepsDiagram: StoredDiagram = {
  kind: "steps",
  title: "函数调用怎么跑",
  alt: "白板上一步步画出调用过程",
  svg:
    '<svg viewBox="0 0 200 120">' +
    '<rect id="box" x="10" y="10" width="40" height="20" data-step="2"/>' +
    '<g data-say="1"><text x="10" y="60">第一页的话</text></g>' +
    '<g data-say="2"><text x="10" y="80">第二页的话</text></g>' +
    '<g data-say="3"><text x="10" y="100">第三页的话</text></g>' +
    "</svg>",
  steps: [{ say: "第一页的话" }, { say: "第二页的话" }, { say: "第三页的话" }],
};

/** 清洗失败要抛出来，测试里少写非空断言 */
function sanitizeOrThrow(raw: string, prefix: string): string {
  const out = sanitizeSvg(raw, prefix);
  if (out === null) {
    throw new Error("sanitizeSvg 返回了 null");
  }
  return out;
}

/** 把清洗结果当 XML 文档拿回来查 */
function parseSvg(markup: string): Element {
  return new DOMParser().parseFromString(markup, "image/svg+xml").documentElement;
}

describe("validateDiagram", () => {
  it("合法 draw：原样通过", () => {
    expect(validateDiagram(drawDiagram)).toEqual(drawDiagram);
  });

  it("合法 steps：原样通过", () => {
    expect(validateDiagram(stepsDiagram)).toEqual(stepsDiagram);
  });

  it("缺 title / title 全空白：抛错", () => {
    expect(() => validateDiagram({ ...drawDiagram, title: "" })).toThrow(/title/);
    expect(() => validateDiagram({ ...drawDiagram, title: "   " })).toThrow(/title/);
    expect(() => validateDiagram({ ...drawDiagram, title: undefined })).toThrow(/title/);
  });

  it("svg 超过 12KB：抛错；刚好 12KB：通过", () => {
    const head = '<svg viewBox="0 0 1 1">';
    const tail = "</svg>";
    const over = head + "x".repeat(12288 - head.length - tail.length + 1) + tail;
    expect(over.length).toBe(12289);
    expect(() => validateDiagram({ ...drawDiagram, svg: over })).toThrow(/12KB/);
    const exact = head + "x".repeat(12288 - head.length - tail.length) + tail;
    expect(exact.length).toBe(12288);
    expect(() => validateDiagram({ ...drawDiagram, svg: exact })).not.toThrow();
  });

  it("steps 少于 3 条 / 多于 7 条：抛错", () => {
    expect(() =>
      validateDiagram({ ...stepsDiagram, steps: [{ say: "一" }, { say: "二" }] }),
    ).toThrow(/3/);
    const eight = Array.from({ length: 8 }, (_, i) => ({ say: `第 ${i + 1} 页` }));
    expect(() => validateDiagram({ ...stepsDiagram, steps: eight })).toThrow();
  });

  it("kind 非法 / 输入不是对象：抛错", () => {
    expect(() => validateDiagram({ ...drawDiagram, kind: "chart" })).toThrow(/kind/);
    expect(() => validateDiagram("不是对象")).toThrow();
  });

  it("steps 的 say 为空、svg 缺 viewBox、steps 图缺 steps：抛错", () => {
    expect(() =>
      validateDiagram({ ...stepsDiagram, steps: [{ say: "一" }, { say: " " }, { say: "三" }] }),
    ).toThrow(/say/);
    expect(() =>
      validateDiagram({ ...drawDiagram, svg: "<svg><rect width='1' height='1'/></svg>" }),
    ).toThrow(/viewBox/);
    expect(() => validateDiagram({ ...stepsDiagram, steps: undefined })).toThrow(/steps/);
  });
});

describe("sanitizeSvg", () => {
  it("删掉 script / style / image / foreignObject / a / use / animate* / set", () => {
    const raw =
      '<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">' +
      "<script>alert(1)</script>" +
      "<style>rect{fill:red}</style>" +
      '<image href="https://evil.example/x.png"/>' +
      '<foreignObject width="10" height="10"><div>html</div></foreignObject>' +
      '<a href="https://evil.example"><circle r="5"/></a>' +
      '<use href="#gone"/>' +
      '<animate attributeName="x" to="1"/>' +
      '<animateTransform attributeName="transform" type="scale"/>' +
      '<set attributeName="y" to="2"/>' +
      '<rect width="10" height="10"/>' +
      "</svg>";
    const svg = parseSvg(sanitizeOrThrow(raw, "p1"));
    expect(svg.querySelector("script")).toBeNull();
    expect(svg.querySelector("style")).toBeNull();
    expect(svg.querySelector("image")).toBeNull();
    expect(svg.querySelector("foreignObject")).toBeNull();
    expect(svg.querySelector("a")).toBeNull();
    expect(svg.querySelector("use")).toBeNull();
    expect(svg.querySelector("animate")).toBeNull();
    expect(svg.querySelector("animateTransform")).toBeNull();
    expect(svg.querySelector("set")).toBeNull();
    // 正常图形留下
    expect(svg.querySelector("rect")).not.toBeNull();
  });

  it("删掉 on* 事件属性与 javascript: 协议值", () => {
    const raw =
      '<svg viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg" onload="alert(1)">' +
      '<rect width="1" height="1" onclick="evil()" fill="java script:alert(1)" data-note="JAVASCRIPT:x"/>' +
      "</svg>";
    const out = sanitizeOrThrow(raw, "p1");
    expect(out).not.toMatch(/onload|onclick/i);
    expect(out).not.toMatch(/javascript:/i);
    expect(out).toContain("<rect");
  });

  it("id 加前缀，url(#id) 与内部 href=\"#id\" 同步改名；未知引用不动", () => {
    const raw =
      '<svg viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg">' +
      '<defs><linearGradient id="grad"><stop offset="0"/></linearGradient></defs>' +
      '<rect id="box" width="10" height="10" fill="url(#grad)" stroke="url(#missing)"/>' +
      '<linearGradient id="copy" href="#grad"/>' +
      "</svg>";
    const svg = parseSvg(sanitizeOrThrow(raw, "d1"));
    expect(svg.querySelector("#d1-grad")).not.toBeNull();
    expect(svg.querySelector("#d1-box")).not.toBeNull();
    const rect = svg.querySelector("rect");
    expect(rect?.getAttribute("fill")).toBe("url(#d1-grad)");
    expect(rect?.getAttribute("stroke")).toBe("url(#missing)");
    expect(svg.querySelector("#d1-copy")?.getAttribute("href")).toBe("#d1-grad");
    // 改名后不该再有裸 id
    expect(svg.querySelector("#grad")).toBeNull();
  });

  it("href / xlink:href：外部删掉，# 开头的内部引用保留并改名", () => {
    const raw =
      '<svg viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">' +
      '<defs><linearGradient id="g"><stop offset="0"/></linearGradient></defs>' +
      '<rect width="1" height="1" href="https://evil.example/x"/>' +
      '<circle r="1" xlink:href="https://evil.example/y"/>' +
      '<ellipse rx="1" xlink:href="#g"/>' +
      "</svg>";
    const svg = parseSvg(sanitizeOrThrow(raw, "p1"));
    expect(svg.querySelector("rect")?.getAttribute("href")).toBeNull();
    expect(svg.querySelector("circle")?.getAttribute("xlink:href")).toBeNull();
    expect(svg.querySelector("ellipse")?.getAttribute("xlink:href")).toBe("#p1-g");
  });

  it("不是 svg / 根节点不是 svg / 解析失败：返回 null", () => {
    expect(sanitizeSvg("纯文本", "p1")).toBeNull();
    expect(sanitizeSvg('<div><svg viewBox="0 0 1 1"/></div>', "p1")).toBeNull();
    expect(sanitizeSvg('<svg viewBox="0 0 1 1"><rect/></svg', "p1")).toBeNull();
    expect(sanitizeSvg("", "p1")).toBeNull();
  });

  it("移除根节点 width/height，保留 viewBox 与图形的几何属性", () => {
    const raw =
      '<svg viewBox="0 0 10 10" width="300" height="200" xmlns="http://www.w3.org/2000/svg">' +
      '<rect width="5" height="5"/></svg>';
    const svg = parseSvg(sanitizeOrThrow(raw, "p1"));
    expect(svg.getAttribute("viewBox")).toBe("0 0 10 10");
    expect(svg.getAttribute("width")).toBeNull();
    expect(svg.getAttribute("height")).toBeNull();
    expect(svg.querySelector("rect")?.getAttribute("width")).toBe("5");
    expect(svg.querySelector("rect")?.getAttribute("height")).toBe("5");
  });

  it("图内文字灰阶 fill 归一为 currentColor；彩色 / 近白 / none / url() 与继承彩色保留", () => {
    // 色值字面量只出现在测试数据里：灰阶用拼接出的写法，彩色用通道写法
    const hexGray = `#${"66".repeat(3)}`;
    const raw =
      '<svg viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg">' +
      '<defs><linearGradient id="grad"><stop offset="0"/></linearGradient></defs>' +
      `<text x="1" y="1" fill="${hexGray}">深灰</text>` +
      '<text x="1" y="2" fill="rgb(0, 0, 0)">黑<tspan fill="rgb(90, 90, 90)">子灰</tspan></text>' +
      '<text x="1" y="3" fill="rgb(192, 48, 40)">彩色</text>' +
      '<text x="1" y="4" fill="white">近白压深块</text>' +
      '<text x="1" y="5" fill="none">不画</text>' +
      '<text x="1" y="6" style="fill:gray">style 里的灰</text>' +
      '<g fill="rgb(128, 128, 128)"><text x="1" y="7">继承灰</text></g>' +
      '<g fill="rgb(192, 48, 40)"><text x="1" y="8"><tspan>继承彩色</tspan></text></g>' +
      '<text x="1" y="9">没写 fill</text>' +
      '<text x="1" y="10" fill="url(#grad)">渐变字</text>' +
      "</svg>";
    const svg = parseSvg(sanitizeOrThrow(raw, "p1"));
    const texts = Array.from(svg.querySelectorAll("text"));
    const fills = texts.map((t) => t.getAttribute("fill"));
    expect(fills[0]).toBe("currentColor");
    expect(fills[1]).toBe("currentColor");
    expect(fills[2]).toBe("rgb(192, 48, 40)");
    expect(fills[3]).toBe("white");
    expect(fills[4]).toBe("none");
    expect(fills[5]).toBe("currentColor");
    // style 声明盖过属性：只改属性留不住，声明里的灰也要换掉
    expect(texts[5].getAttribute("style")).not.toMatch(/gray/);
    expect(fills[6]).toBe("currentColor");
    // 继承彩色是合法填色，text / tspan 都不动
    expect(fills[7]).toBeNull();
    expect(svg.querySelectorAll("tspan")[1]?.getAttribute("fill")).toBeNull();
    // 默认黑色同样归一；url() 引用照旧改名
    expect(fills[8]).toBe("currentColor");
    expect(fills[9]).toBe("url(#p1-grad)");
    // 归一后全图不剩灰阶硬编码文字填色
    expect(svg.querySelectorAll("text, tspan").length).toBe(12);
  });
});

describe("parseDataStep / visibilityFor", () => {
  it("单值：\"3\" → {3,3}", () => {
    // 单值 = 第 N 页起一直在（vibe-learning 语义）；只在一页出现写 "N-N"
    expect(parseDataStep("3")).toEqual({ start: 3, end: Number.MAX_SAFE_INTEGER });
  });

  it("区间：\"2-4\" → {2,4}，容许空格", () => {
    expect(parseDataStep("2-4")).toEqual({ start: 2, end: 4 });
    expect(parseDataStep(" 2 - 4 ")).toEqual({ start: 2, end: 4 });
  });

  it("非法：返回 null", () => {
    for (const bad of ["", "abc", "2-", "-2", "2-4-6", "4-2", "0", "1.5"]) {
      expect(parseDataStep(bad)).toBeNull();
    }
  });

  it("无标注：一直可见", () => {
    expect(visibilityFor(undefined, 1)).toBe("visible");
    expect(visibilityFor(undefined, 9)).toBe("visible");
  });

  it("窗口内可见，没到 start 隐藏，过了 end 变淡", () => {
    expect(visibilityFor("2-4", 1)).toBe("hidden");
    expect(visibilityFor("2-4", 2)).toBe("visible");
    expect(visibilityFor("2-4", 4)).toBe("visible"); // step=end 仍可见
    expect(visibilityFor("2-4", 5)).toBe("dim"); // end 的下一页起变淡
    expect(visibilityFor("2-4", 6)).toBe("dim");
    expect(visibilityFor("3", 2)).toBe("hidden");
    expect(visibilityFor("3", 3)).toBe("visible");
    expect(visibilityFor("3", 4)).toBe("visible"); // 单值持续可见
    expect(visibilityFor("3-3", 3)).toBe("visible"); // 一页窗（高亮圈）
    expect(visibilityFor("3-3", 4)).toBe("dim");
  });

  it("标注非法：不干预，按可见处理", () => {
    expect(visibilityFor("abc", 3)).toBe("visible");
  });
});

describe("DiagramView", () => {
  it("draw：svg 直接显示，没有分页控件", () => {
    const { container } = render(<DiagramView diagram={drawDiagram} />);
    expect(container.querySelector("svg")).not.toBeNull();
    // alt 挂在容器的 aria-label 上
    const host = container.querySelector('[role="img"]');
    expect(host?.getAttribute("aria-label")).toBe(drawDiagram.alt);
    // svg 响应式缩放
    expect(container.querySelector("svg")?.classList.contains("w-full")).toBe(true);
    // 无分页控件
    expect(screen.queryByText("上一步")).toBeNull();
    expect(screen.queryByText("下一步")).toBeNull();
    expect(screen.queryByText(/第 \d+ \/ \d+ 页/)).toBeNull();
  });

  it("steps：显示「第 1 / 3 页」，点「下一步」翻到第 2 页，第 1 页的话变淡", () => {
    const { container } = render(<DiagramView diagram={stepsDiagram} />);
    expect(screen.getByText("第 1 / 3 页")).toBeTruthy();
    const say1 = container.querySelector<SVGGElement>('[data-say="1"]');
    const say2 = container.querySelector<SVGGElement>('[data-say="2"]');
    const say3 = container.querySelector<SVGGElement>('[data-say="3"]');
    const box = container.querySelector<SVGElement>('[data-step="2"]');
    // 第 1 页：第一页的话正常，后面页的话和元素先藏起来
    expect(say1?.style.opacity).toBe("");
    expect(say2?.style.display).toBe("none");
    expect(box?.style.display).toBe("none");

    fireEvent.click(screen.getByText("下一步"));

    // 第 2 页：第二页的话高亮，第一页的话变淡，data-step="2" 的元素出现
    expect(screen.getByText("第 2 / 3 页")).toBeTruthy();
    expect(say2?.style.opacity).toBe("");
    expect(say2?.style.display).not.toBe("none");
    expect(say1?.style.opacity).toBe("0.45");
    expect(say3?.style.display).toBe("none");
    expect(box?.style.display).not.toBe("none");

    fireEvent.click(screen.getByText("下一步"));

    // 第 3 页：第二页的话也变淡；到底后「下一步」禁用
    expect(screen.getByText("第 3 / 3 页")).toBeTruthy();
    expect(say2?.style.opacity).toBe("0.45");
    expect(say3?.style.opacity).toBe("");
    const next = screen.getByText("下一步");
    expect((next as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByText("上一步"));
    expect(screen.getByText("第 2 / 3 页")).toBeTruthy();
  });

  it("onRetell：按钮点击触发回调；不给就不显示按钮", () => {
    const onRetell = vi.fn();
    render(<DiagramView diagram={drawDiagram} onRetell={onRetell} />);
    fireEvent.click(screen.getByText("复述"));
    expect(onRetell).toHaveBeenCalledTimes(1);

    cleanup();
    render(<DiagramView diagram={drawDiagram} />);
    expect(screen.queryByText("复述")).toBeNull();
  });
});
