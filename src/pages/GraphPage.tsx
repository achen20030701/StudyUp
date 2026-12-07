/**
 * 知识图谱页（方案 B · 学习手帐）：左学科目录 / 中纲目正文 / 右页边详注。
 * - 三栏书页结构：学科侧栏是安静文字行（当前项左侧 pine 粗线）；中栏页首 kicker + 衬线标题，
 *   层分组（基础/进阶/应用）用 kicker + .rule-line，概念卡片去盒子化为书页正文行
 *   （衬线短标题 + graphite 摘要），依赖缩进用左侧细竖线，hover 才现浅底；
 * - 右栏为页边批注（.margin-note + kicker「详　注」）；类别 chips 为书签式细边框胶囊，
 *   视图切换为安静小字；窄屏三栏上下堆叠。
 * - 颜色一律走 @theme 令牌，深浅色两用，零写死色；交互（学科单选/类别筛选/折叠分组/
 *   点击选中/详情联动/添加入口）全保留。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  deleteProposition,
  listPropositions,
  listTracks,
  setUnderstood,
  updateProposition,
  type PropositionRecord,
  type TrackRecord,
} from "../store/db";

type Kind = PropositionRecord["kind"];

const KIND_LABEL: Record<Kind, string> = {
  vocabulary: "词汇",
  grammar: "语法",
  usage: "用法",
  concept: "概念",
  formula: "公式",
  method: "方法",
  pitfall: "易错点",
};

/** 类别随学科自适应（方案一）：英语与理科用不同分类法 */
const KINDS_BY_TRACK: Record<TrackRecord["kind"], Kind[]> = {
  english: ["vocabulary", "grammar", "usage", "concept"],
  general: ["concept", "formula", "method", "pitfall"],
};

/** 语义短标题：首个语义标点处断句为标题，其余作摘要；无标点则截 16 字 */
function splitTitle(text: string): { title: string; summary: string } {
  const chars = Array.from(text);
  let cut = -1;
  for (let i = 4; i < chars.length; i += 1) {
    if ("，。：；、！？,.;:!?".includes(chars[i])) {
      cut = i;
      break;
    }
  }
  if (cut >= 0) {
    return {
      title: chars.slice(0, cut).join("").trim(),
      summary: chars.slice(cut + 1).join("").trim(),
    };
  }
  if (chars.length <= 16) return { title: text, summary: "" };
  return { title: `${chars.slice(0, 16).join("")}…`, summary: "" };
}

/** 依赖深度：无依赖=0，逐级加深；环安全 */
function computeDepths(items: PropositionRecord[]): Map<number, number> {
  const byText = new Map<string, PropositionRecord>();
  for (const it of items) byText.set(it.text, it);
  const depths = new Map<number, number>();
  const visiting = new Set<number>();
  const depthOf = (it: PropositionRecord): number => {
    if (it.id == null) return 0;
    const cached = depths.get(it.id);
    if (cached !== undefined) return cached;
    if (visiting.has(it.id)) return 0;
    visiting.add(it.id);
    let depth = 0;
    for (const dep of it.dependsOn) {
      const parent = byText.get(dep);
      if (parent && parent.id !== it.id) depth = Math.max(depth, depthOf(parent) + 1);
    }
    visiting.delete(it.id);
    depths.set(it.id, depth);
    return depth;
  };
  for (const it of items) depthOf(it);
  return depths;
}

const LAYERS: { label: string; min: number; max: number }[] = [
  { label: "基础", min: 0, max: 0 },
  { label: "进阶", min: 1, max: 1 },
  { label: "应用", min: 2, max: Number.MAX_SAFE_INTEGER },
];

/** 两字层名拉开为「基　础」的书卷小标排法 */
function spaced(label: string): string {
  return Array.from(label).join("　");
}

export default function GraphPage() {
  const [items, setItems] = useState<PropositionRecord[]>([]);
  const [tracks, setTracks] = useState<TrackRecord[]>([]);
  const [trackId, setTrackId] = useState<number | null>(null);
  const [view, setView] = useState<"outline" | "list">("outline");
  const [filter, setFilter] = useState<Kind | "all">("all");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    void listTracks().then((list) => {
      setTracks(list);
      setTrackId((prev) => prev ?? list[0]?.id ?? null);
    });
  }, []);

  const refresh = useCallback(() => {
    if (trackId == null) {
      setItems([]);
      return;
    }
    void listPropositions(trackId).then(setItems);
  }, [trackId]);

  useEffect(refresh, [refresh]);

  const track = tracks.find((t) => t.id === trackId) ?? null;
  const kinds = KINDS_BY_TRACK[track?.kind ?? "general"];

  /** 编辑知识点：联动改写其它节点依赖里的旧文本 */
  async function editText(p: PropositionRecord) {
    const next = window.prompt("编辑知识点", p.text);
    if (next == null || !next.trim() || next.trim() === p.text) return;
    const newText = next.trim();
    await updateProposition(p.id!, { text: newText });
    const all = await listPropositions(trackId ?? undefined);
    for (const other of all) {
      if (other.id === p.id) continue;
      if (other.dependsOn.includes(p.text)) {
        await updateProposition(other.id!, {
          dependsOn: other.dependsOn.map((d) => (d === p.text ? newText : d)),
        });
      }
    }
    refresh();
  }

  /** 折叠/展开层分组 */
  function toggleLayer(label: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  }

  const filtered = useMemo(
    () => (filter === "all" ? items : items.filter((p) => p.kind === filter)),
    [items, filter],
  );
  const understoodCount = items.filter((p) => p.understood).length;
  const selected = items.find((p) => p.id === selectedId) ?? null;
  /** 被依赖：依赖里引用了当前知识点的其它节点（页边详注展示） */
  const dependents = selected
    ? items.filter((o) => o.id !== selected.id && o.dependsOn.includes(selected.text))
    : [];

  // 大纲：按依赖深度归层（基础/进阶/应用），层内按（深度，创建序）排，行缩进=深度
  const layers = useMemo(() => {
    const depths = computeDepths(items);
    return LAYERS.map((layer) => {
      const rows = filtered
        .map((p) => ({ item: p, depth: depths.get(p.id ?? -1) ?? 0 }))
        .filter((r) => r.depth >= layer.min && r.depth <= layer.max)
        .sort((a, b) => a.depth - b.depth || (a.item.id ?? 0) - (b.item.id ?? 0));
      return { label: layer.label, rows };
    }).filter((l) => l.rows.length > 0);
  }, [items, filtered]);

  return (
    <div className="flex flex-col gap-10 xl:flex-row xl:gap-12">
      {/* 学科侧栏：安静文字目录行，当前项左侧 pine 粗线 */}
      <aside className="w-44 shrink-0">
        <div className="sticky top-20">
          <div className="kicker">学　科</div>
          <nav className="mt-3">
            {tracks.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTrackId(t.id!);
                  setSelectedId(null);
                  setFilter("all");
                }}
                className={`rule-dot block w-full truncate border-l-2 py-2 pl-2.5 text-left text-sm transition-colors ${
                  trackId === t.id
                    ? "border-pine font-medium text-pine"
                    : "border-transparent text-graphite hover:bg-surface hover:text-ink"
                }`}
                title={t.title}
              >
                {t.title}
              </button>
            ))}
            <Link
              to="/add"
              className="mt-1 block border-l-2 border-transparent py-2 pl-2.5 text-sm text-faint transition-colors hover:text-pine"
            >
              ＋ 添加
            </Link>
          </nav>
        </div>
      </aside>

      {/* 中栏：页首 + 纲目正文 */}
      <div className="min-w-0 flex-1">
        <div className="kicker">知识图谱 · 纲目</div>
        <h1 className="mt-2 text-2xl font-semibold text-ink">
          知识图谱
          {track ? (
            <span className="ml-3 text-base font-normal text-graphite">
              {track.title} · 已掌握 {understoodCount} / {items.length}
            </span>
          ) : null}
        </h1>
        {!track ? (
          <p className="mt-2 text-sm text-graphite">在左侧选择一个学习内容，查看它的知识结构。</p>
        ) : null}
        <div className="rule-line mt-5 mb-6" />

        {tracks.length > 0 ? (
          <div className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-2">
            {/* 类别 chips：书签式细边框胶囊（自适应英语/理科分类法） */}
            {(["all", ...kinds] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilter(k as Kind | "all")}
                className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors ${
                  filter === k
                    ? "border-pine/60 bg-pine-soft/50 text-pine"
                    : "border-hair text-graphite hover:border-pine hover:text-pine"
                }`}
              >
                {k === "all" ? "全部类别" : KIND_LABEL[k as Kind]}
              </button>
            ))}
            <span className="mx-1 h-4 w-px bg-hair" />
            {/* 视图切换：安静小字下划线 */}
            <div className="flex items-center gap-2 text-xs">
              {(
                [
                  { key: "outline", label: "大纲" },
                  { key: "list", label: "列表" },
                ] as const
              ).map((v) => (
                <button
                  key={v.key}
                  type="button"
                  onClick={() => setView(v.key)}
                  className={`pb-0.5 transition-colors ${
                    view === v.key
                      ? "border-b border-pine text-pine"
                      : "border-b border-transparent text-faint hover:text-graphite"
                  }`}
                >
                  {v.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {items.length === 0 ? (
          <p className="py-6 text-center text-sm text-faint">
            {track
              ? "这个科目还没有知识点。开始教学，AI 会把学到的内容自动沉淀进来。"
              : "先添加一个学习内容，知识图谱会按科目分开展示。"}
          </p>
        ) : view === "outline" ? (
          <div className="space-y-8">
            {layers.map((layer) => (
              <section key={layer.label}>
                <h2>
                  <button
                    type="button"
                    onClick={() => toggleLayer(layer.label)}
                    aria-expanded={!collapsed.has(layer.label)}
                    className="flex w-full items-baseline gap-3 text-left"
                  >
                    <span className="kicker">{spaced(layer.label)}</span>
                    <span className="text-xs text-faint">· {layer.rows.length} 个</span>
                    <span aria-hidden="true" className="ml-auto text-[10px] text-faint">
                      {collapsed.has(layer.label) ? "▸" : "▾"}
                    </span>
                  </button>
                </h2>
                <div className="rule-line mt-2" />
                {collapsed.has(layer.label) ? null : (
                  <div className="mt-3">
                    {layer.rows.map(({ item, depth }) => {
                      const { title, summary } = splitTitle(item.text);
                      return (
                        <div
                          key={item.id}
                          className={depth > 0 ? "ml-5 border-l border-hair pl-4" : ""}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedId(item.id ?? null)}
                            className={`rule-dot flex w-full items-baseline gap-3 px-2 py-2.5 text-left transition-colors ${
                              selectedId === item.id
                                ? "bg-pine-soft/60"
                                : "hover:bg-surface"
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className={`h-1.5 w-1.5 shrink-0 self-center rounded-full ${
                                item.understood ? "bg-pine" : "border border-graphite"
                              }`}
                            />
                            <span
                              className={`shrink-0 font-serif text-[17px] font-semibold ${
                                item.understood ? "text-graphite" : "text-ink"
                              }`}
                            >
                              {title}
                            </span>
                            {summary ? (
                              <span className="min-w-0 flex-1 truncate text-[13px] text-graphite">
                                {summary}
                              </span>
                            ) : null}
                            <span className="ml-auto shrink-0 text-[11px] tracking-[0.18em] text-faint">
                              {KIND_LABEL[item.kind]}
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            ))}
          </div>
        ) : (
          <div>
            {filtered.map((p) => (
              <div key={p.id} className="rule-dot flex items-start justify-between gap-4 py-3.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full border border-hair px-2 py-0.5 text-[11px] text-graphite">
                      {KIND_LABEL[p.kind]}
                    </span>
                    {p.understood ? (
                      <span className="rounded-full border border-pine/50 px-2 py-0.5 text-[11px] text-pine">
                        已掌握
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1.5 select-text text-sm leading-relaxed text-ink">{p.text}</p>
                  {p.dependsOn.length > 0 ? (
                    <p className="mt-1.5 text-xs text-faint">依赖：{p.dependsOn.join("、")}</p>
                  ) : null}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => void editText(p)}
                    className="px-2 py-1 text-xs text-graphite transition-colors hover:text-pine"
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={() => void setUnderstood(p.id!, !p.understood).then(refresh)}
                    className="px-2 py-1 text-xs text-graphite transition-colors hover:text-pine"
                  >
                    {p.understood ? "标记为未掌握" : "标记已掌握"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm("删除这个知识点？")) void deleteProposition(p.id!).then(refresh);
                    }}
                    className="px-2 py-1 text-xs text-faint transition-colors hover:text-clay"
                  >
                    删除
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 右栏：页边批注式详情（宽 w-80、sticky） */}
      <aside className="w-80 shrink-0">
        <div className="sticky top-20">
          <div className="kicker">详　注</div>
          {selected ? (
            <div className="margin-note mt-4">
              <div className="text-xs tracking-[0.2em] text-pine">
                {KIND_LABEL[selected.kind]} · {selected.understood ? "已掌握" : "未掌握"}
              </div>
              <p className="mt-2 select-text text-sm leading-loose text-ink">{selected.text}</p>
              {selected.dependsOn.length > 0 || dependents.length > 0 ? (
                <p className="mt-3 text-xs leading-relaxed text-faint">
                  {selected.dependsOn.length > 0 ? (
                    <span>依赖：{selected.dependsOn.join("、")}</span>
                  ) : null}
                  {dependents.length > 0 ? (
                    <span className={selected.dependsOn.length > 0 ? "ml-3" : ""}>
                      被依赖：
                      {dependents.map((d) => splitTitle(d.text).title).join("、")}
                    </span>
                  ) : null}
                </p>
              ) : null}
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void editText(selected)}
                  className="rounded-md border border-hair px-3 py-1 text-xs text-graphite transition-colors hover:border-pine hover:text-pine"
                >
                  编辑
                </button>
                <button
                  type="button"
                  onClick={() => void setUnderstood(selected.id!, !selected.understood).then(refresh)}
                  className="rounded-md border border-hair px-3 py-1 text-xs text-graphite transition-colors hover:border-pine hover:text-pine"
                >
                  {selected.understood ? "标记为未掌握" : "标记已掌握"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm("删除这个知识点？")) {
                      void deleteProposition(selected.id!).then(() => {
                        setSelectedId(null);
                        refresh();
                      });
                    }
                  }}
                  className="rounded-md border border-hair px-3 py-1 text-xs text-faint transition-colors hover:border-clay hover:text-clay"
                >
                  删除
                </button>
              </div>
            </div>
          ) : (
            <p className="mt-4 text-xs leading-relaxed text-faint">
              点左边的知识点
              <br />
              看详情
            </p>
          )}
        </div>
      </aside>
    </div>
  );
}
