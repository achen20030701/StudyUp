/**
 * 首页：「学习手帐」（方案 B）——
 * 日期页眉 + 衬线大标题 + 细线分隔带；批注式「今日一练」；点线目录；页边续读与批注。
 * 样式只组合 index.css 的书卷公共件（.kicker/.rule-line/.rule-dot/.margin-note/.book-mark）
 * 与 @theme 令牌，不写死颜色，深浅色两用。
 */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  findDueWords,
  getSession,
  getSetting,
  listSessions,
  type SessionRecord,
} from "../store/db";
import { useTracks } from "../track-context";

const ONBOARDED_KEY = "studyup-onboarded";

const ONBOARD_STEPS = ["添加学习内容", "开始教学，AI 自动存词", "去打字练习强化记忆"];

/** 描边书签钮：今日练习 / 添加学习内容 / 回到这节课 共用 */
const CTA_CLASS =
  "mt-3.5 inline-block rounded-md border border-pine px-5 py-2 text-sm text-pine transition-colors hover:bg-pine-soft";

function isOnboarded(): boolean {
  try {
    return localStorage.getItem(ONBOARDED_KEY) !== null;
  } catch {
    // localStorage 不可用时不再打扰
    return true;
  }
}

/** 页首日期行：二〇二六年 · 学习手帐（toLocaleDateString("zh-CN") 取年份后转汉字数字） */
function dateKicker(now: Date): string {
  const year = now
    .toLocaleDateString("zh-CN", { year: "numeric" })
    .replace(/\d/g, (d) => "〇一二三四五六七八九"[Number(d)]);
  return `${year} · 学习手帐`;
}

/** 相对日子：今天 / 昨天 / N 天前 */
function relativeDay(ts: number, now: number = Date.now()): string {
  const days = Math.floor((now - ts) / 86_400_000);
  if (days <= 0) return "今天";
  if (days === 1) return "昨天";
  if (days < 30) return `${days} 天前`;
  return `${Math.floor(days / 30)} 个月前`;
}

/** 汉字序数：壹/贰/…/拾/拾壹…（目录行前缀），两位以上退化为数字 */
function cnOrdinal(n: number): string {
  const digits = "零壹贰叁肆伍陆柒捌玖";
  if (n < 10) return digits[n];
  if (n < 20) return `拾${n === 10 ? "" : digits[n - 10]}`;
  return String(n);
}

/** 「上次学到哪」的一句话：取最后一条讲解的首行，过长截断 */
function lastTeachLine(messages: SessionRecord["messages"]): string | null {
  const last = [...messages].reverse().find((m) => m.role === "assistant" && m.content.trim() !== "");
  const line = (last?.content ?? "").trim().split("\n")[0].trim();
  if (!line) return null;
  return line.length > 40 ? `${line.slice(0, 40)}…` : line;
}

export default function HomePage() {
  const { tracks } = useTracks();
  const [showGuide, setShowGuide] = useState(() => !isOnboarded());
  // 每日一练：全部学习内容合计的到期复习数（null 表示还在数 / 数不出来就不打扰）
  const [dueCount, setDueCount] = useState<number | null>(null);
  // 继续上次（G6）：最近打开的会话一键回到
  const [lastSession, setLastSession] = useState<{ id: string; title: string; line: string } | null>(null);
  // 目录行右侧小字（如「2 则 · 昨天」/「未启」）；null = 数据层数不出来就留空
  const [rowMeta, setRowMeta] = useState<Map<number, string> | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const id = await getSetting<string | null>("lastSessionId", null);
        if (!id) return;
        const s = await getSession(id);
        if (alive && s) {
          setLastSession({
            id: s.id,
            title: s.title || s.goal,
            line: lastTeachLine(s.messages) ?? "上次学到这里，回来继续。",
          });
        }
      } catch {
        // 数据层不可用时隐藏「续读」，不影响首页其余内容
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const due = await findDueWords(Date.now());
        if (alive) setDueCount(due.length);
      } catch {
        // 数据层不可用时隐藏这卡片，不影响首页其余内容
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const entries = await Promise.all(
          tracks.map(async (t) => {
            const sessions = await listSessions(t.id);
            const latest = sessions[0]?.updatedAt ?? t.updatedAt;
            const meta =
              sessions.length > 0 ? `${sessions.length} 则 · ${relativeDay(latest)}` : "未启";
            return [t.id ?? -1, meta] as const;
          }),
        );
        if (alive) setRowMeta(new Map(entries));
      } catch {
        // 数据层不可用时目录行只留名称，不打扰
      }
    })();
    return () => {
      alive = false;
    };
  }, [tracks]);

  const dismissGuide = () => {
    try {
      localStorage.setItem(ONBOARDED_KEY, "1");
    } catch {
      // 写不进去也只影响下次是否再显示
    }
    setShowGuide(false);
  };

  return (
    <div className="pb-10">
      {/* 页首：日期页眉 + 衬线大标题 + 细线分隔带（左端松绿短锚点）
          不用 <header>：避免与 App 移动头栏同占 banner 角色（responsive-theme 断言唯一） */}
      <div>
        <p className="kicker">{dateKicker(new Date())}</p>
        <h1 className="mt-2 font-serif text-[2.125rem] font-semibold leading-snug text-ink">
          今天<span className="font-normal text-graphite">，把记忆拉回来</span>
        </h1>
        <div className="rule-line mt-4 mb-7" />
      </div>

      {/* 新手引导：书签布条 + 三步小条 */}
      {showGuide ? (
        <div className="fade-in mb-7 flex items-center gap-3">
          <span aria-hidden="true" className="book-mark h-5 shrink-0" />
          <ol className="flex flex-1 flex-wrap gap-x-4 gap-y-1 text-sm text-graphite">
            {ONBOARD_STEPS.map((step, i) => (
              <li key={step}>
                {i + 1}. {step}
              </li>
            ))}
          </ol>
          <button
            onClick={dismissGuide}
            className="shrink-0 rounded-md px-2 py-1 text-xs text-faint transition-colors hover:bg-surface hover:text-graphite"
          >
            关闭
          </button>
        </div>
      ) : null}

      <div className="flex flex-col gap-11 md:flex-row">
        {/* 左栏：批注式今日一练 + 点线目录 */}
        <div className="min-w-0 flex-1 md:flex-[1.6]">
          {/* 批注块：今天到点的词一眼可见（数不出来就整体隐藏） */}
          {dueCount === null ? null : (
            <section className="margin-note fade-in">
              {dueCount > 0 ? (
                <>
                  <p className="font-serif text-5xl font-semibold leading-none text-pine">{dueCount} 个词</p>
                  <p className="mt-2.5 text-base leading-relaxed text-graphite">
                    今天到点 —— 到期复习与新词都在里面，练一遍就走。
                  </p>
                  <Link to="/words?practice=1" className={CTA_CLASS}>
                    开始今日练习
                  </Link>
                </>
              ) : (
                <>
                  <h2 className="font-serif text-xl font-semibold text-ink">
                    今天没有到期复习，去学点新东西吧
                  </h2>
                  <p className="mt-2 text-base leading-relaxed text-graphite">
                    复习都跟上了，趁热加点新内容。
                  </p>
                  <Link to="/add" className={CTA_CLASS}>
                    添加学习内容
                  </Link>
                </>
              )}
            </section>
          )}

          {/* 目录：学习内容点线行 */}
          <section className="mt-9">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="kicker">目　录</h2>
              <Link to="/add" className="text-xs text-graphite transition-colors hover:text-pine">
                ＋ 添加新内容
              </Link>
            </div>
            {tracks.length === 0 ? (
              <p className="mt-4 rounded-lg border border-hair bg-surface px-4 py-6 text-center text-sm text-graphite">
                还没有学习内容。点「添加学习内容」，输入想学的主题开始第一课。
              </p>
            ) : (
              <ul className="mt-1">
                {tracks.map((t, i) => (
                  <li key={t.id}>
                    <Link
                      to={`/track/${t.id}/teach`}
                      className="rule-dot group -mx-2 flex items-baseline px-2 py-2.5 transition-colors hover:bg-pine-soft/50 hover:text-pine"
                    >
                      <span className="w-[30px] shrink-0 text-xs text-faint">{cnOrdinal(i + 1)}</span>
                      <span className="truncate font-serif text-lg font-semibold">{t.title}</span>
                      <span aria-hidden="true" className="rule-dot mx-2.5 mb-1.5 flex-1" />
                      <span className="shrink-0 text-xs text-faint group-hover:text-pine">
                        {rowMeta?.get(t.id ?? -1)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* 右栏（页边）：续读 + 批注；窄屏折到目录下方 */}
        <aside className="md:flex-1 md:border-l md:border-hair md:pl-8">
          {lastSession ? (
            <section className="mb-8">
              <h2 className="kicker">续　读</h2>
              <p className="mt-2 font-serif text-lg font-semibold text-ink">{lastSession.title}</p>
              <p className="mt-1.5 text-[0.84rem] leading-[1.9] text-graphite">{lastSession.line}</p>
              <Link to={`/session/${lastSession.id}`} className={CTA_CLASS}>
                回到这节课
              </Link>
            </section>
          ) : null}
          <section className="border-t border-hair pt-5">
            <h2 className="kicker">批　注</h2>
            <p className="mt-2 text-sm italic leading-loose text-graphite">
              书卷感设计：衬线字、点线目录、书签色短线、批注式边注。
              <br />
              每页都像翻开一本自己的学习手帐。
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
