// @vitest-environment jsdom
/**
 * 图渲染器增强的回归测试：
 * - C4：compare 对比表 / instance 代码·设置视图（schema 校验 + 渲染）；
 * - C2：SVG 里 data-note 图内注释弹层（点击切换、点空白/Escape 关闭）；
 * - C5：白板大图查看（放大按钮/双击进浮层、缩放限幅、关闭恢复、浮层内注释）；
 * - 既有 draw/steps 行为不受影响。
 */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DiagramView } from "../src/components/DiagramView";
import type { CompareData, InstanceData, StoredDiagram } from "../src/diagram/schema";
import { validateDiagram } from "../src/diagram/schema";

afterEach(cleanup);

/** 查元素，找不到就抛（测试里少写非空断言） */
function mustQuery(root: ParentNode, selector: string): Element {
  const found = root.querySelector(selector);
  if (found === null) {
    throw new Error(`找不到元素：${selector}`);
  }
  return found;
}

/* ---------------- 固定数据 ---------------- */

const compareData: CompareData = {
  items: [{ name: "有氧运动" }, { name: "无氧运动" }],
  rows: [
    { aspect: "场地", values: ["跑步机", "器械区"] },
    { aspect: "强度", values: ["中低", "高"] },
  ],
  bottom: "新手先从有氧打基础。",
};

/** 合法 compare：对比表 + 一句结论（compare/instance 不给 svg，落库归一为 ""） */
const compareDiagram: StoredDiagram = {
  kind: "compare",
  title: "两种训练怎么选",
  alt: "有氧与无氧训练的对比表",
  svg: "",
  compare: compareData,
};

const instanceData: InstanceData = {
  title: "快排的分区",
  lang: "python",
  code: "def partition(xs):\n    return [x for x in xs[1:] if x < xs[0]]",
  marks: [{ line: 2, note: "核心是这行推导" }],
  rows: [{ label: "时间复杂度", value: "平均 O(n log n)" }],
};

/** 合法 instance：代码块 + 行标注 + 设置项 */
const instanceDiagram: StoredDiagram = {
  kind: "instance",
  title: "排序算法的一个实例",
  alt: "分区函数代码与复杂度设置",
  svg: "",
  instance: instanceData,
};

/** 合法 draw：整图直接看，两个元素带 data-note */
const drawDiagram: StoredDiagram = {
  kind: "draw",
  title: "光合作用的两个阶段",
  alt: "白板上画着叶绿体里光反应与暗反应的物料流",
  svg:
    '<svg viewBox="0 0 200 100">' +
    '<text x="10" y="40">光反应</text>' +
    '<circle cx="120" cy="40" r="20" data-note="ATP 在这里合成"/>' +
    '<rect x="20" y="60" width="40" height="20" data-note="这里消耗能量"/>' +
    "</svg>",
};

/** 合法 steps：三页翻白板 */
const stepsDiagram: StoredDiagram = {
  kind: "steps",
  title: "函数调用怎么跑",
  svg:
    '<svg viewBox="0 0 200 120">' +
    '<g data-say="1"><text x="10" y="60">第一页的话</text></g>' +
    '<g data-say="2"><text x="10" y="80">第二页的话</text></g>' +
    '<g data-say="3"><text x="10" y="100">第三页的话</text></g>' +
    "</svg>",
  steps: [{ say: "第一页的话" }, { say: "第二页的话" }, { say: "第三页的话" }],
};

/* ---------------- C4：validateDiagram 对 compare / instance 的校验 ---------------- */

describe("validateDiagram：compare", () => {
  it("合法 compare：原样通过（含 bottom）", () => {
    expect(validateDiagram(compareDiagram)).toEqual(compareDiagram);
  });

  it("compare 缺 compare / 缺 items / 缺 rows：抛错", () => {
    expect(() => validateDiagram({ ...compareDiagram, compare: undefined })).toThrow(/compare/);
    expect(() =>
      validateDiagram({ ...compareDiagram, compare: { rows: compareData.rows } }),
    ).toThrow(/items/);
    expect(() =>
      validateDiagram({ ...compareDiagram, compare: { items: compareData.items } }),
    ).toThrow(/rows/);
    expect(() => validateDiagram({ ...compareDiagram, compare: "不是对象" })).toThrow(/compare/);
  });

  it("列数不在 2..4（1 列 / 5 列）：抛错", () => {
    const one = { items: [{ name: "只有一列" }], rows: [{ aspect: "a", values: ["1"] }] };
    const five = {
      items: [{ name: "a" }, { name: "b" }, { name: "c" }, { name: "d" }, { name: "e" }],
      rows: [{ aspect: "行", values: ["1", "2", "3", "4", "5"] }],
    };
    expect(() => validateDiagram({ ...compareDiagram, compare: one })).toThrow(/2 到 4/);
    expect(() => validateDiagram({ ...compareDiagram, compare: five })).toThrow(/2 到 4/);
  });

  it("rows 的 values 与 items 不对齐：抛错", () => {
    const misaligned = {
      items: [{ name: "A" }, { name: "B" }],
      rows: [{ aspect: "维度", values: ["只有"] }],
    };
    expect(() => validateDiagram({ ...compareDiagram, compare: misaligned })).toThrow(/values/);
    const tooMany = {
      items: [{ name: "A" }, { name: "B" }],
      rows: [{ aspect: "维度", values: ["1", "2", "3"] }],
    };
    expect(() => validateDiagram({ ...compareDiagram, compare: tooMany })).toThrow(/values/);
  });

  it("表头 name / 行首 aspect / 单元格为空：抛错", () => {
    const noName = { items: [{ name: "" }, { name: "B" }], rows: compareData.rows };
    expect(() => validateDiagram({ ...compareDiagram, compare: noName })).toThrow(/name/);
    const noAspect = {
      items: compareData.items,
      rows: [{ aspect: " ", values: ["1", "2"] }],
    };
    expect(() => validateDiagram({ ...compareDiagram, compare: noAspect })).toThrow(/aspect/);
    const emptyCell = {
      items: compareData.items,
      rows: [{ aspect: "维度", values: ["", "2"] }],
    };
    expect(() => validateDiagram({ ...compareDiagram, compare: emptyCell })).toThrow(/values/);
  });

  it("compare 不需要 svg（缺省归一为 \"\"）；draw/steps 仍然必填", () => {
    expect(validateDiagram({ ...compareDiagram, svg: "" }).svg).toBe("");
    expect(() => validateDiagram({ ...drawDiagram, svg: undefined })).toThrow(/svg/);
    expect(() => validateDiagram({ ...stepsDiagram, svg: undefined })).toThrow(/svg/);
  });
});

describe("validateDiagram：instance", () => {
  it("合法 instance：code+marks 通过；只有 rows 也通过", () => {
    expect(validateDiagram(instanceDiagram)).toEqual(instanceDiagram);
    const rowsOnly = {
      kind: "instance",
      title: "只给设置项",
      svg: "",
      instance: { rows: [{ label: "学习间隔", value: "1 天" }] },
    };
    expect(() => validateDiagram(rowsOnly)).not.toThrow();
    expect(validateDiagram(rowsOnly).instance?.rows).toEqual([{ label: "学习间隔", value: "1 天" }]);
  });

  it("缺 instance / code 与 rows 都没有：抛错", () => {
    expect(() => validateDiagram({ ...instanceDiagram, instance: undefined })).toThrow(/instance/);
    expect(() =>
      validateDiagram({ ...instanceDiagram, instance: { title: "什么都没有" } }),
    ).toThrow(/至少/);
  });

  it("marks 行号越界（超出 code 行数）/ 行号非法：抛错", () => {
    const outOfRange = {
      ...instanceData,
      marks: [{ line: 3, note: "越界了" }],
    };
    expect(() => validateDiagram({ ...instanceDiagram, instance: outOfRange })).toThrow(/line/);
    const zero = { ...instanceData, marks: [{ line: 0, note: "行号从 1 起" }] };
    expect(() => validateDiagram({ ...instanceDiagram, instance: zero })).toThrow(/line/);
    const notInteger = { ...instanceData, marks: [{ line: 1.5, note: "小数行号" }] };
    expect(() => validateDiagram({ ...instanceDiagram, instance: notInteger })).toThrow(/line/);
  });

  it("没有 code 却给 marks：抛错", () => {
    const orphan = {
      rows: [{ label: "a", value: "b" }],
      marks: [{ line: 1, note: "没代码标什么" }],
    };
    expect(() => validateDiagram({ ...instanceDiagram, instance: orphan })).toThrow(/marks/);
  });

  it("code 超过 10 行：抛错；正好 10 行：通过", () => {
    const eleven = Array.from({ length: 11 }, (_, i) => `line${i + 1}`).join("\n");
    expect(() =>
      validateDiagram({ ...instanceDiagram, instance: { code: eleven } }),
    ).toThrow(/10/);
    const ten = Array.from({ length: 10 }, (_, i) => `line${i + 1}`).join("\n");
    expect(() =>
      validateDiagram({ ...instanceDiagram, instance: { code: ten } }),
    ).not.toThrow();
  });

  it("既有 kind 不受影响：steps 的规则保持不变", () => {
    expect(() => validateDiagram(stepsDiagram)).not.toThrow();
    expect(() => validateDiagram({ ...stepsDiagram, steps: undefined })).toThrow(/steps/);
    const two = { ...stepsDiagram, steps: [{ say: "一" }, { say: "二" }] };
    expect(() => validateDiagram(two)).toThrow(/3/);
    expect(() => validateDiagram(drawDiagram)).not.toThrow();
  });
});

/* ---------------- C4：compare 表格渲染 ---------------- */

describe("DiagramView：compare 表格", () => {
  it("表头 = items、行首列 = aspect（graphite）、单元格 = values、表下结论加粗", () => {
    const { container } = render(<DiagramView diagram={compareDiagram} />);

    // 表头：items[].name，text-sm font-medium
    for (const name of ["有氧运动", "无氧运动"]) {
      const th = screen.getByRole("columnheader", { name });
      expect(th.className).toContain("text-sm");
      expect(th.className).toContain("font-medium");
    }

    // 行首列 = aspect，graphite
    const aspect = screen.getByText("场地");
    expect(aspect.className).toContain("text-graphite");
    expect(screen.getByText("强度")).toBeTruthy();

    // 单元格 = values
    expect(screen.getByText("跑步机")).toBeTruthy();
    expect(screen.getByText("器械区")).toBeTruthy();
    expect(screen.getByText("中低")).toBeTruthy();
    expect(screen.getByText("高")).toBeTruthy();

    // bottom：表下一行结论，text-sm text-ink 加粗
    const bottom = screen.getByText("新手先从有氧打基础。");
    expect(bottom.className).toContain("text-sm");
    expect(bottom.className).toContain("text-ink");
    expect(bottom.className).toContain("font-bold");

    // 发丝线分隔、surface 底、无斑马纹
    const table = mustQuery(container, "table");
    expect(table.className).toContain("bg-surface");
    for (const row of container.querySelectorAll("tbody tr")) {
      expect(row.className).toContain("border-hair");
      expect(row.className).not.toContain("bg-");
    }

    // alt/title 处理同现有：role="img" + aria-label
    const host = mustQuery(container, '[role="img"]');
    expect(host.getAttribute("aria-label")).toBe(compareDiagram.alt);

    // 对比表没有 SVG 与代码块
    expect(container.querySelector("svg")).toBeNull();
    expect(container.querySelector("pre")).toBeNull();
  });

  it("没有 bottom 就不渲染结论行", () => {
    const noBottom: StoredDiagram = {
      ...compareDiagram,
      compare: { items: compareData.items, rows: compareData.rows },
    };
    render(<DiagramView diagram={noBottom} />);
    expect(screen.queryByText("新手先从有氧打基础。")).toBeNull();
    expect(screen.getByText("跑步机")).toBeTruthy();
  });
});

/* ---------------- C4：instance 代码块 / 设置项渲染 ---------------- */

describe("DiagramView：instance 视图", () => {
  it("code 渲染 <pre> 代码块；marks 行整行高亮并在行号位显示 note 小标", () => {
    const { container } = render(<DiagramView diagram={instanceDiagram} />);

    const pre = mustQuery(container, "pre");
    for (const cls of ["font-mono", "text-[13px]", "bg-paper", "rounded-lg"]) {
      expect(pre.className).toContain(cls);
    }

    // 两行代码都在
    expect(screen.getByText("def partition(xs):")).toBeTruthy();
    const markedCode = screen.getByText("return [x for x in xs[1:] if x < xs[0]]");

    // marks 行整行 bg-pine-soft/60
    const markedRow = markedCode.parentElement;
    expect(markedRow?.className).toContain("bg-pine-soft/60");

    // note 小标出现在行号位（同一行的行号槽里）
    const badge = screen.getByText("核心是这行推导");
    expect(markedRow?.contains(badge)).toBe(true);
    expect(badge.className).toContain("text-pine");
  });

  it("未标注行不高亮；rows 形式渲染 label/value 两列", () => {
    render(<DiagramView diagram={instanceDiagram} />);
    const plainCode = screen.getByText("def partition(xs):");
    const plainRow = plainCode.parentElement;
    expect(plainRow?.className).not.toContain("bg-pine-soft/60");

    // 设置项两列：label 次要色、value 主文字
    const label = screen.getByText("时间复杂度");
    expect(label.className).toContain("text-graphite");
    expect(screen.getByText("平均 O(n log n)")).toBeTruthy();
  });

  it("instance 的 title/lang 小标 + alt 处理同现有", () => {
    const { container } = render(<DiagramView diagram={instanceDiagram} />);
    expect(screen.getByText("快排的分区")).toBeTruthy();
    expect(screen.getByText("python")).toBeTruthy();
    const host = mustQuery(container, '[role="img"]');
    expect(host.getAttribute("aria-label")).toBe(instanceDiagram.alt);
  });

  it("只有 rows 没 code：不渲染 <pre>，只渲染设置项", () => {
    const rowsOnly: StoredDiagram = {
      kind: "instance",
      title: "只给设置项",
      alt: "复习设置",
      svg: "",
      instance: { rows: [{ label: "学习间隔", value: "1 天" }] },
    };
    const { container } = render(<DiagramView diagram={rowsOnly} />);
    expect(container.querySelector("pre")).toBeNull();
    expect(screen.getByText("学习间隔")).toBeTruthy();
    expect(screen.getByText("1 天")).toBeTruthy();
  });
});

/* ---------------- C2：图内注释弹层（data-note） ---------------- */

describe("DiagramView：图内注释弹层", () => {
  it("点 data-note 弹注释卡片（surface 底 + 发丝线 + rounded-lg + max-w-xs）", () => {
    const { container } = render(<DiagramView diagram={drawDiagram} />);
    fireEvent.click(mustQuery(container, '[data-note="ATP 在这里合成"]'));

    const card = screen.getByText("ATP 在这里合成");
    for (const cls of ["absolute", "bg-surface", "border-hair", "rounded-lg", "max-w-xs"]) {
      expect(card.className).toContain(cls);
    }
  });

  it("再点其他 data-note 切换内容；点空白处关闭", () => {
    const { container } = render(<DiagramView diagram={drawDiagram} />);
    fireEvent.click(mustQuery(container, '[data-note="ATP 在这里合成"]'));
    expect(screen.getByText("ATP 在这里合成")).toBeTruthy();

    // 切换到另一个注释
    fireEvent.click(mustQuery(container, '[data-note="这里消耗能量"]'));
    expect(screen.getByText("这里消耗能量")).toBeTruthy();
    expect(screen.queryByText("ATP 在这里合成")).toBeNull();

    // 点图里的空白（没有 data-note 的元素）→ 关闭
    fireEvent.click(mustQuery(container, "text"));
    expect(screen.queryByText("这里消耗能量")).toBeNull();
  });

  it("Escape 关闭注释", () => {
    const { container } = render(<DiagramView diagram={drawDiagram} />);
    fireEvent.click(mustQuery(container, '[data-note="ATP 在这里合成"]'));
    expect(screen.getByText("ATP 在这里合成")).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByText("ATP 在这里合成")).toBeNull();
  });
});

/* ---------------- C5：白板大图查看 ---------------- */

describe("DiagramView：大图查看", () => {
  it("「放大」打开浮层（fixed inset-0 z-50 bg-black/60），四个按钮齐全", () => {
    render(<DiagramView diagram={drawDiagram} />);
    fireEvent.click(screen.getByRole("button", { name: "放大" }));

    const dialog = screen.getByRole("dialog");
    for (const cls of ["fixed", "inset-0", "z-50", "bg-black/60"]) {
      expect(dialog.className).toContain(cls);
    }
    expect(within(dialog).getByRole("button", { name: "放大 +" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "缩小 −" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "复位" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "关闭" })).toBeTruthy();

    // 居中显示同一张图
    expect(within(dialog).getByText("光反应")).toBeTruthy();
  });

  it("「放大 +」「缩小 −」限幅 0.5~3，「复位」回到 1", () => {
    render(<DiagramView diagram={drawDiagram} />);
    fireEvent.click(screen.getByRole("button", { name: "放大" }));
    const dialog = screen.getByRole("dialog");

    // 浮层画布：role="img" 的祖父节点挂 transform
    const canvas = mustQuery(dialog, '[role="img"]').parentElement?.parentElement ?? null;
    if (canvas === null) {
      throw new Error("找不到大图画布");
    }
    expect(canvas.style.transform).toBe("scale(1)");

    fireEvent.click(within(dialog).getByRole("button", { name: "放大 +" }));
    expect(canvas.style.transform).toBe("scale(1.25)");
    fireEvent.click(within(dialog).getByRole("button", { name: "复位" }));
    expect(canvas.style.transform).toBe("scale(1)");

    // 一直缩小到下限 0.5
    for (let i = 0; i < 6; i += 1) {
      fireEvent.click(within(dialog).getByRole("button", { name: "缩小 −" }));
    }
    expect(canvas.style.transform).toBe("scale(0.5)");

    // 一直放大到上限 3
    for (let i = 0; i < 12; i += 1) {
      fireEvent.click(within(dialog).getByRole("button", { name: "放大 +" }));
    }
    expect(canvas.style.transform).toBe("scale(3)");
  });

  it("「关闭」恢复：浮层消失，原图与「放大」按钮还在", () => {
    const { container } = render(<DiagramView diagram={drawDiagram} />);
    fireEvent.click(screen.getByRole("button", { name: "放大" }));
    expect(screen.getByRole("dialog")).toBeTruthy();

    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "关闭" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();
    expect(screen.getByRole("button", { name: "放大" })).toBeTruthy();
  });

  it("双击图也进入大图；浮层内点 data-note 也能弹注释，Escape 先关注释再关浮层", () => {
    const { container } = render(<DiagramView diagram={drawDiagram} />);
    fireEvent.doubleClick(mustQuery(container, "svg"));
    const dialog = screen.getByRole("dialog");

    // 浮层内也能弹 C2 注释
    fireEvent.click(mustQuery(dialog, '[data-note="ATP 在这里合成"]'));
    expect(within(dialog).getByText("ATP 在这里合成")).toBeTruthy();

    // 第一次 Escape：只关注释，浮层还在
    fireEvent.keyDown(document, { key: "Escape" });
    expect(within(dialog).queryByText("ATP 在这里合成")).toBeNull();
    expect(screen.queryByRole("dialog")).not.toBeNull();

    // 第二次 Escape：关浮层
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();
  });
});

/* ---------------- 既有 kinds 不受影响 ---------------- */

describe("既有 kind 不受影响", () => {
  it("draw 一张照常渲染：svg 直出、无表格/代码块/浮层", () => {
    const { container } = render(<DiagramView diagram={drawDiagram} />);
    expect(container.querySelector("svg")).not.toBeNull();
    expect(container.querySelector("table")).toBeNull();
    expect(container.querySelector("pre")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();

    const host = mustQuery(container, '[role="img"]');
    expect(host.getAttribute("aria-label")).toBe(drawDiagram.alt);
    expect(mustQuery(container, "svg").classList.contains("w-full")).toBe(true);
  });

  it("steps 照常翻页（第 1 / 3 页 → 下一步 → 第 2 / 3 页）", () => {
    const { container } = render(<DiagramView diagram={stepsDiagram} />);
    expect(screen.getByText("第 1 / 3 页")).toBeTruthy();
    const say1 = container.querySelector('[data-say="1"]');
    const say2 = container.querySelector('[data-say="2"]');
    expect(say1?.getAttribute("style") ?? "").not.toContain("none");
    expect(say2?.getAttribute("style") ?? "").toContain("display: none");

    fireEvent.click(screen.getByText("下一步"));
    expect(screen.getByText("第 2 / 3 页")).toBeTruthy();
  });
});
