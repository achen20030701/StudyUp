/**
 * 图解画廊：C1 图解归档回看 + C6 复述对比画廊。
 * 「学习手帐」（方案 B）书卷化：细线「插页」图框（去卡片盒子）、衬线图题小注、
 * 书签式筛选小标签；大图缩放与复述对比筛选保留。
 * 并发收集全部会话里挂过的图，按「讲解图 / 复述对比」筛选，
 * 每张图带出处链接一键回到那节课。会话多时先渲染前 40 张，其余「加载更多」。
 */
import { memo, useEffect, useMemo, useState, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { DiagramView } from "../components/DiagramView";
import { Tag } from "../components/ui";
import type { StoredDiagram } from "../diagram/schema";
import { getSession, listSessions, type SessionRecord } from "../store/db";

/** 复述标记：用户消息以它开头 → 其后 assistant 消息上的图是复述对比图 */
const RETELL_PREFIX = "[复述]";
/** 一次渲染的卡片数：简单分片，剩下的点「加载更多」 */
const PAGE_SIZE = 40;

/** 「加载更多」胶囊（描边书签式） */
const PILL_GHOST_CLASS =
  "inline-flex items-center justify-center rounded-full border border-hair px-5 py-1.5 text-sm text-graphite transition-colors hover:border-pine hover:text-pine";

/** 画廊条目：一张图 + 它的出处 */
interface GalleryItem {
  diagram: StoredDiagram;
  sessionTitle: string;
  sessionId: string;
  /** 该 assistant 消息之前最近一条 user 消息以 "[复述]" 开头 → 复述对比图 */
  isRetell: boolean;
  /** 全局序号（稳定 key） */
  index: number;
}

type FilterKey = "all" | "teach" | "retell";

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "teach", label: "讲解图" },
  { key: "retell", label: "复述对比" },
];

/**
 * 从一个会话逐条消息收集图：遇到 assistant 消息时看它之前最近一条 user 消息，
 * 以 "[复述]" 开头就记为复述对比图。index 从 start 继续，保证全局序号稳定。
 */
function collectFromSession(rec: SessionRecord, start: number): GalleryItem[] {
  const items: GalleryItem[] = [];
  let lastUserContent: string | null = null;
  for (const msg of rec.messages) {
    const isRetell = lastUserContent !== null && lastUserContent.startsWith(RETELL_PREFIX);
    for (const diagram of msg.diagrams ?? []) {
      items.push({
        diagram,
        sessionTitle: rec.title,
        sessionId: rec.id,
        isRetell,
        index: start + items.length,
      });
    }
    if (msg.role === "user") {
      lastUserContent = msg.content;
    }
  }
  return items;
}

/** 并发装配：listSessions 之后逐会话 getSession；单会话取失败跳过不炸 */
async function loadItems(): Promise<GalleryItem[]> {
  const summaries = await listSessions();
  const records = await Promise.all(
    summaries.map(async (s) => {
      try {
        return await getSession(s.id);
      } catch {
        return undefined;
      }
    }),
  );
  const items: GalleryItem[] = [];
  for (const rec of records) {
    if (rec === undefined) continue;
    items.push(...collectFromSession(rec, items.length));
  }
  return items;
}

/** 单张「插页」：细线图框 + 衬线图题小注（出处 / 复述对比标签 / 回链） */
const GalleryCard = memo(function GalleryCard({ item }: { item: GalleryItem }): ReactElement {
  return (
    <figure>
      {/* 插页图框：细线框住图，不套卡片盒子；大图缩放仍在 DiagramView 内 */}
      <div className="border border-hair p-3">
        <DiagramView diagram={item.diagram} />
      </div>
      {/* 图题小注：衬线题名 + 课程出处（松绿）+ 复述对比标签 + 回到这节课 */}
      <figcaption className="mt-2.5">
        <div className="flex items-baseline justify-between gap-3">
          <p className="min-w-0 truncate font-serif text-[15.5px] font-semibold text-ink" title={item.diagram.title}>
            {item.diagram.title}
          </p>
          {item.isRetell ? <Tag tone="green">复述对比</Tag> : null}
        </div>
        <div className="mt-1 flex items-baseline justify-between gap-3">
          {/* 来源行：11px 小字，faint 在纸底上对比不足 3:1，升到 graphite */}
          <p className="min-w-0 truncate text-[11px] tracking-[0.15em] text-graphite">
            <span className="text-pine">{item.sessionTitle}</span>
          </p>
          <Link
            to={`/session/${item.sessionId}`}
            title={`出自「${item.sessionTitle}」`}
            className="shrink-0 text-xs font-medium text-pine underline-offset-2 transition-colors hover:text-pine-deep hover:underline"
          >
            回到这节课
          </Link>
        </div>
      </figcaption>
    </figure>
  );
});

export default function GalleryPage(): ReactElement {
  const [items, setItems] = useState<GalleryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FilterKey>("all");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const all = await loadItems();
        if (alive) setItems(all);
      } catch {
        // 列表整体取不到就按空库展示空态
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const filtered = useMemo(
    () =>
      items.filter((it) => {
        if (filter === "retell") return it.isRetell;
        if (filter === "teach") return !it.isRetell;
        return true;
      }),
    [items, filter],
  );
  const visible = filtered.slice(0, visibleCount);

  return (
    <div className="pb-10">
      {/* 页首：kicker + 衬线标题 + 细线分隔带 */}
      <div>
        <p className="kicker">图　解　画　廊</p>
        <h1 className="mt-2 font-serif text-[2.125rem] font-semibold leading-snug text-ink">
          学过的东西，画过的图
          <span className="ml-3 text-lg font-normal text-graphite">共 {filtered.length} 张</span>
        </h1>
        <p className="mt-2 text-sm text-graphite">
          上课画过的图都收在这里：讲解图留着回看，复述对比看看你讲的和模型差在哪。
        </p>
        <div className="rule-line mt-4 mb-6" />
      </div>

      {/* 筛选：书签式小标签 */}
      <div className="flex flex-wrap items-baseline gap-x-5">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => {
              setFilter(f.key);
              setVisibleCount(PAGE_SIZE);
            }}
            className={`border-b-2 pb-1 text-xs tracking-[0.25em] transition-colors ${
              filter === f.key
                ? "border-pine text-pine"
                : "border-transparent text-faint hover:text-graphite"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="mt-6 text-sm text-faint">正在收集图解…</p>
      ) : filtered.length === 0 ? (
        <p className="mt-6 border-y border-hair px-4 py-8 text-center text-sm text-graphite">
          还没有图解。上课时 AI 会把模型画出来，图都会收在这里。
        </p>
      ) : (
        <>
          <div className="mt-6 grid grid-cols-1 gap-x-6 gap-y-8 sm:grid-cols-2">
            {visible.map((item) => (
              <GalleryCard key={`${item.sessionId}-${item.index}`} item={item} />
            ))}
          </div>
          {filtered.length > visibleCount ? (
            <div className="mt-8 flex justify-center">
              <button
                type="button"
                onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
                className={PILL_GHOST_CLASS}
              >
                加载更多
              </button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
