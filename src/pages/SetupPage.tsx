/**
 * 首次启动配置页（开卷配置）：「学习手帐」书封布局（方案 B）。
 * 左侧扉页（品牌小标 + 衬线大标题 + 开卷语）+ 右侧「开卷卡」表单；
 * 字段全空起步，只有下拉选中预设才自动填服务地址与模型名，API Key 永远手动填。
 * 未配置无法进入主应用（无降级模式）。
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { testConnection, AiError, normalizeBaseUrl } from "../ai/client";
import type { ProviderConfig } from "../ai/types";
import { useConfig } from "../config-context";
import { CUSTOM_PRESET_ID, PROVIDER_PRESETS, findPreset } from "../providers";

/** 表单行：kicker 小字距标签 + 下划线式输入容器（聚焦转松绿） */
function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className="kicker mb-2 block">
        {label}
      </label>
      <div className="field-line relative">{children}</div>
    </div>
  );
}

/** 错误人话化：AiError 文案本身可直接展示，其余兜底 */
function errorText(err: unknown): string {
  return err instanceof AiError ? err.message : `连接失败：${(err as Error).message}`;
}

export default function SetupPage() {
  const { saveProvider, enterOffline } = useConfig();
  // 字段全空：服务商默认「未选择」，地址 / Key / 模型名都从空开始
  const [presetId, setPresetId] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const preset = findPreset(presetId);

  /** 下拉切换：选中预设才自动填充服务地址与模型名（仍可手动修改），Key 不动 */
  function applyPreset(id: string) {
    setPresetId(id);
    setMessage(null);
    const p = findPreset(id);
    if (p) {
      setBaseUrl(p.baseUrl);
      setModel(p.model);
    }
  }

  function buildConfig(): ProviderConfig {
    return {
      baseUrl: normalizeBaseUrl(baseUrl),
      apiKey: apiKey.trim(),
      model: model.trim(),
    };
  }

  /** 只测连通，不保存 */
  async function verifyOnly() {
    const config = buildConfig();
    if (!config.baseUrl || !config.model) {
      setMessage({ ok: false, text: "请填写服务地址与模型名。" });
      return;
    }
    setTesting(true);
    setMessage(null);
    try {
      await testConnection(config);
      setMessage({ ok: true, text: "连接成功，随时可以开卷。" });
    } catch (err) {
      setMessage({ ok: false, text: errorText(err) });
    } finally {
      setTesting(false);
    }
  }

  /** 开卷：验证连接通过后保存配置 */
  async function verifyAndSave(e: FormEvent) {
    e.preventDefault();
    const config = buildConfig();
    if (!config.baseUrl || !config.model) {
      setMessage({ ok: false, text: "请填写服务地址与模型名。" });
      return;
    }
    setTesting(true);
    setMessage(null);
    try {
      await testConnection(config);
      await saveProvider(config);
      setMessage({ ok: true, text: "连接成功，正在进入…" });
    } catch (err) {
      setMessage({ ok: false, text: errorText(err) });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center px-4 py-10 md:py-14">
      <div className="flex w-full max-w-[980px] flex-col overflow-hidden rounded-[14px] border border-hair bg-surface shadow-xl md:flex-row">
        {/* 左：扉页 */}
        <div className="relative w-full shrink-0 bg-surface px-8 py-12 md:w-[380px] md:px-11 md:py-14">
          {/* 右缘书签布条：pine 竖条 + 底端燕尾（纯 CSS） */}
          <div aria-hidden className="absolute right-[-2px] top-[120px]">
            <div className="book-mark h-[150px] w-2.5" />
          </div>

          <p className="kicker">STUDYUP · 学习手帐</p>
          <h1 className="mt-3.5 font-serif text-[38px] font-semibold leading-[1.3] text-ink sm:text-[44px]">
            一本<span className="text-pine">新的手帐</span>
            <br />
            今天开卷
          </h1>
          <p className="mt-1.5 text-[14px] tracking-[2px] text-faint">
            — AI 老师 · 本地数据 · 无账号 —
          </p>
          <p className="mt-[34px] font-serif text-[14.5px] italic leading-[2.1] text-graphite">
            “学习的东西都存在你自己这台机器上。
            <br />
            填一张小小的配置卡，
            <br />
            老师就能开始讲课了。”
          </p>
        </div>

        {/* 右：开卷卡 */}
        <div className="flex-1 bg-paper/70 px-8 py-11 md:px-[52px] md:py-[52px]">
          <p className="kicker mb-[22px]">开　卷　卡</p>

          <form onSubmit={verifyAndSave}>
            <div className="mb-[22px]">
              <Field label="服务提供商" htmlFor="setup-provider">
                <select
                  id="setup-provider"
                  value={presetId}
                  onChange={(e) => applyPreset(e.target.value)}
                  className="appearance-none pr-5 text-[15.5px] text-ink"
                >
                  <option value="">未选择</option>
                  {PROVIDER_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                  <option value={CUSTOM_PRESET_ID}>自定义</option>
                </select>
                <span
                  aria-hidden
                  className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 text-[11px] text-graphite"
                >
                  ▾
                </span>
              </Field>
            </div>

            <div className="mb-[22px]">
              <Field label="API 地址" htmlFor="setup-base-url">
                <input
                  id="setup-base-url"
                  type="text"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="选择服务商后自动填写"
                  spellCheck={false}
                  autoComplete="off"
                  className="text-[15.5px] text-ink"
                />
              </Field>
            </div>

            <div className="mb-[22px] grid gap-x-6 gap-y-[22px] sm:grid-cols-2">
              <div>
                <Field label="API Key" htmlFor="setup-api-key">
                  <input
                    id="setup-api-key"
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="sk-…（只存本机）"
                    autoComplete="off"
                    className="text-[15.5px] text-ink"
                  />
                </Field>
                {preset?.keyHint ? (
                  <p className="mt-1.5 text-xs leading-relaxed text-faint">{preset.keyHint}</p>
                ) : null}
              </div>
              <Field label="模型名" htmlFor="setup-model">
                <input
                  id="setup-model"
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="如 gpt-4o-mini"
                  spellCheck={false}
                  autoComplete="off"
                  className="text-[15.5px] text-ink"
                />
              </Field>
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <button
                type="submit"
                disabled={testing}
                className="rounded-full bg-pine px-[26px] py-[9px] text-[13.5px] font-medium text-white transition-colors hover:bg-pine-deep disabled:cursor-not-allowed disabled:opacity-60"
              >
                {testing ? "正在验证连接…" : "开卷 · 进入学习台"}
              </button>
              <button
                type="button"
                onClick={() => void verifyOnly()}
                disabled={testing}
                className="rounded-full border border-hair px-[26px] py-[9px] text-[13.5px] text-graphite transition-colors hover:border-pine hover:text-pine disabled:cursor-not-allowed disabled:opacity-60"
              >
                先测试连接
              </button>
            </div>

            {message ? (
              <p role="status" className={`mt-4 text-sm ${message.ok ? "text-pine" : "text-clay"}`}>
                {message.text}
              </p>
            ) : null}
          </form>

          {/* 页脚小字 */}
          <div className="mt-[26px] text-xs leading-[1.9] text-faint">
            <p>数据只在这台机器上，不会上传；导出备份随时带走。</p>
            <p>
              还没有 Key？
              <span className="text-graphite underline decoration-dotted underline-offset-[3px]">
                先看看怎么获取
              </span>
              　·　
              <button
                type="button"
                onClick={enterOffline}
                className="text-graphite underline decoration-dotted underline-offset-[3px] hover:text-pine"
              >
                离线管理本地数据
              </button>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
