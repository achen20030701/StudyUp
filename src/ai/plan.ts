/**
 * 学习计划（树）：节点 + 依赖边，借鉴 LearnHarness 的 plan-tree 设计——
 * 进度不存储、只从「出题挂接的 nodeId」派生（current / visited / upcoming）。
 */

export interface PlanNode {
  /** 稳定标识（AI 自定，如 "vocab-base"），出题时引用 */
  id: string;
  title: string;
  summary?: string;
}

export interface PlanEdge {
  /** 前置节点 id */
  from: string;
  /** 依赖它的节点 id */
  to: string;
}

export interface PlanData {
  nodes: PlanNode[];
  edges: PlanEdge[];
}

export type PlanNodeStatus = "visited" | "current" | "upcoming";

/**
 * 校验计划合法性：
 * - 节点 id 非空且唯一；title 非空
 * - 边的两端都必须是已定义节点；去重；禁自环
 * - 必须无环（DAG）
 * 合法返回去重后的 PlanData，非法抛 Error（中文原因，可直接回传给模型重试）。
 */
export function validatePlan(input: { nodes?: unknown; edges?: unknown }): PlanData {
  const rawNodes = Array.isArray(input.nodes) ? input.nodes : [];
  const nodes: PlanNode[] = [];
  const seenIds = new Set<string>();
  for (const n of rawNodes) {
    const raw = n as PlanNode | undefined;
    const id = typeof raw?.id === "string" ? raw.id.trim() : "";
    const title = typeof raw?.title === "string" ? raw.title.trim() : "";
    const summary = typeof raw?.summary === "string" ? raw.summary.trim() : undefined;
    if (!id || !title) throw new Error("计划节点必须有 id 与 title。");
    if (seenIds.has(id)) throw new Error(`计划节点 id 重复：${id}`);
    seenIds.add(id);
    nodes.push({ id, title, summary });
  }
  if (nodes.length === 0) throw new Error("计划至少要有一个节点。");

  const rawEdges = Array.isArray(input.edges) ? input.edges : [];
  const edges: PlanEdge[] = [];
  const seenPairs = new Set<string>();
  for (const e of rawEdges) {
    const raw = e as PlanEdge | undefined;
    const from = typeof raw?.from === "string" ? raw.from.trim() : "";
    const to = typeof raw?.to === "string" ? raw.to.trim() : "";
    if (!from || !to) continue;
    if (from === to) throw new Error(`计划里存在自环：${from}`);
    if (!seenIds.has(from) || !seenIds.has(to)) {
      throw new Error(`计划连线引用了不存在的节点：${from} → ${to}`);
    }
    const key = `${from}\u0000${to}`;
    if (seenPairs.has(key)) continue;
    seenPairs.add(key);
    edges.push({ from, to });
  }

  // 环检测（DFS 三色标记）
  const adj = new Map<string, string[]>();
  for (const n of nodes) adj.set(n.id, []);
  for (const e of edges) adj.get(e.from)!.push(e.to);
  const state = new Map<string, 0 | 1 | 2>(); // 0 未访问 1 访问中 2 完成
  const visit = (id: string): void => {
    const s = state.get(id) ?? 0;
    if (s === 1) throw new Error("计划依赖存在循环，无法成树。");
    if (s === 2) return;
    state.set(id, 1);
    for (const next of adj.get(id) ?? []) visit(next);
    state.set(id, 2);
  };
  for (const n of nodes) visit(n.id);

  return { nodes, edges };
}

/**
 * 派生计划进度（借鉴 LearnHarness：只派生、不存储）：
 * - current：出题序列中最后一个挂了 nodeId 的节点
 * - visited：更早挂过的节点
 * - upcoming：其余
 * 入参 quizzes 按「消息顺序」排列（可含未挂 nodeId 的题，忽略即可）。
 */
export function derivePlanStatus(
  plan: PlanData,
  taggedNodeIds: string[],
): Record<string, PlanNodeStatus> {
  const status: Record<string, PlanNodeStatus> = {};
  for (const n of plan.nodes) status[n.id] = "upcoming";
  const valid = taggedNodeIds.filter((id) => status[id] !== undefined);
  valid.forEach((id, i) => {
    status[id] = i === valid.length - 1 ? "current" : "visited";
  });
  // 没有任何出题记录：第一个节点视为当前
  if (valid.length === 0 && plan.nodes.length > 0) {
    status[plan.nodes[0].id] = "current";
  }
  return status;
}
