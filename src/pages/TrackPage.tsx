/**
 * 学习内容页：教学 / 练习 / 资料（/ 打字背单词——英语专属）四个标签页。
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { MaterialsPanel } from "../components/MaterialsPanel";
import PracticePage from "./PracticePage";
import { Button, Card, Tag, TextField } from "../components/ui";
import {
  createSession,
  db,
  deleteSession,
  deleteTrack,
  getTrack,
  listSessions,
  updateTrack,
  type SessionSummary,
  type TrackRecord,
} from "../store/db";
import { exportTrack, importTrack } from "../store/backup";
import { useTracks } from "../track-context";

const PHASE_LABEL: Record<SessionSummary["phase"], string> = {
  measure: "测量",
  plan: "规划",
  teach: "教学",
  practice: "练习",
  done: "已完成",
};

const VALID_TABS = ["teach", "practice", "materials", "typing"] as const;
type Tab = (typeof VALID_TABS)[number];

function TeachTab({ track }: { track: TrackRecord }) {
  const navigate = useNavigate();
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameTitle, setRenameTitle] = useState("");

  const refresh = useCallback(() => {
    void listSessions(track.id!).then(setSessions);
  }, [track.id]);

  useEffect(refresh, [refresh]);

  async function newSession() {
    const id = await createSession({
      trackId: track.id!,
      title: `${track.title} · 教学`,
      goal: track.goal,
      phase: "measure",
      kind: "teach",
    });
    navigate(`/session/${id}`);
  }

  async function saveRename(e: FormEvent, id: string) {
    e.preventDefault();
    const title = renameTitle.trim();
    if (!title) return;
    await db.sessions.update(id, { title });
    setRenamingId(null);
    refresh();
  }

  function removeSession(s: SessionSummary) {
    if (!window.confirm(`删除会话「${s.title || s.goal}」？对话记录会一并删除，且无法恢复。`)) return;
    void deleteSession(s.id).then(refresh);
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-ink">教学会话</h3>
        <Button onClick={() => void newSession()}>开始新教学</Button>
      </div>
      {sessions.length === 0 ? (
        <Card className="text-center text-sm text-graphite">
          还没有教学记录。点「开始新教学」，AI 会先测量你的起点，再规划并逐步教学。
        </Card>
      ) : (
        <div className="space-y-2">
          {sessions.map((s) => {
            // 类型以 kind 字段为准（旧数据回退标题判断）
            const isPractice = s.kind ? s.kind === "practice" : s.title.includes("· 练习");
            return (
              <Card key={s.id} className="py-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    {renamingId === s.id ? (
                      <form className="flex items-center gap-2" onSubmit={(e) => void saveRename(e, s.id)}>
                        <input
                          value={renameTitle}
                          onChange={(e) => setRenameTitle(e.target.value)}
                          className="w-full min-w-0 rounded-lg border border-faint bg-surface px-3 py-1.5 text-sm text-ink"
                          autoFocus
                        />
                        <Button type="submit" className="shrink-0 px-3 py-1.5">
                          保存
                        </Button>
                        <Button type="button" variant="ghost" className="shrink-0 px-3 py-1.5" onClick={() => setRenamingId(null)}>
                          取消
                        </Button>
                      </form>
                    ) : (
                      <>
                        <Link to={`/session/${s.id}`} className="block truncate text-sm font-medium text-ink transition-colors hover:text-pine">
                          {s.title || s.goal}
                        </Link>
                        <div className="mt-1 flex items-center gap-2 text-xs text-faint">
                          <Tag tone={isPractice ? "green" : "blue"}>{isPractice ? "练习" : "教学"}</Tag>
                          <span>{PHASE_LABEL[s.phase]}</span>
                          <span>{new Date(s.updatedAt).toLocaleString("zh-CN")}</span>
                        </div>
                      </>
                    )}
                  </div>
                  {renamingId === s.id ? null : (
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        onClick={() => {
                          setRenameTitle(s.title || s.goal);
                          setRenamingId(s.id);
                        }}
                        className="rounded-md px-2 py-1 text-xs text-faint transition-colors hover:bg-paper hover:text-graphite"
                      >
                        改名
                      </button>
                      <button
                        onClick={() => removeSession(s)}
                        className="rounded-md px-2 py-1 text-xs text-faint transition-colors hover:bg-clay-soft hover:text-clay"
                      >
                        删除
                      </button>
                    </div>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

function PracticeTab({ track }: { track: TrackRecord }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  async function startAiPractice() {
    setBusy(true);
    try {
      const id = await createSession({
        trackId: track.id!,
        title: `${track.title} · 练习`,
        goal: track.goal,
        phase: "practice",
        kind: "practice",
      });
      navigate(`/session/${id}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <Card>
        <h3 className="text-sm font-medium text-ink">AI 出题练习</h3>
        <p className="mt-1 text-sm text-graphite">
          AI 针对学过的内容出题（选择/填空/解答步骤），答完给解析，巩固薄弱点。
        </p>
        <Button className="mt-3" onClick={() => void startAiPractice()} disabled={busy}>
          {busy ? "创建中…" : "开始 AI 练习"}
        </Button>
      </Card>

      {track.kind === "english" ? (
        <Card>
          <h3 className="text-sm font-medium text-ink">打字背单词</h3>
          <p className="mt-1 text-sm text-graphite">
            通过打字强制回忆，记住单词及其使用场景（释义/例句/搭配），按记忆曲线安排复习。
          </p>
          <Button variant="ghost" className="mt-3" onClick={() => navigate(`/track/${track.id}/typing`)}>
            进入打字练习
          </Button>
        </Card>
      ) : null}
    </div>
  );
}

export default function TrackPage() {
  const { id, tab } = useParams<{ id: string; tab: string }>();
  const navigate = useNavigate();
  const { refresh } = useTracks();
  const [track, setTrack] = useState<TrackRecord | null>(null);
  const packInputRef = useRef<HTMLInputElement>(null);
  const [missing, setMissing] = useState(false);

  // 学习内容编辑（头部「编辑」展开的内联表单）
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editGoal, setEditGoal] = useState("");
  const [editKind, setEditKind] = useState<TrackRecord["kind"]>("general");
  const [editError, setEditError] = useState("");

  function startEditing(t: TrackRecord) {
    setEditTitle(t.title);
    setEditGoal(t.goal);
    setEditKind(t.kind);
    setEditError("");
    setEditing(true);
  }

  async function saveTrackEdit(e: FormEvent, t: TrackRecord) {
    e.preventDefault();
    const title = editTitle.trim();
    if (title === "") {
      setEditError("名称不能为空，填写后再保存。");
      return;
    }
    // 类型影响「打字背单词」入口：切换前先确认
    if (editKind !== t.kind && !window.confirm("切换类型会影响打字背单词入口，确定？")) return;
    const patch = { title, goal: editGoal.trim(), kind: editKind };
    await updateTrack(t.id!, patch);
    setTrack({ ...t, ...patch });
    setEditing(false);
    void refresh();
  }

  const currentTab: Tab = (VALID_TABS as readonly string[]).includes(tab ?? "")
    ? (tab as Tab)
    : "teach";

  useEffect(() => {
    if (!id) return;
    let alive = true;
    void getTrack(Number(id)).then((t) => {
      if (!alive) return;
      if (t) setTrack(t);
      else setMissing(true);
    });
    return () => {
      alive = false;
    };
  }, [id]);

  if (missing) {
    return (
      <Card className="text-center">
        <p className="text-sm text-graphite">找不到这个学习内容。</p>
        <Button variant="ghost" className="mt-3" onClick={() => navigate("/")}>
          返回首页
        </Button>
      </Card>
    );
  }
  if (!track) return <div className="text-sm text-faint">加载中…</div>;

  // 英语专属 tab 不适用于通用学科
  const tabs = [
    { key: "teach" as const, label: "教学" },
    { key: "practice" as const, label: "练习" },
    { key: "materials" as const, label: "资料" },
    ...(track.kind === "english" ? [{ key: "typing" as const, label: "打字背单词" }] : []),
  ];
  const activeTab: Tab = currentTab === "typing" && track.kind !== "english" ? "teach" : currentTab;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold text-ink">{track.title}</h1>
            <Tag tone={track.kind === "english" ? "blue" : "gray"}>{track.kind === "english" ? "英语" : "通用"}</Tag>
          </div>
          {track.goal ? <p className="mt-1 text-sm text-graphite">目标：{track.goal}</p> : null}
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => startEditing(track)}
            className="rounded-md px-2 py-1 text-xs text-faint transition-colors hover:bg-paper hover:text-graphite"
          >
            编辑
          </button>
          <button
            onClick={() => {
              if (window.confirm(`删除「${track.title}」？其下所有教学记录、词汇、资料都会一并删除。`)) {
                void deleteTrack(track.id!).then(() => {
                  void refresh();
                  navigate("/");
                });
              }
            }}
            className="rounded-md px-2 py-1 text-xs text-faint transition-colors hover:bg-clay-soft hover:text-clay"
          >
            删除学习内容
          </button>
          {/* 课程包（D7）：整包分享/迁移 */}
          <button
            onClick={() => {
              void exportTrack(track.id!).then((json) => {
                const blob = new Blob([json], { type: "application/json" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = `studyup-course-${track.title.replace(/[\\/:*?"<>|]/g, "_")}.json`;
                a.click();
                URL.revokeObjectURL(url);
              });
            }}
            className="rounded-md px-2 py-1 text-xs text-graphite transition-colors hover:bg-paper"
          >
            导出课程包
          </button>
          <button
            onClick={() => packInputRef.current?.click()}
            className="rounded-md px-2 py-1 text-xs text-graphite transition-colors hover:bg-paper"
          >
            导入课程包
          </button>
          <input
            ref={packInputRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              void file.text()
                .then((text) => importTrack(text))
                .then((newId) => {
                  void refresh();
                  navigate(`/track/${newId}/teach`);
                })
                .catch((err: unknown) => window.alert(`导入失败：${(err as Error).message}`));
            }}
          />
        </div>
      </div>

      {editing ? (
        <Card>
          <form onSubmit={(e) => void saveTrackEdit(e, track)} className="space-y-3">
            <TextField label="名称" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
            <TextField label="学习目标" value={editGoal} onChange={(e) => setEditGoal(e.target.value)} />
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-graphite">类型</span>
              <select
                value={editKind}
                onChange={(e) => setEditKind(e.target.value as TrackRecord["kind"])}
                className="w-full rounded-lg border border-faint bg-surface px-3 py-2 text-sm text-ink"
              >
                <option value="general">通用</option>
                <option value="english">英语</option>
              </select>
              <span className="mt-1 block text-xs text-faint">英语类型才有「打字背单词」入口；切换类型会先提示确认。</span>
            </label>
            {editError ? <p className="text-sm text-clay">{editError}</p> : null}
            <div className="flex gap-2">
              <Button type="submit">保存</Button>
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                取消
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      <div className="flex gap-1.5 border-b border-hair">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => navigate(`/track/${track.id}/${t.key}`)}
            className={`-mb-px border-b-2 px-3.5 py-2 text-sm transition-colors ${
              activeTab === t.key
                ? "border-pine font-medium text-pine"
                : "border-transparent text-graphite hover:text-ink"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeTab === "teach" ? <TeachTab track={track} /> : null}
      {activeTab === "practice" ? <PracticeTab track={track} /> : null}
      {activeTab === "materials" ? <MaterialsPanel trackId={track.id!} /> : null}
      {activeTab === "typing" ? <PracticePage trackId={track.id!} /> : null}
    </div>
  );
}
