/**
 * 词本页：单词与使用场景的管理入口（「学习手帐」方案 B）。
 * 支持手动添加、编辑、删除；可按学习内容过滤，无归属的词归入「未分类」；
 * 也承载闪卡自测（B3）、助记编辑（S7）与出处回链（S8）；带 ?practice=1 时直接进打字练习。
 * 视觉：页首 kicker「词　本」+ 衬线标题 + .rule-line；词条排成点线目录行
 * （汉字序数 + 衬线单词 + 音标 + 点线连接 + 右侧状态印记），详情挂在行下用 .margin-note。
 * 样式只组合 index.css 的书卷公共件与 @theme 令牌，零写死色。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { SpeakInline } from "../components/ReadAloudButton";
import { FlashCard, type FlashCardItem } from "../components/FlashCard";
import { WordForm } from "../components/WordForm";
import { newCard, reviewCard, type Grade } from "../practice/fsrs";
import type { WorkSheet } from "xlsx";
import { STARTER_WORDS } from "../data/starter-words";
import PracticePage from "./PracticePage";
import {
  addWord,
  deleteWord,
  findErrorWords,
  findFavorites,
  listTracks,
  listWords,
  updateWord,
  type TrackRecord,
  type WordRecord,
} from "../store/db";

/** 词表解析结果：txt / json / xlsx 三种来源统一形状 */
export type ParsedWord = {
  word: string;
  meaning: string;
  phonetic?: string;
  usage: { en: string; zh?: string; note?: string }[];
};

/** 词表解析：txt 每行「单词,释义,例句」（逗号/Tab 分隔，# 开头为注释；例句内逗号保真） */
function parseTxtWordlist(text: string): ParsedWord[] {
  return text.split(/\r?\n/).flatMap((raw) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return [];
    // 前两列用分隔符切，第 3 列起整段保留（例句里的逗号不被破坏）
    const withExample = /^([^,\t，]+)[,\t，]+([^,\t，]+)[,\t，]+(.*)$/.exec(line);
    if (withExample) {
      const word = withExample[1].trim();
      const meaning = withExample[2].trim();
      const example = withExample[3].trim();
      if (!word || !meaning) return [];
      return [{ word, meaning, usage: example ? [{ en: example }] : [] }];
    }
    const basic = /^([^,\t，]+)[,\t，]+([^,\t，]+)$/.exec(line);
    if (basic) {
      const word = basic[1].trim();
      const meaning = basic[2].trim();
      if (!word || !meaning) return [];
      return [{ word, meaning, usage: [] }];
    }
    return [];
  });
}

/** 词表解析：json 数组 [{ word, meaning, phonetic?, usage?: [{en, zh?, note?}] }] */
function parseJsonWordlist(text: string): ParsedWord[] {
  const data: unknown = JSON.parse(text);
  if (!Array.isArray(data)) throw new Error("JSON 词表需要是数组格式");
  return data.flatMap((raw) => {
    const it = raw as { word?: string; meaning?: string; phonetic?: string; usage?: { en?: string; zh?: string; note?: string }[] };
    if (typeof it?.word !== "string" || typeof it?.meaning !== "string") return [];
    const usage = (Array.isArray(it.usage) ? it.usage : [])
      .filter((u) => typeof u?.en === "string" && u.en.trim().length > 0)
      .map((u) => ({ en: u.en!.trim(), zh: u.zh, note: u.note }));
    return [{ word: it.word, meaning: it.meaning, phonetic: it.phonetic, usage }];
  });
}

/** 单元格转文本：数字/布尔原样字符串化，空值给空串 */
function cellText(value: unknown): string {
  return value === undefined || value === null ? "" : String(value).trim();
}

/**
 * 词表解析：xlsx（SheetJS 动态加载，不占首屏），取第一个 sheet。
 * 列名兼容中英文三种写法（大小写不敏感）：word/单词、meaning/释义、例句/usage/example；
 * 找不到 word 列时按位置退化：第 1 列单词、第 2 列释义、第 3 列例句。
 */
export async function parseXlsxWordlist(data: ArrayBuffer): Promise<ParsedWord[]> {
  const XLSX = await import("xlsx");
  const workbook = XLSX.read(data, { type: "array" });
  // 索引签名返回值按 WorkSheet 处理，空工作簿时收窄为空
  const firstSheet: unknown = workbook.Sheets[workbook.SheetNames[0] ?? ""];
  if (firstSheet === undefined || firstSheet === null) return [];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(firstSheet as WorkSheet, { header: 1, blankrows: false });
  const header = rows.length > 0 ? rows[0] : [];
  const findCol = (names: string[]): number =>
    header.findIndex((h) => names.includes(cellText(h).toLowerCase()));
  let wordCol = findCol(["word", "单词", "單詞"]);
  let meaningCol = findCol(["meaning", "释义", "釋義", "中文释义"]);
  let exampleCol = findCol(["例句", "例句（英文）", "usage", "example", "sentence"]);
  if (wordCol < 0) {
    // 找不到 word 列：按位置退化（第 1 列单词、第 2 列释义、第 3 列例句）
    wordCol = 0;
    meaningCol = 1;
    exampleCol = 2;
  }
  return rows.slice(1).flatMap((row) => {
    const word = cellText(row[wordCol]);
    const meaning = cellText(row[meaningCol]);
    const example = exampleCol >= 0 ? cellText(row[exampleCol]) : "";
    if (!word || !meaning) return [];
    return [{ word, meaning, usage: example ? [{ en: example }] : [] }];
  });
}

type Tab = "all" | "error" | "favorite" | "mastered" | "flashcard";
type TrackFilter = "all" | number;

const TABS: { key: Tab; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "error", label: "错词本" },
  { key: "favorite", label: "收藏" },
  { key: "mastered", label: "已掌握" },
  { key: "flashcard", label: "闪卡" },
];

interface WordGroup {
  key: string;
  /** 分组标题；null 表示单列表（已按学习内容过滤时不再分组） */
  title: string | null;
  items: WordRecord[];
}

/** 全部视图下按学习内容分组，无归属的词归入「未分类」 */
function groupByTrack(words: WordRecord[], tracks: TrackRecord[]): WordGroup[] {
  const known = new Map(tracks.map((t) => [t.id, t.title]));
  const buckets = new Map<number | undefined, WordRecord[]>();
  for (const w of words) {
    const key = w.trackId !== undefined && known.has(w.trackId) ? w.trackId : undefined;
    const list = buckets.get(key);
    if (list) list.push(w);
    else buckets.set(key, [w]);
  }
  const groups: WordGroup[] = [];
  for (const t of tracks) {
    const items = buckets.get(t.id);
    if (items && items.length > 0) groups.push({ key: `track-${t.id}`, title: t.title, items });
  }
  const unfiled = buckets.get(undefined);
  if (unfiled && unfiled.length > 0) groups.push({ key: "unfiled", title: "未分类", items: unfiled });
  return groups;
}

/** 目录行汉字序数：壹/贰/…/拾/拾壹…（与首页目录同款），两位以上退化为数字 */
function cnOrdinal(n: number): string {
  const digits = "零壹贰叁肆伍陆柒捌玖";
  if (n < 10) return digits[n];
  if (n < 20) return `拾${n === 10 ? "" : digits[n - 10]}`;
  return String(n);
}

/** 状态印记：小圆点 + 小字（易错 clay、已记住 pine、待复习/学习中 faint） */
function statusStamp(w: WordRecord): { label: string; tone: "pine" | "clay" | "faint" } {
  if (w.errorCount > 0) return { label: "易错", tone: "clay" };
  if (w.status === "mastered") return { label: "已记住", tone: "pine" };
  if (w.status === "reviewing") return { label: "待复习", tone: "faint" };
  return { label: "学习中", tone: "faint" };
}

/** 胶囊小按钮（安静款）：页首工具与词条行内操作共用 */
const PILL_CLASS =
  "inline-flex items-center rounded-full border border-hair px-3.5 py-1 text-xs text-graphite transition-colors hover:border-pine hover:text-pine";

/** 胶囊小按钮（松绿款）：唯一主操作 */
const PILL_PRIMARY_CLASS =
  "inline-flex items-center rounded-full bg-pine px-3.5 py-1 text-xs font-medium text-white transition-colors hover:bg-pine-deep";

/** 胶囊小按钮（dangerous）：删除类操作走 clay */
const PILL_DANGER_CLASS =
  "inline-flex items-center rounded-full border border-clay/30 px-3.5 py-1 text-xs text-clay transition-colors hover:bg-clay-soft";

export default function WordBookPage() {
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>("all");
  const [trackFilter, setTrackFilter] = useState<TrackFilter>("all");
  const [tracks, setTracks] = useState<TrackRecord[]>([]);
  const [words, setWords] = useState<WordRecord[]>([]);
  const [form, setForm] = useState<{ mode: "new" } | { mode: "edit"; word: WordRecord } | null>(null);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  // 助记 inline 编辑：正在编辑的词 id + 输入草稿（S7，显示/编辑一体）
  const [editingMnemonicId, setEditingMnemonicId] = useState<number | null>(null);
  const [mnemonicDraft, setMnemonicDraft] = useState("");
  const importRef = useRef<HTMLInputElement>(null);
  // 批量管理（S14）：开关 + 选中词条 id 集合
  const [batchMode, setBatchMode] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  // 拖拽导入（G4）：拖着词表文件悬停在列表上时高亮提示
  const [dragActive, setDragActive] = useState(false);

  /** 导入词表（R4）：txt / json / xlsx */
  async function handleImportFile(file: File) {
    setImportMsg(null);
    try {
      const lower = file.name.toLowerCase();
      let parsed: ParsedWord[];
      if (lower.endsWith(".xlsx")) {
        parsed = await parseXlsxWordlist(await file.arrayBuffer());
      } else {
        const text = await file.text();
        parsed = lower.endsWith(".json") ? parseJsonWordlist(text) : parseTxtWordlist(text);
      }
      if (parsed.length === 0) {
        setImportMsg("没有解析出单词。txt 每行格式：单词,释义,例句；json 需要是数组；xlsx 需要有单词/释义/例句列（中英文列名均可）。");
        return;
      }
      for (const w of parsed) {
        await addWord({
          word: w.word,
          meaning: w.meaning,
          phonetic: w.phonetic,
          usage: w.usage,
          trackId: trackFilter === "all" ? undefined : trackFilter,
        });
      }
      setImportMsg(`已导入 ${parsed.length} 个单词。`);
      refresh();
    } catch (e) {
      setImportMsg(`导入失败：${(e as Error).message}`);
    }
  }

  /** 导入起步词库（D5）：STARTER_WORDS 逐条 addWord，已存在的词由 addWord 合并例句 */
  async function handleImportStarter() {
    if (!window.confirm(`将把 ${STARTER_WORDS.length} 个高频词导入当前词本，已存在的词会合并例句，继续？`)) {
      return;
    }
    setImportMsg(null);
    try {
      for (const w of STARTER_WORDS) {
        await addWord({
          word: w.word,
          meaning: w.meaning,
          usage: w.usage,
          trackId: trackFilter === "all" ? undefined : trackFilter,
        });
      }
      setImportMsg(`已导入 ${STARTER_WORDS.length} 个词。`);
      refresh();
    } catch (e) {
      setImportMsg(`导入失败：${(e as Error).message}`);
    }
  }

  /** 拖拽导入（G4）：拖着文件悬停显示虚线提示框 */
  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    if (!batchMode) setDragActive(true);
  }

  /** 拖拽导入（G4）：离开列表容器（含子元素间的移动不算离开）收起提示 */
  function handleDragLeave(e: DragEvent<HTMLDivElement>) {
    const next: EventTarget | null = e.relatedTarget;
    if (next instanceof Node && e.currentTarget.contains(next)) return;
    setDragActive(false);
  }

  /** 拖拽导入（G4）：松手取第一个文件，词表类型走既有 handleImportFile（解析不重写） */
  function handleDropImport(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragActive(false);
    if (batchMode) return;
    const dropped = e.dataTransfer.files;
    if (dropped.length === 0) return;
    const file = dropped[0];
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".txt") && !lower.endsWith(".json") && !lower.endsWith(".xlsx")) {
      setImportMsg("只支持 txt / json / xlsx 词表");
      return;
    }
    void handleImportFile(file);
  }

  const refreshTracks = useCallback(() => {
    void listTracks().then(setTracks);
  }, []);

  const refresh = useCallback(() => {
    const trackId = trackFilter === "all" ? undefined : trackFilter;
    const load =
      tab === "error" ? findErrorWords(trackId) : tab === "favorite" ? findFavorites(trackId) : listWords(trackId);
    void load.then((all) => setWords(tab === "mastered" ? all.filter((w) => w.status === "mastered") : all));
  }, [tab, trackFilter]);

  useEffect(refreshTracks, [refreshTracks]);
  useEffect(refresh, [refresh]);

  /** 闪卡评分落库（B3）：reviewCard 推进记忆曲线，「重来」记一次错 */
  const handleGrade = useCallback(
    (id: number, grade: Grade) => {
      const w = words.find((x) => x.id === id);
      if (!w) return;
      const next = reviewCard(w.fsrs ?? newCard(), grade, Date.now());
      void updateWord(id, {
        fsrs: next,
        errorCount: w.errorCount + (grade === "again" ? 1 : 0),
        status: next.state === "review" ? "reviewing" : w.status,
      }).then(refresh);
    },
    [words, refresh],
  );

  /** 助记保存（S7）：空输入即清掉助记 */
  const saveMnemonic = useCallback(
    (id: number) => {
      void updateWord(id, { mnemonic: mnemonicDraft.trim() }).then(() => {
        setEditingMnemonicId(null);
        refresh();
      });
    },
    [mnemonicDraft, refresh],
  );

  /** 批量管理（S14）：开关切换，进出都清空选中 */
  const toggleBatchMode = useCallback(() => {
    setBatchMode((on) => !on);
    setSelected(new Set());
  }, []);

  /** 批量管理（S14）：勾选/取消单个词条 */
  const toggleSelect = useCallback((id: number | undefined) => {
    if (id === undefined) return;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  /** 当前可见词条 id（全选的作用范围） */
  const visibleIds = useMemo(() => words.flatMap((w) => (w.id === undefined ? [] : [w.id])), [words]);

  /** 批量管理（S14）「全选/取消」：未全选时全选，已全选时清空 */
  const toggleSelectAll = useCallback(() => {
    setSelected((prev) => (visibleIds.every((id) => prev.has(id)) ? new Set() : new Set(visibleIds)));
  }, [visibleIds]);

  /** 批量管理（S14）：标掌握/移出错词本/收藏共用——updateWord 逐个落库（db 无 bulk），完成后清空选中 */
  const runBatchPatch = useCallback(
    (patch: Partial<WordRecord>) => {
      const ids = [...selected];
      void (async () => {
        for (const id of ids) await updateWord(id, patch);
        setSelected(new Set());
        refresh();
      })();
    },
    [selected, refresh],
  );

  /** 批量管理（S14）：删除先 confirm，再 deleteWord 逐个（db 无 bulk） */
  const handleBatchDelete = useCallback(() => {
    const ids = [...selected];
    if (ids.length === 0) return;
    if (!window.confirm(`确定删除选中的 ${ids.length} 个词？`)) return;
    void (async () => {
      for (const id of ids) await deleteWord(id);
      setSelected(new Set());
      refresh();
    })();
  }, [selected, refresh]);

  const groups = useMemo(
    () => (trackFilter === "all" ? groupByTrack(words, tracks) : [{ key: "filtered", title: null, items: words }]),
    [words, tracks, trackFilter],
  );

  /** 目录行编号：整册连续计数（壹/贰/…），跨分组不重排 */
  const numberedGroups = useMemo(() => {
    let no = 0;
    return groups.map((g) => ({ ...g, entries: g.items.map((w) => ({ w, no: (no += 1) })) }));
  }, [groups]);

  const trackTitle = (id?: number): string =>
    id === undefined ? "未分类" : (tracks.find((t) => t.id === id)?.title ?? "未分类");

  /** 点线目录行：序数 + 衬线单词 + 音标 + 点线连接 + 状态印记 + 行内操作 */
  const renderEntry = ({ w, no }: { w: WordRecord; no: number }) => {
    const stamp = statusStamp(w);
    return (
      <li key={w.id} className="group -mx-2 px-2 transition-colors hover:bg-pine-soft/50">
        <div className="rule-dot flex flex-wrap items-baseline gap-x-2.5 gap-y-1 pb-1 pt-2.5">
          {/* 批量管理（S14）：行首复选框 */}
          {batchMode ? (
            <input
              type="checkbox"
              aria-label={`选择 ${w.word}`}
              checked={w.id !== undefined && selected.has(w.id)}
              onChange={() => toggleSelect(w.id)}
              className="h-3.5 w-3.5 shrink-0 self-center accent-pine"
            />
          ) : null}
          <span className="w-[30px] shrink-0 text-xs text-faint">{cnOrdinal(no)}</span>
          <span className="shrink-0 font-serif text-lg font-semibold text-ink">{w.word}</span>
          {w.phonetic ? <span className="hidden shrink-0 text-xs text-graphite sm:inline">{w.phonetic}</span> : null}
          <span className="min-w-0 max-w-[26ch] truncate text-sm text-graphite">{w.meaning}</span>
          <span aria-hidden="true" className="rule-dot mx-2 mb-1.5 hidden flex-1 md:block" />
          {/* 行内操作：小字安静按钮，危险操作 clay */}
          <span className="flex shrink-0 flex-wrap items-center gap-0.5">
            <button
              onClick={() => setForm({ mode: "edit", word: w })}
              className="rounded-md px-2 py-1 text-xs text-graphite transition-colors hover:bg-surface hover:text-pine"
            >
              编辑
            </button>
            <button
              onClick={() => void updateWord(w.id!, { favorite: !w.favorite }).then(refresh)}
              className="rounded-md px-2 py-1 text-xs text-graphite transition-colors hover:bg-surface hover:text-pine"
            >
              {w.favorite ? "取消收藏" : "收藏"}
            </button>
            <button
              onClick={() =>
                void updateWord(w.id!, { status: w.status === "mastered" ? "learning" : "mastered" }).then(refresh)
              }
              className="rounded-md px-2 py-1 text-xs text-graphite transition-colors hover:bg-surface hover:text-pine"
            >
              {w.status === "mastered" ? "取消已掌握" : "标记已掌握"}
            </button>
            <button
              onClick={() => {
                if (window.confirm(`删除单词 ${w.word}？`)) void deleteWord(w.id!).then(refresh);
              }}
              className="rounded-md px-2 py-1 text-xs text-clay transition-colors hover:bg-clay-soft"
            >
              删除
            </button>
          </span>
          {/* 状态印记：小圆点 + 小字，不做彩色胶囊 */}
          <span
            className={`inline-flex shrink-0 items-center gap-1.5 text-[11px] tracking-[0.2em] ${
              stamp.tone === "pine" ? "text-pine" : stamp.tone === "clay" ? "text-clay" : "text-faint"
            }`}
          >
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${
                stamp.tone === "pine" ? "bg-pine" : stamp.tone === "clay" ? "bg-clay" : "bg-faint"
              }`}
            />
            {stamp.label}
          </span>
        </div>

        {/* 详情（列表下挂）：页边批注样式 */}
        {w.usage.length > 0 || w.mnemonic !== undefined || w.sourceMessageId !== undefined || w.sourceSessionId !== undefined || editingMnemonicId === w.id ? (
          <div className="margin-note mb-3 ml-2 mt-2">
            <div className="space-y-1">
              {w.usage.map((u, i) => (
                <div key={i} className="text-sm">
                  <span className="text-ink">{u.en}</span>
                  <SpeakInline text={u.en} />
                  {u.zh ? <span className="ml-2 text-faint">{u.zh}</span> : null}
                  {u.note ? <span className="ml-2 text-xs text-faint">（{u.note}）</span> : null}
                </div>
              ))}
            </div>
            {/* 助记：显示与编辑一体（S7），点「助记」就地改 */}
            {editingMnemonicId === w.id ? (
              <form
                className="mt-2 flex flex-wrap items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  saveMnemonic(w.id!);
                }}
              >
                <input
                  aria-label="助记"
                  autoFocus
                  value={mnemonicDraft}
                  onChange={(e) => setMnemonicDraft(e.target.value)}
                  placeholder="词根、谐音、联想…"
                  className="min-w-0 flex-1 rounded-lg border border-faint bg-surface px-3 py-1.5 text-sm text-ink placeholder:text-faint"
                />
                <button
                  type="submit"
                  className="rounded-md bg-pine px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-pine-deep"
                >
                  保存
                </button>
                <button
                  type="button"
                  onClick={() => setEditingMnemonicId(null)}
                  className="rounded-md px-2 py-1 text-xs text-graphite transition-colors hover:bg-surface"
                >
                  取消
                </button>
              </form>
            ) : (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {w.mnemonic ? <p className="text-xs text-faint">助记：{w.mnemonic}</p> : null}
                <button
                  onClick={() => {
                    setEditingMnemonicId(w.id ?? null);
                    setMnemonicDraft(w.mnemonic ?? "");
                  }}
                  className="rounded-md px-2 py-1 text-xs text-graphite transition-colors hover:bg-surface hover:text-pine"
                >
                  助记
                </button>
              </div>
            )}
            {/* 出处回链（S8）：回到学到这个词的那节课 */}
            {w.sourceMessageId ?? w.sourceSessionId ? (
              <Link
                to={`/session/${w.sourceMessageId ?? w.sourceSessionId}`}
                className="mt-1.5 inline-block text-xs text-pine transition-colors hover:text-pine-deep"
              >
                出自这节课
              </Link>
            ) : null}
          </div>
        ) : null}
      </li>
    );
  };

  // ?practice=1：首页「开始今日练习」直达打字练习（默认智能复习）
  if (searchParams.get("practice") === "1") {
    return (
      <div className="space-y-4">
        <Link to="/words" className="inline-block text-xs text-faint transition-colors hover:text-graphite">
          ← 返回词本
        </Link>
        <PracticePage />
      </div>
    );
  }

  // 闪卡自测（B3）用的词条形状
  const flashItems: FlashCardItem[] = words.flatMap((w) =>
    w.id === undefined
      ? []
      : [{ id: w.id, word: w.word, phonetic: w.phonetic, meaning: w.meaning, usage: w.usage }],
  );

  return (
    <div className="pb-10">
      {/* 页首：kicker「词　本」+ 衬线标题 + 细线分隔带（左端松绿短锚点） */}
      <div>
        <p className="kicker">词　本</p>
        <h1 className="mt-2 font-serif text-[2.125rem] font-semibold leading-snug text-ink">
          把词攒成一册
          <span className="ml-3 text-lg font-normal text-graphite">
            {trackFilter === "all" ? "全部词库" : trackTitle(trackFilter)} · 共 {words.length} 则
          </span>
        </h1>
        <div className="rule-line mt-4 mb-6" />
      </div>

      {/* 工具行：胶囊小按钮（危险操作 clay） */}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={PILL_CLASS} onClick={() => importRef.current?.click()}>
          导入词表
        </button>
        <button type="button" className={PILL_CLASS} onClick={() => void handleImportStarter()}>
          导入起步词库
        </button>
        {/* 批量管理（S14）开关：闪卡 tab 不显示入口 */}
        {tab !== "flashcard" ? (
          <button
            type="button"
            aria-pressed={batchMode}
            onClick={toggleBatchMode}
            className={`${PILL_CLASS} ${batchMode ? "border-pine bg-pine-soft text-pine" : ""}`}
          >
            批量管理
          </button>
        ) : null}
        <button type="button" className={PILL_PRIMARY_CLASS} onClick={() => setForm({ mode: "new" })}>
          ＋ 添加单词
        </button>
        <input
          ref={importRef}
          type="file"
          accept=".txt,.json,.xlsx"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleImportFile(file);
            e.target.value = "";
          }}
        />
      </div>

      {importMsg ? <p className="mt-3 text-xs leading-relaxed text-graphite">{importMsg}</p> : null}

      {/* 筛选行：安静文字行——学习内容下拉 + 状态小字切换（书签式） */}
      <div className="mt-5 flex flex-wrap items-baseline gap-x-6 gap-y-2">
        <label className="flex items-center gap-2 text-xs text-graphite">
          学习内容
          <select
            aria-label="学习内容"
            value={trackFilter === "all" ? "all" : String(trackFilter)}
            onChange={(e) => setTrackFilter(e.target.value === "all" ? "all" : Number(e.target.value))}
            className="rounded-md border border-faint bg-surface px-2 py-1 text-xs text-graphite"
          >
            <option value="all">全部</option>
            {tracks.map((t) => (
              <option key={t.id} value={String(t.id)}>
                {t.title}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
          {TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => {
                setTab(t.key);
                // 闪卡 tab 无批量入口：切走即退出批量模式并清空选中
                if (t.key === "flashcard") {
                  setBatchMode(false);
                  setSelected(new Set());
                }
              }}
              className={`border-b-2 pb-1 text-xs tracking-[0.25em] transition-colors ${
                tab === t.key ? "border-pine text-pine" : "border-transparent text-faint hover:text-graphite"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* 批量管理（S14）操作条：计数 + 批量动作 + 全选/取消 + 完成 */}
      {batchMode && tab !== "flashcard" ? (
        <div
          data-testid="batch-bar"
          className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-y border-hair py-2.5"
        >
          <span className="text-xs text-graphite">已选 {selected.size}</span>
          <button type="button" className={PILL_CLASS} onClick={() => runBatchPatch({ status: "mastered" })}>
            标为已掌握
          </button>
          <button type="button" className={PILL_CLASS} onClick={() => runBatchPatch({ errorCount: 0 })}>
            移出错词本（errorCount 清零）
          </button>
          <button type="button" className={PILL_CLASS} onClick={() => runBatchPatch({ favorite: true })}>
            收藏
          </button>
          <button type="button" className={PILL_DANGER_CLASS} onClick={handleBatchDelete}>
            删除
          </button>
          <button type="button" className={PILL_CLASS} onClick={toggleSelectAll}>
            全选/取消
          </button>
          <button
            type="button"
            className={PILL_CLASS}
            onClick={() => {
              setBatchMode(false);
              setSelected(new Set());
            }}
          >
            完成
          </button>
        </div>
      ) : null}

      {form !== null ? (
        <div className="mt-5">
          <WordForm
            trackId={form.mode === "new" && trackFilter !== "all" ? trackFilter : undefined}
            initial={form.mode === "edit" ? form.word : undefined}
            onSaved={() => {
              setForm(null);
              refresh();
              refreshTracks();
            }}
            onCancel={() => setForm(null)}
          />
        </div>
      ) : null}

      {tab === "flashcard" ? (
        <FlashCard words={flashItems} onGrade={handleGrade} onExit={() => setTab("all")} />
      ) : (
        /* 拖拽导入（G4）：列表容器即拖放区，非批量模式才接受文件 */
        <div
          data-testid="word-list"
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDropImport}
          className={`mt-4 rounded-xl border-2 ${
            dragActive ? "border-dashed border-pine bg-pine-soft p-4" : "border-transparent"
          }`}
        >
          {dragActive ? (
            <p className="mb-2 text-center text-sm font-medium text-pine">松开导入词表（txt/json/xlsx）</p>
          ) : null}
          {words.length === 0 ? (
            /* 零态：书卷口吻 */
            <div className="py-12 text-center">
              <p className="font-serif text-lg text-graphite">词本还空着——去课里攒下第一个词。</p>
              <p className="mt-2 text-sm text-faint">
                也可以「导入词表」或「导入起步词库」，先把常用的词请进来。
              </p>
            </div>
          ) : (
            <div className="space-y-8">
              {numberedGroups.map((g) => (
                <section key={g.key}>
                  {g.title !== null ? (
                    <h2 className="kicker mb-1">{g.title}</h2>
                  ) : null}
                  <ul>{g.entries.map(renderEntry)}</ul>
                </section>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
