/**
 * 学习计划面板：书签目录（kicker 题头 + 节点列表 + 当前节点松绿标记）+ 依赖关系图。
 * 进度不存储、只从出题挂接的 nodeId 派生（借鉴 LearnHarness）：
 * 已学=更早挂过、在学=最近挂过、未到=其余。
 */
import { useMemo } from "react";
import {
  derivePlanStatus,
  type PlanData,
  type PlanNodeStatus,
} from "../ai/plan";
import { MindMapView } from "./MindMapView";

const STATUS_LABEL: Record<PlanNodeStatus, string> = {
  visited: "已学",
  current: "在学",
  upcoming: "未到",
};

/** 按消息顺序收集出题挂接的节点 id */
export function collectTaggedNodeIds(messages: { quizzes?: { nodeId?: string }[] }[]): string[] {
  const out: string[] = [];
  for (const m of messages) {
    for (const q of m.quizzes ?? []) {
      if (q.nodeId) out.push(q.nodeId);
    }
  }
  return out;
}

export function PlanPanel({
  plan,
  taggedNodeIds,
  onClose,
  onJump,
}: {
  plan: PlanData;
  /** 按消息顺序的出题 nodeId 序列 */
  taggedNodeIds: string[];
  onClose: () => void;
  /** 点击节点直达该节点首次出题的位置（书签跳转）；缺省则只展示 */
  onJump?: (nodeId: string) => void;
}) {
  const status = useMemo(() => derivePlanStatus(plan, taggedNodeIds), [plan, taggedNodeIds]);
  const titleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of plan.nodes) map.set(n.id, n.title);
    return map;
  }, [plan]);

  // 复用思维导图渲染：已学=绿色，当前=高亮
  const mindItems = plan.nodes.map((n, i) => ({
    id: i + 1,
    text: n.title,
    kind: "concept" as const,
    dependsOn: plan.edges.filter((e) => e.to === n.id).map((e) => titleById.get(e.from) ?? e.from),
    understood: status[n.id] === "visited",
  }));
  const currentIndex = plan.nodes.findIndex((n) => status[n.id] === "current");

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <h2 className="kicker">学 习 计 划</h2>
        <button
          onClick={onClose}
          className="rounded-full px-2 py-1 text-xs text-faint transition-colors hover:text-graphite"
        >
          收起
        </button>
      </div>

      {plan.edges.length > 0 ? (
        <div className="mt-3">
          <MindMapView items={mindItems} selectedId={currentIndex >= 0 ? currentIndex + 1 : null} />
        </div>
      ) : null}

      {/* 书签目录：点节点直达该节点的讲解，虚线引导 + 当前节点松绿标记 */}
      <ol className="mt-3">
        {plan.nodes.map((n) => {
          const s = status[n.id];
          return (
            <li key={n.id}>
              <button
                type="button"
                onClick={() => onJump?.(n.id)}
                className="rule-dot flex w-full items-center gap-2.5 py-2 text-left"
              >
                <span
                  className={`shrink-0 rounded-full ${
                    s === "visited"
                      ? "h-1.5 w-1.5 bg-pine"
                      : s === "current"
                        ? "h-2 w-2 bg-pine ring-4 ring-pine-soft"
                        : "h-1.5 w-1.5 bg-hair"
                  }`}
                />
                <span
                  className={`min-w-0 flex-1 truncate text-[13px] leading-snug ${
                    s === "upcoming" ? "text-faint" : s === "current" ? "font-medium text-pine" : "text-graphite"
                  }`}
                >
                  {n.title}
                </span>
                <span className={`shrink-0 text-[11px] ${s === "current" ? "text-pine" : "text-faint"}`}>
                  {STATUS_LABEL[s]}
                </span>
              </button>
              {n.summary ? (
                <p className="pb-2 pl-[1.45rem] text-xs leading-relaxed text-graphite">{n.summary}</p>
              ) : null}
            </li>
          );
        })}
      </ol>

      <p className="mt-4 text-xs text-faint">进度随教学推进自动更新：绿色=已学，高亮=正在学。</p>
    </div>
  );
}
