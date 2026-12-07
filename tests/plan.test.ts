import { describe, expect, it } from "vitest";
import { derivePlanStatus, validatePlan } from "../src/ai/plan";

describe("validatePlan", () => {
  it("接受合法计划并保留节点与边", () => {
    const plan = validatePlan({
      nodes: [
        { id: "a", title: "基础词汇" },
        { id: "b", title: "面试表达", summary: "自我介绍等" },
      ],
      edges: [{ from: "a", to: "b" }],
    });
    expect(plan.nodes).toHaveLength(2);
    expect(plan.edges).toEqual([{ from: "a", to: "b" }]);
  });

  it("拒绝空计划 / 缺 id / 重复 id", () => {
    expect(() => validatePlan({ nodes: [] })).toThrow("至少要有一个节点");
    expect(() => validatePlan({ nodes: [{ id: "", title: "x" }] })).toThrow("id 与 title");
    expect(() =>
      validatePlan({ nodes: [{ id: "a", title: "x" }, { id: "a", title: "y" }] }),
    ).toThrow("重复");
  });

  it("拒绝悬空连线与自环", () => {
    expect(() =>
      validatePlan({ nodes: [{ id: "a", title: "x" }], edges: [{ from: "a", to: "ghost" }] }),
    ).toThrow("不存在的节点");
    expect(() =>
      validatePlan({ nodes: [{ id: "a", title: "x" }], edges: [{ from: "a", to: "a" }] }),
    ).toThrow("自环");
  });

  it("拒绝循环依赖（DAG 强制）", () => {
    expect(() =>
      validatePlan({
        nodes: [
          { id: "a", title: "x" },
          { id: "b", title: "y" },
        ],
        edges: [
          { from: "a", to: "b" },
          { from: "b", to: "a" },
        ],
      }),
    ).toThrow("循环");
  });

  it("重复边去重", () => {
    const plan = validatePlan({
      nodes: [
        { id: "a", title: "x" },
        { id: "b", title: "y" },
      ],
      edges: [
        { from: "a", to: "b" },
        { from: "a", to: "b" },
      ],
    });
    expect(plan.edges).toHaveLength(1);
  });
});

describe("derivePlanStatus", () => {
  const plan = validatePlan({
    nodes: [
      { id: "a", title: "词汇" },
      { id: "b", title: "表达" },
      { id: "c", title: "实战" },
    ],
    edges: [{ from: "a", to: "b" }],
  });

  it("无出题记录时第一个节点为当前", () => {
    const s = derivePlanStatus(plan, []);
    expect(s).toEqual({ a: "current", b: "upcoming", c: "upcoming" });
  });

  it("最近出题节点为当前，更早的为已学，其余未到", () => {
    const s = derivePlanStatus(plan, ["a", "a", "b"]);
    expect(s).toEqual({ a: "visited", b: "current", c: "upcoming" });
  });

  it("重复挂在同一节点不改变派生", () => {
    const s = derivePlanStatus(plan, ["a", "a", "a"]);
    expect(s).toEqual({ a: "current", b: "upcoming", c: "upcoming" });
  });

  it("忽略不在计划里的 nodeId（防脏数据）", () => {
    const s = derivePlanStatus(plan, ["ghost", "a"]);
    expect(s).toEqual({ a: "current", b: "upcoming", c: "upcoming" });
  });

  it("与 LearnHarness 一致：进度与对错无关，只与挂接顺序有关", () => {
    const s = derivePlanStatus(plan, ["c", "a"]);
    expect(s).toEqual({ a: "current", b: "upcoming", c: "visited" });
  });
});
