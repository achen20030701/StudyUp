/**
 * 数学符号输入垫：点一下插到输入框光标处。
 * 解决"用户打不出 ²、√、× 这些符号"的问题——便捷优先，键盘打不出就点。
 */

/** 常用数学符号（按代数/运算分组排列） */
export const MATH_SYMBOLS = [
  "²", "³", "¹", "⁰", "⁻",
  "±", "×", "÷", "√", "≠",
  "≤", "≥", "≈", "π", "°",
  "∞", "(", ")",
];

/** 在输入框光标处插入字符（保留焦点，随后继续输入） */
export function insertAtCaret(
  el: HTMLInputElement | HTMLTextAreaElement | null,
  ch: string,
): void {
  if (!el) return;
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? start;
  el.setRangeText(ch, start, end, "end");
  el.focus();
}

export function SymbolPad({
  getTarget,
  className = "",
}: {
  /** 拿到要插入的输入框（点击时实时取，避免闭包拿旧引用） */
  getTarget: () => HTMLInputElement | HTMLTextAreaElement | null;
  className?: string;
}) {
  return (
    <div className={`flex flex-wrap gap-1 ${className}`} aria-label="数学符号">
      {MATH_SYMBOLS.map((s) => (
        <button
          key={s}
          type="button"
          title={`插入 ${s}`}
          onMouseDown={(e) => e.preventDefault()} // 不抢输入框焦点
          onClick={() => insertAtCaret(getTarget(), s)}
          className="min-w-7 rounded-md border border-hair bg-surface px-1.5 py-0.5 text-sm leading-5 text-graphite transition-colors hover:border-pine hover:text-pine"
        >
          {s}
        </button>
      ))}
    </div>
  );
}
