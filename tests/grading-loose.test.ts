import { describe, expect, it } from "vitest";
import { answersMatch, normalizeLoose } from "../src/practice/check";

describe("宽松判分（内容对就该算对，逗号句号不搅局）", () => {
  it("标点差异不影响对错", () => {
    expect(answersMatch("是的。", "是的")).toBe(true);
    expect(answersMatch("a, b", "a、b")).toBe(true);
    expect(answersMatch("x²+5x+6。", "x²+5x+6")).toBe(true);
  });

  it("脱字上标与真上标等价：x^2 ≡ x²", () => {
    expect(answersMatch("x^2+5x+6", "x²+5x+6")).toBe(true);
    expect(answersMatch("x^(-1)", "x⁻¹")).toBe(true);
    expect(answersMatch("10^-3", "10⁻³")).toBe(true);
  });

  it("运算符归一：×≡*、÷≡/、全角≡半角", () => {
    expect(answersMatch("6×2=12", "6*2＝12")).toBe(true);
    expect(answersMatch("6÷3=2", "6/3=2")).toBe(true);
  });

  it("运算符必须区分：x+1 ≠ x-1", () => {
    expect(answersMatch("x+1", "x-1")).toBe(false);
    expect(answersMatch("6+2", "6-2")).toBe(false);
    expect(answersMatch("a≤b", "a≥b")).toBe(false);
  });

  it("空答案不算对", () => {
    expect(answersMatch("", "")).toBe(false);
    expect(answersMatch("  ", "。")).toBe(false);
  });

  it("normalizeLoose 保留字母数字与运算符", () => {
    expect(normalizeLoose("（x + 1），")).toBe("x+1");
    expect(normalizeLoose("x^2")).toBe("x²");
  });
});
