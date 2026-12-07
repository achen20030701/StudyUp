/**
 * 资料面板：导入 TXT / Markdown / PDF 书籍，切块存本地，供 AI 教学引用。
 * 「学习手帐」形制：kicker 小标题 + 衬线书名行 + .rule-line 分节；资料条目是点线目录行，
 * 导入信息收成 kicker 小字行，预览用 .margin-note 批注形制。行为（解析、落库、剪藏、拖拽）不变。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { parsePdfBuffer, parsePlainText, titleFromFilename, deriveChapters, chunkText, type ParsedMaterial } from "../materials/parse";
import { MaterialsReader } from "./MaterialsReader";
import { addMaterial, deleteMaterial, listMaterials, type MaterialRecord } from "../store/db";
import { Card, Tag } from "./ui";

const FORMAT_LABEL: Record<MaterialRecord["format"], string> = {
  txt: "TXT",
  md: "Markdown",
  pdf: "PDF",
};

export function MaterialsPanel({ trackId }: { trackId: number }) {
  const navigate = useNavigate();
  const [materials, setMaterials] = useState<MaterialRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [reader, setReader] = useState<{ material: MaterialRecord; chunk?: number } | null>(null);
  const [clipOpen, setClipOpen] = useState(false); // 网页剪藏（S10）
  const [clipUrl, setClipUrl] = useState("");
  const [clipTitle, setClipTitle] = useState("");
  const [clipText, setClipText] = useState("");
  const [dragOver, setDragOver] = useState(false); // 拖拽导入（G4）
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(() => {
    void listMaterials(trackId).then((list) => {
      setMaterials(list);
      // 引用跳转（D2）：带锚点进来时自动打开对应资料并定位
      const raw = sessionStorage.getItem("studyup-cite");
      if (raw) {
        sessionStorage.removeItem("studyup-cite");
        try {
          const cite = JSON.parse(raw) as { title: string; chunk: number };
          const target = list.find((m) => m.title === cite.title);
          if (target) setReader({ material: target, chunk: cite.chunk });
        } catch {
          // 坏锚点直接忽略
        }
      }
    });
  }, [trackId]);

  useEffect(refresh, [refresh]);

  async function handleFile(file: File) {
    // 大文件提示（S4）：整本入库会占本机存储
    const maxBytes = 20 * 1024 * 1024;
    if (file.size > maxBytes) {
      const go = window.confirm(
        `这个文件约 ${(file.size / 1024 / 1024).toFixed(1)}MB，解析后会完整存入本机浏览器存储。大文件可能较慢，继续吗？`,
      );
      if (!go) return;
    }
    setBusy(true);
    setError(null);
    try {
      const isPdf = file.name.toLowerCase().endsWith(".pdf");
      let parsed: ParsedMaterial;
      if (isPdf) {
        parsed = await parsePdfBuffer(titleFromFilename(file.name), await file.arrayBuffer());
      } else {
        const format = file.name.toLowerCase().endsWith(".md") || file.name.toLowerCase().endsWith(".markdown") ? "md" : "txt";
        parsed = parsePlainText(titleFromFilename(file.name), await file.text(), format);
      }
      if (parsed.chunks.length === 0) {
        setError("没有解析出文本。换一个含文字的 TXT / Markdown / PDF 文件再试。");
        return;
      }
      await addMaterial({
        trackId,
        title: parsed.title,
        format: parsed.format,
        chunks: parsed.chunks,
        chapters: deriveChapters(parsed.format, parsed.chunks),
      });
      refresh();
    } catch (e) {
      setError(`导入失败：${(e as Error).message}。确认文件可读后重试。`);
    } finally {
      setBusy(false);
    }
  }

  // 阅读视图（D3/D4）：选中文字可「问老师」「存为笔记」
  if (reader) {
    return (
      <div className="space-y-3">
        <button
          onClick={() => setReader(null)}
          className="rounded-full border border-hair bg-surface px-3.5 py-1.5 text-xs tracking-[0.2em] text-graphite transition-colors hover:border-pine hover:text-pine"
        >
          ← 返回资料列表
        </button>
        <MaterialsReader
          material={reader.material}
          initialChunk={reader.chunk}
          onAsk={(quote) => {
            // 问老师：带上原文去教学区（会话里会预填进输入框）
            sessionStorage.setItem("studyup-ask-quote", quote);
            navigate(`/track/${trackId}/teach`);
          }}
        />
      </div>
    );
  }

  return (
    <div
      onDragOver={(e: React.DragEvent) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e: React.DragEvent) => {
        e.preventDefault();
        setDragOver(false);
        const file = e.dataTransfer.files?.[0];
        if (!file) return;
        const ok = /\.(txt|md|markdown|pdf)$/i.test(file.name);
        if (!ok) {
          setError("只支持 TXT / Markdown / PDF 资料文件。");
          return;
        }
        void handleFile(file);
      }}
    >
      <Card className={dragOver ? "border-dashed border-pine bg-pine-soft/40" : ""}>
      {/* 页首：kicker 小标题 + 衬线书名行 + 一句话说明 */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="kicker">资　料</p>
          <h3 className="mt-1.5 font-serif text-xl font-semibold text-ink">学习资料</h3>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-faint">
            导入书籍/讲义，AI 教学会围绕资料内容讲解、出题。文件只存在本机。
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            onClick={() => setClipOpen((v) => !v)}
            disabled={busy}
            className="rounded-full border border-hair bg-surface px-3.5 py-1.5 text-xs text-graphite transition-colors hover:border-pine hover:text-pine disabled:opacity-50"
          >
            剪藏网页
          </button>
          <button
            onClick={() => fileRef.current?.click()}
            disabled={busy}
            className="rounded-full border border-hair bg-surface px-3.5 py-1.5 text-xs text-graphite transition-colors hover:border-pine hover:text-pine disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "解析中…" : "导入文件"}
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".txt,.md,.markdown,.pdf"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleFile(file);
            e.target.value = "";
          }}
        />
      </div>
      <div className="rule-line mt-4" />

      {/* 网页剪藏（S10）：浏览器跨域限制，直接粘贴正文最稳；输入走 .field-line 下划线式 */}
      {clipOpen ? (
        <form
          className="mt-5 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const url = clipUrl.trim();
            const body = clipText.trim();
            if (!body) return;
            const chunks = chunkText(body).map((text) => ({ text }));
            void addMaterial({
              trackId,
              title: clipTitle.trim() || titleFromFilename(url.replace(/^https?:\/\//, "")) || "网页剪藏",
              format: "txt",
              chunks,
              chapters: deriveChapters("txt", chunks),
              sourceUrl: url || undefined,
            }).then(() => {
              setClipOpen(false);
              setClipUrl("");
              setClipText("");
              setClipTitle("");
              refresh();
            });
          }}
        >
          <div className="field-line">
            <input
              value={clipUrl}
              onChange={(e) => setClipUrl(e.target.value)}
              placeholder="原文链接（可选）"
              className="text-sm text-ink placeholder:text-faint"
            />
          </div>
          <div className="field-line">
            <input
              value={clipTitle}
              onChange={(e) => setClipTitle(e.target.value)}
              placeholder="标题（可选，留空按链接推断）"
              className="text-sm text-ink placeholder:text-faint"
            />
          </div>
          <textarea
            value={clipText}
            onChange={(e) => setClipText(e.target.value)}
            rows={5}
            placeholder="把文章正文粘贴到这里（浏览器安全限制，网页内容无法自动抓取）"
            className="w-full resize-y rounded-md border border-faint bg-surface px-3 py-2 text-sm text-ink placeholder:text-faint"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={!clipText.trim()}
              className="rounded-lg bg-pine px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-pine-deep disabled:opacity-50"
            >
              存为资料
            </button>
            <button
              type="button"
              onClick={() => setClipOpen(false)}
              className="rounded-lg border border-hair bg-surface px-3 py-1.5 text-sm text-graphite transition-colors hover:border-pine hover:text-pine"
            >
              取消
            </button>
          </div>
        </form>
      ) : null}

      {error ? <p className="mt-3 text-sm text-clay">{error}</p> : null}

      {materials.length === 0 ? (
        <p className="mt-6 text-center text-sm text-graphite">还没有资料。导入 TXT / Markdown / PDF，让 AI 围绕你的书来教。</p>
      ) : (
        <ul className="mt-5">
          {materials.map((m) => (
            <li key={m.id} className="rule-dot py-3.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1">
                  <span className="truncate font-serif text-[15px] font-semibold text-ink">《{m.title}》</span>
                  <Tag tone="gray">{FORMAT_LABEL[m.format]}</Tag>
                  <span className="text-xs text-faint">{m.chunks.length} 段</span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    onClick={() => setReader({ material: m })}
                    className="rounded-md px-2 py-1 text-xs text-pine transition-colors hover:bg-pine-soft"
                  >
                    阅读
                  </button>
                  <button
                    onClick={() => setExpanded(expanded === m.id ? null : m.id ?? null)}
                    className="rounded-md px-2 py-1 text-xs text-graphite transition-colors hover:bg-paper"
                  >
                    {expanded === m.id ? "收起" : "预览"}
                  </button>
                  <button
                    onClick={() => {
                      if (window.confirm(`删除《${m.title}》？`)) void deleteMaterial(m.id!).then(refresh);
                    }}
                    className="rounded-md px-2 py-1 text-xs text-faint transition-colors hover:bg-clay-soft hover:text-clay"
                  >
                    删除
                  </button>
                </div>
              </div>
              <p className="kicker mt-1.5">导入于 {new Date(m.importedAt).toLocaleString("zh-CN")}</p>
              {expanded === m.id ? (
                <div className="margin-note mt-3 max-h-80 space-y-3 overflow-y-auto">
                  {m.chunks.slice(0, 8).map((c, ci) => (
                    <div key={ci}>
                      <div className="text-[10px] text-faint">
                        {c.page != null ? `第 ${c.page} 页附近` : `第 ${ci + 1} 段`}
                      </div>
                      <p className="select-text whitespace-pre-wrap text-xs leading-[1.9] text-graphite">
                        {c.text.slice(0, 600)}
                        {c.text.length > 600 ? "…" : ""}
                      </p>
                    </div>
                  ))}
                  {m.chunks.length > 8 ? (
                    <p className="text-[10px] text-faint">还有 {m.chunks.length - 8} 段未显示（AI 教学时可检索全文）。</p>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
    </div>
  );
}
