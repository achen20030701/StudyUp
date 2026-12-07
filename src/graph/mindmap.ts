// 知识思维导图布局算法：纯函数、不依赖 React，同一输入永远得到同一结果。
// 数据形状与 src/store/db.ts 的 PropositionRecord 对齐（此处独立定义，不改动 db.ts）。

// 输入知识点：dependsOn 用其他知识点的 text 引用，可能悬空
export interface MindmapInput {
  id: number;
  text: string;
  kind: "vocabulary" | "grammar" | "usage" | "concept";
  dependsOn: string[];
  understood: boolean;
}

export interface MindNode {
  id: number;
  label: string;
  kind: MindmapInput["kind"];
  understood: boolean;
  depth: number; // 0 = 无依赖的根
  x: number; // 列位置：depth * COL_GAP
  y: number; // 行位置：连续递增
}

export interface MindEdge {
  fromId: number; // 被依赖的节点（基础节点）
  toId: number; // 依赖它的节点
}

export interface MindmapLayout {
  nodes: MindNode[];
  edges: MindEdge[];
  width: number; // 画布宽（节点坐标 + 节点尺寸留边）
  height: number; // 画布高
}

export const NODE_WIDTH = 240;
export const NODE_HEIGHT = 56;
export const COL_GAP = 300;
export const ROW_GAP = 72;
/** 无连线（彼此独立）时的网格列数 */
export const GRID_COLS = 3;

// 计算思维导图布局
export function layoutMindMap(items: MindmapInput[]): MindmapLayout {
  if (items.length === 0) {
    return { nodes: [], edges: [], width: 0, height: 0 };
  }

  // text → 输入下标；同名文本取第一个，保证引用唯一、结果确定
  const indexByText = new Map<string, number>();
  items.forEach((item, index) => {
    if (!indexByText.has(item.text)) indexByText.set(item.text, index);
  });

  // 依赖下标表：悬空引用、自依赖（不是「其他知识点」）忽略
  const depIndexes: number[][] = items.map((item, selfIndex) => {
    const deps: number[] = [];
    for (const text of item.dependsOn) {
      const depIndex = indexByText.get(text);
      if (depIndex === undefined || depIndex === selfIndex) continue;
      if (!deps.includes(depIndex)) deps.push(depIndex);
    }
    return deps;
  });

  // depth = max(依赖节点 depth + 1)；记忆化 DFS + visiting 环检测
  const depths: number[] = new Array<number>(items.length).fill(-1);
  const visiting = new Set<number>();
  const depthOf = (index: number): number => {
    const cached = depths[index];
    if (cached >= 0) return cached;
    if (visiting.has(index)) return 0; // 遇环按 0 处理，不死循环
    visiting.add(index);
    let depth = 0;
    for (const depIndex of depIndexes[index]) {
      const candidate = depthOf(depIndex) + 1;
      if (candidate > depth) depth = candidate;
    }
    visiting.delete(index);
    depths[index] = depth;
    return depth;
  };
  items.forEach((_, index) => depthOf(index));

  // 排序确定性：先算所有 depth，再按 (depth, 输入顺序) 排 y
  const order = items.map((_, index) => index).sort((a, b) => depths[a] - depths[b] || a - b);
  const nodes: MindNode[] = order.map((index, row) => {
    const item = items[index];
    return {
      id: item.id,
      label: item.text,
      kind: item.kind,
      understood: item.understood,
      depth: depths[index],
      x: depths[index] * COL_GAP,
      y: row * ROW_GAP, // 行号连续递增，全局不重叠
    };
  });

  // edges：被依赖节点 → 依赖它的节点；悬空/自依赖无边，重复边去重
  const edges: MindEdge[] = [];
  const seenEdges = new Set<string>();
  items.forEach((item, selfIndex) => {
    for (const text of item.dependsOn) {
      const depIndex = indexByText.get(text);
      if (depIndex === undefined || depIndex === selfIndex) continue;
      const edge: MindEdge = { fromId: items[depIndex].id, toId: item.id };
      const key = `${edge.fromId}->${edge.toId}`;
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);
      edges.push(edge);
    }
  });

  const maxDepth = depths.reduce((max, depth) => (depth > max ? depth : max), 0);

  // 没有任何连线时（彼此独立的知识点）不排成一列：改为网格铺开，充分利用画布
  if (edges.length === 0 && nodes.length > 1) {
    const cols = Math.min(GRID_COLS, nodes.length);
    const gridNodes = nodes.map((n, i) => ({
      ...n,
      x: (i % cols) * COL_GAP,
      y: Math.floor(i / cols) * ROW_GAP,
    }));
    return {
      nodes: gridNodes,
      edges,
      width: cols * COL_GAP,
      height: Math.ceil(nodes.length / cols) * ROW_GAP,
    };
  }

  return {
    nodes,
    edges,
    width: (maxDepth + 1) * COL_GAP,
    height: nodes.length * ROW_GAP,
  };
}
