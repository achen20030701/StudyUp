import { describe, expect, it } from "vitest";
import { CUSTOM_PRESET_ID, PROVIDER_PRESETS, findPreset } from "../src/providers";

describe("服务商预设", () => {
  it("id 唯一，且不含自定义保留 id", () => {
    const ids = PROVIDER_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain(CUSTOM_PRESET_ID);
  });

  it("每个预设都有合法的 OpenAI 兼容地址与非空模型名", () => {
    for (const p of PROVIDER_PRESETS) {
      expect(p.baseUrl).toMatch(/^https?:\/\/.+/);
      expect(p.baseUrl).not.toMatch(/\s/); // 无空白
      expect(p.baseUrl).not.toMatch(/\/\/$/); // 无重复结尾斜杠
      expect(p.model.trim().length).toBeGreaterThan(0);
      expect(p.label.trim().length).toBeGreaterThan(0);
      expect(p.keyHint.trim().length).toBeGreaterThan(0);
    }
  });

  it("覆盖主流服务商：Kimi / MiMo / GLM / 千问 / DeepSeek / OpenAI / Gemini / Claude", () => {
    const ids = PROVIDER_PRESETS.map((p) => p.id);
    for (const id of ["kimi", "mimo", "glm", "qwen", "deepseek", "openai", "gemini", "claude"]) {
      expect(ids).toContain(id);
    }
  });

  it("国内云厂商端点为官方地址", () => {
    expect(findPreset("kimi")?.baseUrl).toBe("https://api.moonshot.cn/v1");
    expect(findPreset("mimo")?.baseUrl).toBe("https://api.xiaomimimo.com/v1");
    expect(findPreset("glm")?.baseUrl).toBe("https://open.bigmodel.cn/api/paas/v4");
    expect(findPreset("qwen")?.baseUrl).toBe("https://dashscope.aliyuncs.com/compatible-mode/v1");
  });

  it("本地服务 key 提示说明可留空", () => {
    expect(findPreset("ollama")?.keyHint).toContain("留空");
    expect(findPreset("lmstudio")?.keyHint).toContain("留空");
  });
});
