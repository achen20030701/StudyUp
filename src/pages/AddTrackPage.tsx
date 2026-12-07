/**
 * 添加学习内容：输入想学的主题 → 创建 track → 进入教学。
 */
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Button, Card, TextField } from "../components/ui";
import { createTrack } from "../store/db";
import { useTracks } from "../track-context";

const KIND_OPTIONS = [
  { value: "general", label: "通用学科（数学/历史/编程…）", desc: "AI 教学 + 出题练习 + 资料" },
  { value: "english", label: "英语", desc: "额外带「打字背单词」记忆模块" },
] as const;

export default function AddTrackPage() {
  const navigate = useNavigate();
  const { refresh } = useTracks();
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<"general" | "english">("general");
  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const t = title.trim();
    if (!t || busy) return;
    setBusy(true);
    setError(null);
    try {
      const id = await createTrack({ title: t, kind, goal: goal.trim() });
      await refresh();
      navigate(`/track/${id}/teach`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-lg">
      <h1 className="text-xl font-semibold text-ink">添加学习内容</h1>
      <p className="mt-1 text-sm text-graphite">
        想学什么都可以——AI 会测量你的起点、制定计划并逐步教学，也可以导入书籍围绕书学。
      </p>

      <Card className="mt-5">
        <form onSubmit={submit} className="space-y-4">
          <TextField
            label="想学什么"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例如：线性代数 / 英语面试 / Python 入门 / 世界历史"
            autoFocus
          />

          <div>
            <span className="mb-1.5 block text-sm font-medium text-graphite">类型</span>
            <div className="space-y-2">
              {KIND_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setKind(opt.value)}
                  className={`block w-full rounded-xl border p-3 text-left transition-colors ${
                    kind === opt.value
                      ? "border-pine bg-pine-soft/60"
                      : "border-graphite/30 bg-surface hover:border-pine"
                  }`}
                >
                  <div className="text-sm font-medium text-ink">{opt.label}</div>
                  <div className="mt-0.5 text-xs text-graphite">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <TextField
            label="学习目标（可选）"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="例如：能用英语完成技术面试 / 会解常微分方程"
          />

          {error ? <p className="text-sm text-clay">{error}</p> : null}

          <div className="flex gap-2">
            <Button type="submit" disabled={busy || !title.trim()}>
              {busy ? "创建中…" : "创建并开始"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => navigate("/")}>
              返回
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
