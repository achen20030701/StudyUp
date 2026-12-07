// @vitest-environment jsdom
/**
 * 排版渲染器回归测试：有序编号必须全文连续递增。
 * 背景 bug：每个列表块被浏览器各自从 1 编号，导致"测量"的诊断问题全是 1。
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MarkdownLite } from "../src/components/MarkdownLite";

afterEach(cleanup);

function renderText(input: string): string {
  const { container } = render(<MarkdownLite text={input} />);
  return container.textContent ?? "";
}

describe("有序编号连续性", () => {
  it("空行分隔的编号段落各自成块时仍连续编号（回归：全是 1）", () => {
    const text = renderText("1. 词汇量感觉\n\n2. 考试经历\n\n3. 薄弱环节");
    expect(text).toContain("1. 词汇量感觉");
    expect(text).toContain("2. 考试经历");
    expect(text).toContain("3. 薄弱环节");
    expect(text).not.toContain("1. 考试经历");
    expect(text).not.toContain("2. 薄弱环节");
  });

  it("同一块内的编号列表连续", () => {
    const text = renderText("1. 第一项\n2. 第二项\n3. 第三项");
    expect(text).toContain("1. 第一项");
    expect(text).toContain("2. 第二项");
    expect(text).toContain("3. 第三项");
  });

  it("编号项之间夹着说明文字时编号仍继续", () => {
    const text = renderText("1. 词汇量感觉\n你现在大概认识多少个单词？\n\n2. 考试经历\n考过四级吗？");
    expect(text).toContain("1. 词汇量感觉");
    expect(text).toContain("你现在大概认识多少个单词？");
    expect(text).toContain("2. 考试经历");
    expect(text).not.toContain("1. 考试经历");
  });

  it("模型偷懒每项都写 1 时，渲染层纠正为连续编号", () => {
    const text = renderText("1. 苹果\n\n1. 香蕉\n\n1. 橘子");
    expect(text).toContain("1. 苹果");
    expect(text).toContain("2. 香蕉");
    expect(text).toContain("3. 橘子");
    expect(text).not.toContain("1. 香蕉");
  });

  it("标题会重置编号（新的列表从 1 开始）", () => {
    const text = renderText("1. 甲\n2. 乙\n\n## 第二部分\n\n1. 丙");
    expect(text).toContain("2. 乙");
    expect(text).toContain("1. 丙");
    expect(text).not.toContain("3. 丙");
  });

  it("无序列表不带数字", () => {
    const text = renderText("- 甲\n- 乙");
    expect(text).toContain("甲");
    expect(text).toContain("乙");
    expect(text).not.toContain("1.");
  });

  it("标题的 # 符号被剥掉", () => {
    const text = renderText("### 诊断问题");
    expect(text).toContain("诊断问题");
    expect(text).not.toContain("###");
    expect(text).not.toContain("##");
  });
});

describe("数学公式渲染（KaTeX）", () => {
  it("行内 $x^2$ 渲染为排版公式而不是源码", () => {
    const { container } = render(<MarkdownLite text={"面积是 $x^2$ 平方"} />);
    expect(container.querySelector(".katex")).toBeTruthy();
    expect(container.textContent).not.toContain("$");
  });

  it("块级 $$…$$ 独立成段渲染", () => {
    const { container } = render(<MarkdownLite text={"看这个公式：\n\n$$\\frac{1}{2}$$"} />);
    expect(container.querySelector(".katex-display")).toBeTruthy();
  });

  it("公式渲染失败时原样显示源码不崩", () => {
    const { container } = render(<MarkdownLite text={"$\\frac{$"} />);
    expect(container.textContent).toContain("$");
  });
});
