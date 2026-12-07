/**
 * 界面基础件：统一视觉语言（安静的书桌）。保持 API 稳定，改观感即可全局生效。
 *
 * 组件纪律（全站统一几档，不再各自发明）：
 * - 圆角：卡片 12px（rounded-xl）｜按钮/输入 8px（rounded-lg）｜小 chip 6px（rounded-md）｜状态/筛选 pill（rounded-full）
 * - 发丝线：结构分隔只用 border-hair；输入/控件边界用 faint 等可辨描边（对比 ≥3:1），仍保持 1px
 * - 字阶成对：卡片标题 text-sm font-medium text-ink｜正文 text-sm text-graphite｜辅助 text-xs text-faint
 */
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

export function Card({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-xl border border-hair bg-surface p-5 shadow-[0_1px_2px_rgba(25,28,34,0.04),0_14px_32px_-20px_rgba(25,28,34,0.14)] ${className}`}
    >
      {children}
    </div>
  );
}

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "ghost" | "danger";
}) {
  const base =
    "inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium transition-colors active:opacity-90 disabled:cursor-not-allowed";
  const styles = {
    // 禁用态不用透明度洗白（白字会掉到约 2.2:1）：灰底墨字一眼可辨（约 4.9:1），启用态不变
    primary:
      "bg-pine text-white hover:bg-pine-deep disabled:bg-hair disabled:text-graphite disabled:opacity-100",
    ghost: "border border-hair bg-surface text-graphite hover:border-pine hover:text-pine disabled:opacity-50",
    danger: "border border-clay/30 bg-surface text-clay hover:bg-clay-soft disabled:opacity-50",
  }[variant];
  return <button className={`${base} ${styles} ${className}`} {...props} />;
}

export function TextField({
  label,
  hint,
  className = "",
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-graphite">{label}</span>
      <input
        className={`w-full rounded-lg border border-faint bg-surface px-3 py-2 text-sm text-ink transition-colors placeholder:text-faint hover:border-graphite ${className}`}
        {...props}
      />
      {hint ? <span className="mt-1 block text-xs text-faint">{hint}</span> : null}
    </label>
  );
}

/** 轻量状态标记：点 + 文字，替代到处贴的彩色胶囊 */
export function Tag({
  children,
  tone = "gray",
}: {
  children: ReactNode;
  tone?: "gray" | "green" | "red" | "blue";
}) {
  const tones = {
    gray: "text-faint",
    green: "text-pine",
    red: "text-clay",
    blue: "text-pine",
  }[tone];
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${tones}`}>
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          tone === "red" ? "bg-clay" : tone === "gray" ? "bg-faint" : "bg-pine"
        }`}
      />
      {children}
    </span>
  );
}
