// 书籍/文件解析模块（src/materials/parse.ts）的行为测试
// 注：PDF 路径依赖 pdfjs worker 与浏览器环境，Node 下不跑（见底部 describe.skip），
//     需在浏览器中人工验证，方法见交付报告。
import { describe, expect, it } from "vitest";
import {
  chunkText,
  parsePdfBuffer,
  parsePlainText,
  titleFromFilename,
} from "../src/materials/parse";

describe("chunkText", () => {
  it("空串返回空数组", () => {
    expect(chunkText("")).toEqual([]);
  });

  it("短文返回 1 块", () => {
    expect(chunkText("hello world")).toEqual(["hello world"]);
  });

  it("多段按空行聚合且每块不超限", () => {
    const text = "甲甲甲甲\n\n乙乙乙乙\n\n丙丙丙丙\n\n丁丁丁丁";
    const chunks = chunkText(text, 20);
    expect(chunks.length).toBe(2);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(20);
      expect(c).not.toBe("");
    }
    // 段落内容不丢、按 \n\n 聚合
    expect(chunks[0]).toBe("甲甲甲甲\n\n乙乙乙乙\n\n丙丙丙丙");
    expect(chunks[1]).toBe("丁丁丁丁");
  });

  it("单段超限才硬切", () => {
    const chunks = chunkText("x".repeat(45), 20);
    expect(chunks).toEqual(["x".repeat(20), "x".repeat(20), "x".repeat(5)]);
  });

  it("恰好等于上限不切", () => {
    expect(chunkText("y".repeat(20), 20)).toEqual(["y".repeat(20)]);
    // 超 1 个字符才切
    expect(chunkText("z".repeat(21), 20)).toEqual(["z".repeat(20), "z"]);
  });

  it("默认 maxChars=2000", () => {
    const chunks = chunkText("p".repeat(4500));
    expect(chunks.map((c) => c.length)).toEqual([2000, 2000, 500]);
  });

  it("块去首尾空白、空段落丢弃", () => {
    expect(chunkText("  hello  \n\n   \n\n  world  ")).toEqual(["hello\n\nworld"]);
    expect(chunkText("\n\n\n")).toEqual([]);
    expect(chunkText("  \t \n\n  ")).toEqual([]);
  });

  it("非法 maxChars 抛错", () => {
    expect(() => chunkText("a", 0)).toThrow();
  });
});

describe("parsePlainText（txt）", () => {
  it("标题不丢、格式正确", () => {
    const result = parsePlainText("线性代数笔记", "第一段。\n\n第二段。", "txt");
    expect(result.title).toBe("线性代数笔记");
    expect(result.format).toBe("txt");
  });

  it("切块数合理、块非空且不超限", () => {
    const paras = ["甲".repeat(900), "乙".repeat(900), "丙".repeat(900)];
    const result = parsePlainText("大文件", paras.join("\n\n"), "txt");
    // 900+2+900=1802；再加一段超 2000，故 2 块
    expect(result.chunks.length).toBe(2);
    for (const c of result.chunks) {
      expect(c.text).not.toBe("");
      expect(c.text.length).toBeLessThanOrEqual(2000);
      expect(c.page).toBeUndefined(); // 文本类不带页码
    }
  });

  it("纯空白输入返回空 chunks", () => {
    expect(parsePlainText("空白", "  \n\n \t \n ", "txt").chunks).toEqual([]);
  });
});

describe("parsePlainText（md）", () => {
  it("带标题的文档按节切，每节保留标题行", () => {
    const md = [
      "# 第一章",
      "这是第一章内容。",
      "",
      "## 1.1 小节",
      "小节内容。",
      "",
      "# 第二章",
      "第二章内容。",
    ].join("\n");
    const result = parsePlainText("高数笔记", md, "md");
    expect(result.format).toBe("md");
    expect(result.chunks.length).toBe(3);
    expect(result.chunks[0].text).toContain("# 第一章");
    expect(result.chunks[1].text).toContain("## 1.1 小节");
    expect(result.chunks[2].text).toContain("# 第二章");
    // 标题行内容不丢
    expect(result.chunks[0].text).toContain("这是第一章内容。");
    for (const c of result.chunks) expect(c.page).toBeUndefined();
  });

  it("无标题时退化为整篇 chunkText", () => {
    const content = "前言段落。\n\n正文段落。\n\n结尾段落。";
    const result = parsePlainText("无标题", content, "md");
    expect(result.chunks.map((c) => c.text)).toEqual(chunkText(content));
    expect(result.chunks.length).toBe(1);
  });

  it("纯空白输入返回空 chunks", () => {
    expect(parsePlainText("空白", "\n\n  \n", "md").chunks).toEqual([]);
  });
});

describe("titleFromFilename", () => {
  it("带扩展名去扩展名", () => {
    expect(titleFromFilename("线性代数笔记.pdf")).toBe("线性代数笔记");
    expect(titleFromFilename("notes.txt")).toBe("notes");
  });

  it("多个点只去最后一个扩展名", () => {
    expect(titleFromFilename("数据结构.v2.final.pdf")).toBe("数据结构.v2.final");
  });

  it("无扩展名原样返回", () => {
    expect(titleFromFilename("README")).toBe("README");
    expect(titleFromFilename(".gitignore")).toBe(".gitignore");
  });
});

// PDF 路径需浏览器人工验证：Node 环境无 DOM canvas / worker，跳过真跑 pdfjs。
// 浏览器验证方法见交付报告（临时页面里 fetch PDF → ArrayBuffer → parsePdfBuffer）。
describe.skip("parsePdfBuffer（浏览器人工验证）", () => {
  it("解析失败应抛中文 Error", async () => {
    await expect(parsePdfBuffer("坏文件", new ArrayBuffer(0))).rejects.toThrow(/PDF 解析失败/);
  });
});
