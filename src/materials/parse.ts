// 书籍/文件解析模块：把 TXT / Markdown / PDF 解析成 AI 教学用的文本切块
// 纯 TS（无 React）；PDF 依赖 pdfjs-dist，动态 import 以免首屏背上体积

import type { PDFDocumentLoadingTask } from "pdfjs-dist";

/** 解析出的单个文本块；page 为 PDF 页码（1 起），文本类材料不带 */
export interface ParsedChunk {
  page?: number;
  text: string;
}

/** 一份解析完成的材料 */
export interface ParsedMaterial {
  title: string;
  format: "txt" | "md" | "pdf";
  chunks: ParsedChunk[];
}

/** 默认切块上限（字符数） */
const DEFAULT_MAX_CHARS = 2000;

/** Markdown 标题行：1~6 个 # 后跟空格 */
const MD_HEADING = /^#{1,6} /;

/** 带页码归属的段落 */
interface TaggedPara {
  text: string;
  page?: number;
}

// 段落聚合切块：段落边界聚合，单段超限才硬切；返回的每块非空且不超 maxChars
function chunkTagged(paras: readonly TaggedPara[], maxChars: number): ParsedChunk[] {
  const chunks: ParsedChunk[] = [];
  let buf = "";
  let bufPage: number | undefined;

  const flush = (): void => {
    const text = buf.trim();
    if (text) chunks.push(bufPage === undefined ? { text } : { text, page: bufPage });
    buf = "";
    bufPage = undefined;
  };

  for (const para of paras) {
    const text = para.text.trim();
    if (!text) continue; // 空段落丢弃

    if (text.length > maxChars) {
      // 单段超限：先结束当前块，再把长段硬切成 maxChars 大小
      flush();
      for (let i = 0; i < text.length; i += maxChars) {
        const piece = text.slice(i, i + maxChars).trim();
        if (piece) {
          chunks.push(para.page === undefined ? { text: piece } : { text: piece, page: para.page });
        }
      }
      continue;
    }

    const sep = buf ? "\n\n" : "";
    if (buf.length + sep.length + text.length > maxChars) flush();
    if (!buf) bufPage = para.page;
    buf += (buf ? "\n\n" : "") + text;
  }
  flush();
  return chunks;
}

/** 把文本按空行（\n\n）切成段落（忽略空段） */
function splitParagraphs(text: string): TaggedPara[] {
  return text
    .replace(/\r\n/g, "\n")
    .split("\n\n")
    .map((t) => ({ text: t }));
}

/**
 * 把整篇文本切成不超过 maxChars 的块。
 * 按段落边界（空行）聚合；单段超 maxChars 时才硬切；块去首尾空白，空块丢弃。
 */
export function chunkText(text: string, maxChars: number = DEFAULT_MAX_CHARS): string[] {
  if (!Number.isFinite(maxChars) || maxChars < 1) {
    throw new Error("maxChars 必须大于 0");
  }
  return chunkTagged(splitParagraphs(text), Math.floor(maxChars)).map((c) => c.text);
}

/** 把 Markdown 文档按标题行切成「节」（标题行归入所在节）；无标题则整篇一节 */
function splitMarkdownSections(content: string): string[] {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const sections: string[] = [];
  let current: string[] = [];
  for (const line of lines) {
    // 遇到标题行且当前节已有正文时开新节；节首的空行并入新节
    if (MD_HEADING.test(line) && current.some((l) => l.trim() !== "")) {
      sections.push(current.join("\n"));
      current = [];
    }
    current.push(line);
  }
  sections.push(current.join("\n"));
  return sections;
}

/**
 * 解析纯文本材料。
 * txt：整篇 chunkText；md：按标题行切节（每节保留标题行），节内再 chunkText。
 */
export function parsePlainText(
  title: string,
  content: string,
  format: "txt" | "md",
): ParsedMaterial {
  if (format === "txt") {
    return { title, format, chunks: chunkText(content).map((text) => ({ text })) };
  }
  const chunks: ParsedChunk[] = [];
  for (const section of splitMarkdownSections(content)) {
    chunks.push(...chunkText(section).map((text) => ({ text })));
  }
  return { title, format: "md", chunks };
}

/**
 * 解析 PDF：逐页取文本，多页聚合切块（maxChars=2000），每块带起始页码（1 起）。
 * 空页跳过；解析失败抛出带中文原因的 Error。
 */
export async function parsePdfBuffer(title: string, data: ArrayBuffer): Promise<ParsedMaterial> {
  let loadingTask: PDFDocumentLoadingTask | null = null;
  try {
    // 动态 import：pdfjs 体积大，仅在真正解析 PDF 时才加载
    const pdfjs = await import("pdfjs-dist");
    // worker 文件名以包内实际文件为准（pdfjs-dist@6.5.x 为 pdf.worker.min.mjs）
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      "pdfjs-dist/build/pdf.worker.min.mjs",
      import.meta.url,
    ).toString();

    loadingTask = pdfjs.getDocument({ data: new Uint8Array(data) });
    const doc = await loadingTask.promise;

    // 逐页抽取文本；页文本全空的跳过
    const paras: TaggedPara[] = [];
    for (let pageNo = 1; pageNo <= doc.numPages; pageNo++) {
      const page = await doc.getPage(pageNo);
      const content = await page.getTextContent();
      // items 为 TextItem | TextMarkedContent 联合，仅 TextItem 带 str
      const text = content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .trim();
      if (text) paras.push({ text, page: pageNo });
    }

    // 多页聚合切块，chunk.page = 该块起始页（1 起）
    return { title, format: "pdf", chunks: chunkTagged(paras, DEFAULT_MAX_CHARS) };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`PDF 解析失败：${reason}`);
  } finally {
    // 释放 worker/传输资源；清理失败不影响结果
    if (loadingTask) await loadingTask.destroy().catch(() => undefined);
  }
}

/** 从文件名取标题：去掉最后一个扩展名（保留其余点），无扩展名则原样返回 */
export function titleFromFilename(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

/** 章节推导（D1）：从切块首行识别章节标题（md 标题 / 中文"第N章"式 / 独立短行），供阅读器导航 */
export function deriveChapters(
  format: "txt" | "md" | "pdf",
  chunks: { text: string }[],
): { title: string; startChunk: number }[] {
  const chapters: { title: string; startChunk: number }[] = [];
  chunks.forEach((chunk, index) => {
    const first = chunk.text.split("\n")[0]?.trim() ?? "";
    if (!first) return;
    const isMdHeading = format === "md" && /^#{1,6}\s+/.test(first);
    const isChapterLine = /^第[0-9一二三四五六七八九十百]+[章节讲回部]/.test(first);
    const isShortStandalone = first.length <= 20 && !/[，。；,.;]/.test(first) && index > 0;
    if (isMdHeading || isChapterLine || isShortStandalone) {
      const title = first.replace(/^#{1,6}\s+/, "").slice(0, 40);
      // 相邻同名去重
      if (chapters.length === 0 || chapters[chapters.length - 1].title !== title) {
        chapters.push({ title, startChunk: index });
      }
    }
  });
  // 章节太少没有导航意义
  return chapters.length >= 2 ? chapters : [];
}
