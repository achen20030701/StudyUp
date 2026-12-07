import { describe, expect, it } from "vitest";
import {
  buildTeachingPrompt,
  teachingTools,
  TEACHING_SYSTEM_PROMPT,
} from "../src/ai/prompts";

describe("buildTeachingPrompt", () => {
  it("包含基础提示词、主题与目标", () => {
    const p = buildTeachingPrompt({ trackTitle: "线性代数", trackGoal: "会求特征值", kind: "general" });
    expect(p).toContain(TEACHING_SYSTEM_PROMPT);
    expect(p).toContain("线性代数");
    expect(p).toContain("会求特征值");
    expect(p).toContain("通用学科");
  });

  it("英语类型带 save_words 说明", () => {
    const p = buildTeachingPrompt({ trackTitle: "英语", trackGoal: "", kind: "english" });
    expect(p).toContain("save_words");
    expect(p).toContain("先询问学习者"); // 目标为空时的兜底
  });

  it("有资料时注入资料摘要与引用要求", () => {
    const p = buildTeachingPrompt({
      trackTitle: "世界历史",
      trackGoal: "",
      kind: "general",
      materialExcerpt: "《全球通史》（PDF，共 30 段）：第一章……",
    });
    expect(p).toContain("全球通史");
    expect(p).toContain("优先围绕资料");
  });

  it("无资料时不出现资料段", () => {
    const p = buildTeachingPrompt({ trackTitle: "数学", trackGoal: "学微积分", kind: "general" });
    expect(p).not.toContain("学习资料（用户导入的书籍/文件）");
  });
});

describe("teachingTools", () => {
  it("通用学科不含 save_words", () => {
    const names = teachingTools({ kind: "general", withSearch: false, withMaterials: false }).map((t) => t.name);
    expect(names).toContain("emit_question");
    expect(names).toContain("save_propositions");
    expect(names).toContain("set_phase");
    expect(names).toContain("save_plan");
    expect(names).not.toContain("save_words");
  });

  it("英语含 save_words", () => {
    const names = teachingTools({ kind: "english", withSearch: false, withMaterials: false }).map((t) => t.name);
    expect(names).toContain("save_words");
  });

  it("withSearch 时追加 web_search", () => {
    const names = teachingTools({ kind: "general", withSearch: true, withMaterials: false }).map((t) => t.name);
    expect(names).toContain("web_search");
    expect(
      teachingTools({ kind: "general", withSearch: false, withMaterials: false }).map((t) => t.name),
    ).not.toContain("web_search");
  });

  it("withMaterials 时追加 search_materials", () => {
    const names = teachingTools({ kind: "general", withSearch: false, withMaterials: true }).map((t) => t.name);
    expect(names).toContain("search_materials");
    expect(
      teachingTools({ kind: "general", withSearch: false, withMaterials: false }).map((t) => t.name),
    ).not.toContain("search_materials");
  });
});
