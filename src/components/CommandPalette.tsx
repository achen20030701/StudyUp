/**
 * 命令面板（G1）：全屏遮罩 + 居中 surface 面板。
 * 静态命令置顶；输入词同时过滤命令并触发全文检索，命中结果混排在命令之后。
 * 键盘 ↑↓ 选择、Enter 跳转、Esc 关闭；点击行同样跳转。
 */
import { useEffect, useMemo, useState, type ReactElement } from "react";
import { useNavigate } from "react-router-dom";
import { searchAll, type SearchHitItem } from "../utils/searchIndex";

/** 静态命令：置顶展示，按输入词过滤 */
interface PaletteCommand {
  label: string;
  href: string;
}

const COMMANDS: PaletteCommand[] = [
  { label: "今日练习", href: "/words?practice=1" },
  { label: "添加学习内容", href: "/add" },
  { label: "笔记", href: "/notes" },
  { label: "图解画廊", href: "/gallery" },
  { label: "设置", href: "/settings" },
];

/** 检索命中的 kind 小标签 */
const KIND_LABELS: Record<SearchHitItem["kind"], string> = {
  session: "课程",
  word: "单词",
  note: "笔记",
  proposition: "图谱",
  model: "模型",
};

/** 列表行：命令与检索结果混排 */
type PaletteItem =
  | { type: "command"; command: PaletteCommand }
  | { type: "hit"; hit: SearchHitItem };

export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}): ReactElement | null {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHitItem[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);

  // 每次打开清空上次输入与结果
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setHits([]);
    setActiveIndex(0);
  }, [open]);

  // 输入检索（200ms 防抖，大库打字不卡；清空输入后只留命令）
  useEffect(() => {
    if (!open) return;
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
  }, [open, query]);

  // 命令置顶 + 检索结果混排；命令按输入词过滤
  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const commands = COMMANDS.filter((c) => q === "" || c.label.toLowerCase().includes(q));
    return [
      ...commands.map((command): PaletteItem => ({ type: "command", command })),
      ...hits.map((hit): PaletteItem => ({ type: "hit", hit })),
    ];
  }, [query, hits]);

  // 换关键词后选择回到首行；结果异步到达时收拢越界下标
  useEffect(() => {
    setActiveIndex(0);
  }, [query]);
  const active = items.length === 0 ? -1 : Math.min(activeIndex, items.length - 1);

  const go = (item: PaletteItem): void => {
    navigate(item.type === "command" ? item.command.href : item.hit.href);
    onClose();
  };

  // 键盘：Esc 关闭、↑↓ 选择、Enter 跳转（每次渲染重挂监听，闭包即最新状态）
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (items.length === 0) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex(Math.min(active + 1, items.length - 1));
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex(Math.max(active - 1, 0));
      } else if (event.key === "Enter") {
        event.preventDefault();
        go(items[active]);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/40" onClick={onClose} role="presentation">
      <div
        className="flex h-full items-center justify-center px-4"
        onClick={(event) => event.stopPropagation()}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="命令面板"
          className="w-full max-w-lg overflow-hidden rounded-xl border border-hair bg-surface shadow-[0_2px_6px_rgba(25,28,34,0.06),0_28px_64px_-28px_rgba(25,28,34,0.35)]"
        >
          <div className="border-b border-hair p-3">
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索课程内容、单词、笔记……"
              aria-label="搜索或输入命令"
              className="w-full rounded-lg border border-faint bg-paper px-3 py-2 text-sm text-ink placeholder:text-faint hover:border-graphite"
            />
          </div>

          <ul role="listbox" aria-label="命令与搜索结果" className="max-h-[52vh] overflow-y-auto p-1.5">
            {items.map((item, index) => {
              const selected = index === active;
              const isCommand = item.type === "command";
              return (
                <li
                  key={isCommand ? `command:${item.command.href}` : `hit:${index}:${item.hit.title}`}
                  role="option"
                  aria-selected={selected}
                  onClick={() => go(item)}
                  onMouseEnter={() => setActiveIndex(index)}
                  className={`flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                    selected ? "bg-pine-soft" : "hover:bg-paper"
                  }`}
                >
                  <span className="shrink-0 rounded-md border border-hair px-1.5 py-0.5 text-xs text-graphite">
                    {isCommand ? "命令" : KIND_LABELS[item.hit.kind]}
                  </span>
                  {isCommand ? (
                    <span className="truncate text-sm text-ink">{item.command.label}</span>
                  ) : (
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-ink">
                        {item.hit.title}
                      </span>
                      {item.hit.excerpt === "" ? null : (
                        <span className="block truncate text-xs text-faint">{item.hit.excerpt}</span>
                      )}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>

          {items.length === 0 ? (
            <p className="px-4 pb-4 pt-3 text-sm text-faint">没有找到相关内容</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
