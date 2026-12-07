/**
 * 全文搜索页（G2，路由 /search）：大输入框 + 结果列表 + 类型筛选 chips。
 * 行样式与命令面板一致；空态提示从「搜课程内容、单词、笔记……」开始。
 */
import { useEffect, useMemo, useState, type ReactElement } from "react";
import { useNavigate } from "react-router-dom";
import { searchAll, type SearchHitItem } from "../utils/searchIndex";

/** 筛选 chips：全部 + 五类命中 */
type FilterKey = "all" | SearchHitItem["kind"];

const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: "all", label: "全部" },
  { key: "session", label: "课程" },
  { key: "word", label: "单词" },
  { key: "note", label: "笔记" },
  { key: "proposition", label: "图谱" },
  { key: "model", label: "模型" },
];

/** 命中的 kind 小标签（与命令面板一致） */
const KIND_LABELS: Record<SearchHitItem["kind"], string> = {
  session: "课程",
  word: "单词",
  note: "笔记",
  proposition: "图谱",
  model: "模型",
};

export default function SearchPage(): ReactElement {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [hits, setHits] = useState<SearchHitItem[]>([]);

  // 输入实时检索（本地扫描；清空输入回到空态）
  useEffect(() => {
    let cancelled = false;
    const t = window.setTimeout(() => {
      const q = query.trim();
      if (q === "") {
        if (!cancelled) setHits([]);
        return;
      }
      void searchAll(q).then((results) => {
        if (!cancelled) setHits(results);
      });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [query]);

  const visible = useMemo(
    () => (filter === "all" ? hits : hits.filter((h) => h.kind === filter)),
    [hits, filter],
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-serif text-2xl font-semibold text-ink">搜索</h1>
        <p className="mt-1 text-sm text-graphite">跨课程、单词、笔记、图谱与思维模型检索</p>
      </div>

      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="输入关键词开始搜索"
        aria-label="搜索"
        className="w-full rounded-lg border border-faint bg-surface px-4 py-3 text-base text-ink placeholder:text-faint hover:border-graphite"
      />

      <div className="flex flex-wrap gap-2" role="group" aria-label="结果类型筛选">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            aria-pressed={filter === f.key}
            className={`rounded-full border px-3 py-1.5 text-xs transition-colors ${
              filter === f.key
                ? "border-pine bg-pine-soft font-medium text-pine"
                : "border-hair bg-surface text-graphite hover:border-graphite/40 hover:text-ink"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {query.trim() === "" ? (
        <p className="px-1 py-8 text-center text-sm text-faint">搜课程内容、单词、笔记……</p>
      ) : visible.length === 0 ? (
        <p className="px-1 py-8 text-center text-sm text-faint">没有找到相关内容</p>
      ) : (
        <ul className="space-y-1">
          {visible.map((hit, index) => (
            <li key={`${hit.kind}:${hit.href}:${index}`}>
              <button
                type="button"
                onClick={() => navigate(hit.href)}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-paper"
              >
                <span className="shrink-0 rounded-md border border-hair px-1.5 py-0.5 text-xs text-graphite">
                  {KIND_LABELS[hit.kind]}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink">{hit.title}</span>
                  {hit.excerpt === "" ? null : (
                    <span className="block truncate text-xs text-faint">{hit.excerpt}</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
