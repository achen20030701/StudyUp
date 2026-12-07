/**
 * 笔记页（S11 笔记/划线本）：资料里划的线、课程里沉淀的、随手记的都收在这。
 * 「学习手帐」（方案 B）书卷化：kicker 页首 + 衬线标题 + 细线分隔；笔记是页边批注条（.margin-note），
 * 筛选是书签式小标签，删除用陶土红。按学习内容与来源筛选；每条带出处回链，可删除、导出 Markdown、添加手动笔记。
 */
import { useEffect, useMemo, useState, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { Tag } from "../components/ui";
import { addNote, deleteNote, listNotes, listTracks, type NoteRecord, type TrackRecord } from "../store/db";

type NoteSource = NoteRecord["sourceType"];
type SourceFilter = "all" | NoteSource;

const SOURCE_LABELS: Record<NoteSource, string> = {
  material: "资料",
  session: "课程",
  manual: "手动",
};

const SOURCE_FILTERS: { key: SourceFilter; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "material", label: "资料" },
  { key: "session", label: "课程" },
  { key: "manual", label: "手动" },
];

/** 胶囊按钮：导出 Markdown / 添加手动笔记 / 保存（松绿实底） */
const PILL_CLASS =
  "inline-flex items-center justify-center rounded-full bg-pine px-4 py-1.5 text-sm text-white transition-colors hover:bg-pine-deep disabled:cursor-not-allowed disabled:opacity-50";

/** 胶囊按钮：取消（描边书签式） */
const PILL_GHOST_CLASS =
  "inline-flex items-center justify-center rounded-full border border-hair px-4 py-1.5 text-sm text-graphite transition-colors hover:border-pine hover:text-pine";

/** 陶土红小钮：删除（危险操作） */
const CLAY_BTN_CLASS =
  "rounded-md border border-clay/30 px-2.5 py-1 text-xs font-medium text-clay transition-colors hover:bg-clay-soft";

/** 笔记小标题：正文首行截断（导出 Markdown 的 `## 标题` 也用它） */
function noteTitle(text: string): string {
  const line = text.split("\n")[0].trim();
  return line.length > 40 ? `${line.slice(0, 40)}…` : line;
}

/** 出处：优先原文锚点（书名/出处），没有就按来源类型兜底 */
function sourceOf(note: NoteRecord): string {
  return note.anchor !== undefined && note.anchor.trim() !== "" ? note.anchor : SOURCE_LABELS[note.sourceType];
}

/** 导出格式：每条笔记一块 `## 标题\n\n- 正文（出处：…）` */
function toMarkdown(notes: NoteRecord[]): string {
  return notes
    .map((n) => `## ${noteTitle(n.text)}\n\n- ${n.text.replace(/\n/g, "\n  ")}（出处：${sourceOf(n)}）`)
    .join("\n\n");
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString("zh-CN");
}

/** 一次取齐笔记与学习内容 */
async function loadAll(): Promise<{ notes: NoteRecord[]; tracks: TrackRecord[] }> {
  const [rows, trs] = await Promise.all([listNotes(), listTracks()]);
  return { notes: rows, tracks: trs };
}

/** 单条笔记：页边批注条（.margin-note）——正文 + 元信息（来源 / 出处 / 时间）+ 出处回链 + 删除 */
function NoteCard({ note, onDelete }: { note: NoteRecord; onDelete: (id: number) => void }): ReactElement {
  const id = note.id;
  const linkClass =
    "text-xs font-medium text-pine underline-offset-2 transition-colors hover:text-pine-deep hover:underline";
  return (
    <article className="margin-note">
      <p className="select-text whitespace-pre-wrap text-[15px] leading-relaxed text-ink">{note.text}</p>
      <div className="mt-2.5 flex flex-wrap items-baseline gap-x-3 gap-y-2">
        <Tag tone={note.sourceType === "material" ? "green" : note.sourceType === "session" ? "blue" : "gray"}>
          {SOURCE_LABELS[note.sourceType]}
        </Tag>
        {note.anchor ? <span className="text-xs italic text-faint">{note.anchor}</span> : null}
        <span className="text-xs text-faint">{formatTime(note.createdAt)}</span>
        <span className="ml-auto flex items-center gap-3">
          {note.sourceType === "material" && note.sourceId !== undefined && note.trackId !== undefined ? (
            <Link to={`/track/${note.trackId}/materials`} className={linkClass}>
              回到资料
            </Link>
          ) : null}
          {note.sourceType === "session" && note.sourceId !== undefined ? (
            <Link to={`/session/${note.sourceId}`} className={linkClass}>
              回到这节课
            </Link>
          ) : null}
          {id !== undefined ? (
            <button type="button" onClick={() => onDelete(id)} className={CLAY_BTN_CLASS}>
              删除
            </button>
          ) : null}
        </span>
      </div>
    </article>
  );
}

export default function NotesPage(): ReactElement {
  const [notes, setNotes] = useState<NoteRecord[]>([]);
  const [tracks, setTracks] = useState<TrackRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [trackFilter, setTrackFilter] = useState<"all" | number>("all");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const data = await loadAll();
        if (!alive) return;
        setNotes(data.notes);
        setTracks(data.tracks);
      } catch {
        // 读取失败按空态展示
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  /** 增删之后重新取列表 */
  async function reload(): Promise<void> {
    const data = await loadAll();
    setNotes(data.notes);
    setTracks(data.tracks);
  }

  const filtered = useMemo(
    () =>
      notes.filter((n) => {
        if (trackFilter !== "all" && n.trackId !== trackFilter) return false;
        if (sourceFilter !== "all" && n.sourceType !== sourceFilter) return false;
        return true;
      }),
    [notes, trackFilter, sourceFilter],
  );

  async function handleDelete(id: number): Promise<void> {
    if (!window.confirm("删除这条笔记？删除后无法恢复。")) return;
    await deleteNote(id);
    setNotes((prev) => prev.filter((n) => n.id !== id));
  }

  async function handleSaveManual(): Promise<void> {
    const text = draft.trim();
    if (text === "") return;
    await addNote({ text, sourceType: "manual" });
    setDraft("");
    setAdding(false);
    await reload();
  }

  /** 把当前筛选下的笔记导出为 Markdown（Blob + a.click 下载） */
  function handleExport(): void {
    const blob = new Blob([toMarkdown(filtered)], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `studyup-notes-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="pb-10">
      {/* 页首：kicker + 衬线标题 + 细线分隔带 */}
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div className="min-w-0">
          <p className="kicker">笔　记</p>
          <h1 className="mt-2 font-serif text-[2.125rem] font-semibold leading-snug text-ink">
            划过的线，记下的想
            <span className="ml-3 text-lg font-normal text-graphite">共 {filtered.length} 则</span>
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={handleExport} className={PILL_GHOST_CLASS}>
            导出 Markdown
          </button>
          <button type="button" onClick={() => setAdding(true)} className={PILL_CLASS}>
            添加手动笔记
          </button>
        </div>
      </div>
      <div className="rule-line mt-4 mb-6" />

      {/* 筛选：学习内容下拉 + 来源书签小标签 */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <label className="flex items-center gap-2 text-sm text-graphite">
          学习内容
          <select
            aria-label="学习内容"
            value={trackFilter === "all" ? "all" : String(trackFilter)}
            onChange={(e) => setTrackFilter(e.target.value === "all" ? "all" : Number(e.target.value))}
            className="rounded-md border border-faint bg-surface px-3 py-1.5 text-sm text-ink"
          >
            <option value="all">全部</option>
            {tracks.map((t) => (
              <option key={t.id} value={t.id ?? ""}>
                {t.title}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-baseline gap-x-5">
          {SOURCE_FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setSourceFilter(f.key)}
              className={`border-b-2 pb-1 text-xs tracking-[0.25em] transition-colors ${
                sourceFilter === f.key
                  ? "border-pine text-pine"
                  : "border-transparent text-faint hover:text-graphite"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {adding ? (
        <div className="margin-note mt-5">
          <textarea
            aria-label="笔记内容"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={3}
            placeholder="随手记点什么，保存后会收进笔记。"
            className="w-full rounded-md border border-faint bg-surface px-3 py-2 text-sm text-ink placeholder:text-faint"
          />
          <div className="mt-2.5 flex gap-2">
            <button
              type="button"
              onClick={() => void handleSaveManual()}
              disabled={draft.trim() === ""}
              className={PILL_CLASS}
            >
              保存
            </button>
            <button
              type="button"
              onClick={() => {
                setAdding(false);
                setDraft("");
              }}
              className={PILL_GHOST_CLASS}
            >
              取消
            </button>
          </div>
        </div>
      ) : null}

      {loading ? (
        <p className="mt-5 text-sm text-faint">正在加载笔记…</p>
      ) : filtered.length === 0 ? (
        <p className="mt-5 border-y border-hair px-4 py-8 text-center text-sm text-graphite">
          还没有笔记。在资料里划一段文字点『存为笔记』，它就会出现在这。
        </p>
      ) : (
        <div className="mt-5 space-y-4">
          {filtered.map((note) => (
            <NoteCard
              key={note.id ?? `note-${note.createdAt}`}
              note={note}
              onDelete={(id) => void handleDelete(id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
