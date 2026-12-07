// 思维导图布局算法测试：只测 src/graph/mindmap.ts（纯函数，node 环境即可）
import { describe, expect, it } from "vitest";
import {
  COL_GAP,
  NODE_HEIGHT,
  ROW_GAP,
  layoutMindMap,
  type MindmapInput,
} from "../src/graph/mindmap";

// 构造知识点：布局与 kind / understood 无关，统一用 concept
function kp(id: number, text: string, dependsOn: string[] = []): MindmapInput {
  return { id, text, kind: "concept", dependsOn, understood: false };
}

describe("layoutMindMap", () => {
  it("空输入 → 尺寸为 0、无节点", () => {
    expect(layoutMindMap([])).toEqual({ nodes: [], edges: [], width: 0, height: 0 });
  });

  it("单节点 → depth 0、y=0、width=COL_GAP", () => {
    const layout = layoutMindMap([kp(1, "a")]);
    expect(layout.nodes).toHaveLength(1);
    expect(layout.nodes[0]).toMatchObject({
      id: 1,
      label: "a",
      understood: false,
      depth: 0,
      x: 0,
      y: 0,
    });
    expect(layout.width).toBe(COL_GAP);
    expect(layout.height).toBe(ROW_GAP); // 1 行
    expect(layout.edges).toEqual([]);
  });

  it("链式依赖（c 依赖 b，b 依赖 a）→ depth 0/1/2、x 按 COL_GAP 递增", () => {
    // 输入顺序故意打乱，验证先算 depth 再排序
    const layout = layoutMindMap([kp(3, "c", ["b"]), kp(2, "b", ["a"]), kp(1, "a")]);
    // 输出按 (depth, 输入顺序) 排：a、b、c
    expect(layout.nodes.map((node) => node.id)).toEqual([1, 2, 3]);
    expect(layout.nodes[0]).toMatchObject({ depth: 0, x: 0, y: 0 });
    expect(layout.nodes[1]).toMatchObject({ depth: 1, x: COL_GAP, y: ROW_GAP });
    expect(layout.nodes[2]).toMatchObject({ depth: 2, x: 2 * COL_GAP, y: 2 * ROW_GAP });
    expect(layout.width).toBe(3 * COL_GAP);
    expect(layout.height).toBe(3 * ROW_GAP);
  });

  it("兄弟节点 y 连续递增 ROW_GAP、无重叠", () => {
    // a 是根；d、b、c 都依赖 a（输入顺序 d、b、c）
    const layout = layoutMindMap([
      kp(1, "a"),
      kp(4, "d", ["a"]),
      kp(2, "b", ["a"]),
      kp(3, "c", ["a"]),
    ]);
    const siblings = layout.nodes.filter((node) => node.depth === 1).sort((m, n) => m.y - n.y);
    // 同 depth 按输入顺序占行
    expect(siblings.map((node) => node.id)).toEqual([4, 2, 3]);
    for (let i = 1; i < siblings.length; i += 1) {
      const gap = siblings[i].y - siblings[i - 1].y;
      expect(gap).toBe(ROW_GAP); // 连续递增
      expect(gap).toBeGreaterThan(NODE_HEIGHT); // 行距大于节点高度，无重叠
    }
  });

  it("悬空依赖不产生边、不崩，depth 按忽略处理", () => {
    // "不存在"、"幽灵" 都匹配不到节点
    const layout = layoutMindMap([kp(1, "a", ["不存在"]), kp(2, "b", ["幽灵", "a"])]);
    expect(layout.edges).toEqual([{ fromId: 1, toId: 2 }]);
    // 悬空引用忽略：a 无有效依赖，仍是 depth 0 的根
    expect(layout.nodes.find((node) => node.id === 1)?.depth).toBe(0);
    expect(layout.nodes.find((node) => node.id === 2)?.depth).toBe(1);
  });

  it("循环依赖（a 依赖 b、b 依赖 a）不死循环、节点都渲染", () => {
    const items = [kp(1, "a", ["b"]), kp(2, "b", ["a"])];
    const layout = layoutMindMap(items); // 若死循环，用例会超时失败
    expect(layout.nodes).toHaveLength(2);
    expect(layout.nodes.map((node) => node.id).sort((m, n) => m - n)).toEqual([1, 2]);
    for (const node of layout.nodes) {
      expect(Number.isInteger(node.depth)).toBe(true);
      expect(node.depth).toBeGreaterThanOrEqual(0);
    }
    // 环上两个方向各一条边
    expect(layout.edges).toHaveLength(2);
    expect(layout.edges).toContainEqual({ fromId: 1, toId: 2 });
    expect(layout.edges).toContainEqual({ fromId: 2, toId: 1 });
    // 确定性：同一输入两次结果一致
    expect(layoutMindMap(items)).toEqual(layout);
  });

  it("重复边去重", () => {
    const layout = layoutMindMap([kp(1, "a"), kp(2, "b", ["a", "a", "a"])]);
    expect(layout.edges).toEqual([{ fromId: 1, toId: 2 }]);
  });

  it("edges 方向正确：被依赖节点 → 依赖它的节点", () => {
    const layout = layoutMindMap([kp(1, "a"), kp(2, "b", ["a"]), kp(3, "c", ["b"])]);
    expect(layout.edges).toHaveLength(2);
    expect(layout.edges).toContainEqual({ fromId: 1, toId: 2 });
    expect(layout.edges).toContainEqual({ fromId: 2, toId: 3 });
    expect(layout.edges).not.toContainEqual({ fromId: 2, toId: 1 });
    expect(layout.edges).not.toContainEqual({ fromId: 3, toId: 2 });
  });

  it("自依赖视为无效引用：忽略且不出边", () => {
    const layout = layoutMindMap([kp(1, "a", ["a"])]);
    expect(layout.nodes[0]).toMatchObject({ depth: 0, x: 0, y: 0 });
    expect(layout.edges).toEqual([]);
  });
});

describe("无连线时的网格铺开（回归：知识点堆成一列）", () => {
  it("彼此独立的多个知识点排成网格，不挤在一条竖线上", () => {
    const layout = layoutMindMap([kp(1, "a"), kp(2, "b"), kp(3, "c"), kp(4, "d")]);
    expect(layout.edges).toEqual([]);
    // 3 列网格：第 1 行 3 个横排，第 2 行 1 个
    expect(layout.nodes.map((n) => [n.x, n.y])).toEqual([
      [0, 0],
      [COL_GAP, 0],
      [COL_GAP * 2, 0],
      [0, ROW_GAP],
    ]);
    expect(layout.width).toBe(COL_GAP * 3);
    expect(layout.height).toBe(ROW_GAP * 2);
  });

  it("有连线时仍用树布局（不触发网格）", () => {
    const layout = layoutMindMap([kp(1, "a"), kp(2, "b", ["a"])]);
    expect(layout.nodes.map((n) => n.x)).toEqual([0, COL_GAP]);
    expect(layout.width).toBe(COL_GAP * 2);
  });
});
