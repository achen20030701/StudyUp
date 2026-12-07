// 知识思维导图 SVG 渲染：纯展示组件，不请求任何数据，布局全部来自 src/graph/mindmap。
import { useMemo } from "react";
import type { ReactElement } from "react";
import {
  NODE_HEIGHT,
  NODE_WIDTH,
  layoutMindMap,
  type MindmapInput,
  type MindNode,
} from "../graph/mindmap";

// 画布四周留边
const MARGIN = 24;
// 标签最多显示的字符数
// （标签排版见下方 wrapLabel：按框宽折行，不再使用固定字符数截断）
// 节点圆角
const NODE_RADIUS = 8;
// kind 色条宽度
const KIND_BAR_WIDTH = 4;
// 标签字号
const LABEL_FONT_SIZE = 13;

// 设计令牌（src/index.css）对应色值，直接写入 SVG 属性
const SURFACE = "var(--color-surface)"; // surface：普通节点底色（跟随明暗主题）
const HAIR = "var(--color-hair)"; // hair：普通描边、连线
const INK = "var(--color-ink)"; // ink：标签文字
const PINE = "var(--color-pine)"; // pine：已掌握 / 选中描边
const PINE_SOFT = "var(--color-pine-soft)"; // pine-soft：已掌握 / 选中底色

// kind 左侧色条：vocabulary / grammar / usage / concept
const KIND_BAR_COLOR: Record<MindmapInput["kind"], string> = {
  vocabulary: "var(--color-pine)", // pine
  grammar: "var(--color-graphite)", // graphite
  usage: "var(--color-clay)", // clay
  concept: "var(--color-faint)", // faint
};

// 标签排版：先在标点处断句取语义短句，再按框宽折成最多两行，装不下以省略号收尾
const FONT_SIZE = 13;
const MAX_LABEL_LINES = 2;

// 字宽估算：中日韩全角≈字号，西文≈0.55 字号
function charWidth(ch: string): number {
  return (ch.codePointAt(0) ?? 0) > 0xff ? FONT_SIZE : FONT_SIZE * 0.55;
}

function wrapLabel(text: string): string[] {
  const usable = NODE_WIDTH - 22; // 左右各留 11px 内边距
  const chars = Array.from(text); // 按码点切分，避免截断代理对
  // 语义截断：第 6 个字之后遇到标点就停（完整原文见悬停提示与详情面板）
  let cut = chars.length;
  for (let i = 5; i < chars.length; i += 1) {
    if ("，。：；、！？,.;:!?".includes(chars[i])) {
      cut = i + 1;
      break;
    }
  }
  const src = chars.slice(0, cut);
  const all: string[] = [];
  let line = "";
  let width = 0;
  for (const ch of src) {
    const w = charWidth(ch);
    if (width + w > usable && line) {
      all.push(line);
      line = "";
      width = 0;
    }
    line += ch;
    width += w;
  }
  if (line) all.push(line);
  if (all.length === 0) return [""];
  if (all.length <= MAX_LABEL_LINES) return all;
  // 超过两行：第二行收拢其余内容并以省略号收尾（预留省略号宽度，不出框）
  let second = "";
  let width2 = 0;
  let truncated = false;
  for (const ch of all.slice(1).join("")) {
    const w = charWidth(ch);
    if (width2 + w > usable - FONT_SIZE) {
      truncated = true;
      break;
    }
    second += ch;
    width2 += w;
  }
  return [all[0], truncated ? `${second}…` : second];
}

// 连线：左节点右缘 → 右节点左缘的三次贝塞尔曲线
function edgePath(from: MindNode, to: MindNode): string {
  const x1 = from.x + NODE_WIDTH;
  const y1 = from.y + NODE_HEIGHT / 2;
  const x2 = to.x;
  const y2 = to.y + NODE_HEIGHT / 2;
  const curve = Math.max(40, Math.abs(x2 - x1) / 2);
  return `M ${x1} ${y1} C ${x1 + curve} ${y1}, ${x2 - curve} ${y2}, ${x2} ${y2}`;
}

export function MindMapView({
  items,
  onSelect,
  selectedId,
}: {
  items: MindmapInput[];
  onSelect?: (id: number) => void;
  selectedId?: number | null;
}): ReactElement {
  const layout = useMemo(() => layoutMindMap(items), [items]);

  if (layout.nodes.length === 0) {
    return (
      <div className="w-full overflow-auto">
        <p className="py-10 text-center text-sm text-faint">还没有知识点</p>
      </div>
    );
  }

  // id → 节点，供连线查坐标（重复 id 取第一个，与布局一致）
  const nodeById = new Map<number, MindNode>(
    layout.nodes.map((node): [number, MindNode] => [node.id, node]),
  );

  return (
    <div className="w-full overflow-auto">
      <svg
        role="img"
        aria-label="知识思维导图"
        width={layout.width + MARGIN * 2}
        height={layout.height + MARGIN * 2}
        viewBox={`${-MARGIN} ${-MARGIN} ${layout.width + MARGIN * 2} ${layout.height + MARGIN * 2}`}
      >
        {/* 共用节点外形裁剪：色条贴合圆角（局部坐标，所有节点复用） */}
        <defs>
          <clipPath id="mindmap-node-shape">
            <rect width={NODE_WIDTH} height={NODE_HEIGHT} rx={NODE_RADIUS} />
          </clipPath>
        </defs>

        {/* 边画在节点下层 */}
        {layout.edges.map((edge) => {
          const from = nodeById.get(edge.fromId);
          const to = nodeById.get(edge.toId);
          if (!from || !to) return null;
          return (
            <path
              key={`${edge.fromId}->${edge.toId}`}
              d={edgePath(from, to)}
              fill="none"
              stroke={HAIR}
              strokeWidth={1.5}
            />
          );
        })}

        {layout.nodes.map((node) => {
          const selected = selectedId === node.id;
          const emphasized = selected || node.understood;
          return (
            <g
              key={node.id}
              transform={`translate(${node.x} ${node.y})`}
              onClick={() => onSelect?.(node.id)}
              style={{ cursor: "pointer" }}
            >
              <rect width={NODE_WIDTH} height={NODE_HEIGHT} rx={NODE_RADIUS} fill={emphasized ? PINE_SOFT : SURFACE} />
              <rect
                width={KIND_BAR_WIDTH}
                height={NODE_HEIGHT}
                fill={KIND_BAR_COLOR[node.kind]}
                clipPath="url(#mindmap-node-shape)"
              />
              <rect
                width={NODE_WIDTH}
                height={NODE_HEIGHT}
                rx={NODE_RADIUS}
                fill="none"
                stroke={emphasized ? PINE : HAIR}
                strokeWidth={selected ? 2 : 1}
              />
              <title>{node.label}</title>
              <text
                x={KIND_BAR_WIDTH + 12}
                y={NODE_HEIGHT / 2}
                fontSize={LABEL_FONT_SIZE}
                fill={INK}
                dominantBaseline="middle"
              >
                {wrapLabel(node.label).map((line, li, lines) => (
                  <tspan key={li} x={KIND_BAR_WIDTH + 12} dy={li === 0 ? (lines.length > 1 ? -8 : 0) : 16}>
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
