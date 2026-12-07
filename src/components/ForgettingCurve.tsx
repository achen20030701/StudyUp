/**
 * 遗忘曲线预览：未来 7 天每天到期词数的迷你柱状图（今天高亮）。
 * 「学习手帐」（方案 B）书卷化：去卡片盒子，kicker 小标 + 发丝线 + 松绿细柱。
 * 纯展示：数据由页面用 listWords 取好传入；没有到期词时整块不显示。
 */
export interface ForgettingCurveWord {
  fsrs?: { due: number };
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAY = ["日", "一", "二", "三", "四", "五", "六"];
const BAR_MAX_PX = 32;

export function ForgettingCurve({ words }: { words: ForgettingCurveWord[] }) {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const t0 = startOfToday.getTime();

  // 7 格：今天 + 未来 6 天；没有 fsrs 的新词视为「今天就该学」，逾期的词也归到今天
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const w of words) {
    const due = w.fsrs ? w.fsrs.due : t0;
    const idx = Math.floor((due - t0) / DAY_MS);
    const bucket = idx < 0 ? 0 : idx;
    if (bucket <= 6) counts[bucket] += 1;
  }

  const total = counts.reduce((a, b) => a + b, 0);
  if (total === 0) return null;
  const max = Math.max(...counts, 1);

  return (
    <section>
      <div className="flex items-baseline justify-between">
        <h2 className="kicker">未　来　七　天</h2>
        <span className="text-xs text-faint">今天 {counts[0]} 个</span>
      </div>
      <div className="mt-3 flex items-end gap-1.5">
        {counts.map((n, i) => (
          <div key={i} className="flex flex-1 flex-col items-center gap-1">
            <span className={`text-xs ${i === 0 ? "font-medium text-pine" : "text-faint"}`}>{n}</span>
            <div
              className={`w-full ${i === 0 ? "bg-pine" : "bg-pine/25"}`}
              style={{ height: `${Math.round((n / max) * BAR_MAX_PX) || 2}px` }}
            />
            <span className={`text-[10px] ${i === 0 ? "text-pine" : "text-faint"}`}>
              {i === 0 ? "今天" : WEEKDAY[new Date(t0 + i * DAY_MS).getDay()]}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
