/**
 * 单词表单：手动新增 / 编辑一个单词（含使用场景），写入数据层。
 * 校验：word、meaning 必填，至少一条英文例句。
 * 视觉（「学习手帐」）：编辑区用 .margin-note 页边批注样式，颜色全走 @theme 令牌。
 */
import { useState, type ChangeEvent, type FormEvent } from "react";
import { Button, TextField } from "./ui";
import { addWord, updateWord, type UsageExample, type WordRecord } from "../store/db";

interface UsageRow {
  en: string;
  zh: string;
  note: string;
}

const EMPTY_ROW: UsageRow = { en: "", zh: "", note: "" };

function toRows(usage: UsageExample[]): UsageRow[] {
  if (usage.length === 0) return [{ ...EMPTY_ROW }];
  return usage.map((u) => ({ en: u.en, zh: u.zh ?? "", note: u.note ?? "" }));
}

export function WordForm({
  trackId,
  initial,
  onSaved,
  onCancel,
}: {
  trackId?: number;
  /** 传了即编辑模式 */
  initial?: WordRecord;
  onSaved: () => void;
  onCancel: () => void;
}): JSX.Element {
  const [word, setWord] = useState(initial?.word ?? "");
  const [phonetic, setPhonetic] = useState(initial?.phonetic ?? "");
  const [meaning, setMeaning] = useState(initial?.meaning ?? "");
  const [rows, setRows] = useState<UsageRow[]>(() => toRows(initial?.usage ?? []));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const editing = initial?.id !== undefined;

  const patchRow = (index: number, patch: Partial<UsageRow>) => {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const onRowChange = (index: number, field: keyof UsageRow) => (e: ChangeEvent<HTMLInputElement>) => {
    patchRow(index, { [field]: e.target.value });
  };

  const addRow = () => setRows((prev) => [...prev, { ...EMPTY_ROW }]);

  const removeRow = (index: number) =>
    setRows((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== index) : prev));

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const w = word.trim();
    const m = meaning.trim();
    const usage: UsageExample[] = [];
    for (const r of rows) {
      const en = r.en.trim();
      if (en === "") continue;
      const item: UsageExample = { en };
      const zh = r.zh.trim();
      const note = r.note.trim();
      if (zh !== "") item.zh = zh;
      if (note !== "") item.note = note;
      usage.push(item);
    }
    if (w === "") {
      setError("请填写单词");
      return;
    }
    if (m === "") {
      setError("请填写释义");
      return;
    }
    if (usage.length === 0) {
      setError("至少填写一条英文例句");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const p = phonetic.trim();
      if (editing) {
        await updateWord(initial.id!, {
          word: w,
          phonetic: p === "" ? undefined : p,
          meaning: m,
          usage,
        });
      } else {
        await addWord({
          word: w,
          phonetic: p === "" ? undefined : p,
          meaning: m,
          usage,
          trackId,
        });
      }
      onSaved();
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="margin-note fade-in">
      <h2 className="font-serif text-lg font-semibold text-ink">{editing ? "编辑单词" : "添加单词"}</h2>
      <form onSubmit={(e) => void submit(e)} className="mt-3 space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField
            label="单词"
            value={word}
            onChange={(e) => setWord(e.target.value)}
            placeholder="如 apply"
            autoComplete="off"
          />
          <TextField
            label="音标"
            value={phonetic}
            onChange={(e) => setPhonetic(e.target.value)}
            placeholder="如 /əˈplaɪ/（可不填）"
            autoComplete="off"
          />
        </div>
        <TextField
          label="释义"
          value={meaning}
          onChange={(e) => setMeaning(e.target.value)}
          placeholder="中文释义"
          autoComplete="off"
        />

        <div>
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-graphite">使用场景</span>
            <button
              type="button"
              onClick={addRow}
              className="rounded-md px-2 py-1 text-xs text-pine hover:bg-pine-soft"
            >
              ＋ 添加例句
            </button>
          </div>
          <div className="mt-2 space-y-2">
            {rows.map((r, i) => (
              <div key={i} className="rounded-lg border border-hair/70 bg-paper/60 p-2.5">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1 space-y-2">
                    <TextField
                      label="例句（英文）"
                      value={r.en}
                      onChange={onRowChange(i, "en")}
                      placeholder="英文例句或搭配，必填"
                      autoComplete="off"
                    />
                    <div className="grid gap-2 sm:grid-cols-2">
                      <TextField
                        label="例句（中文）"
                        value={r.zh}
                        onChange={onRowChange(i, "zh")}
                        placeholder="中文翻译（可不填）"
                        autoComplete="off"
                      />
                      <TextField
                        label="备注"
                        value={r.note}
                        onChange={onRowChange(i, "note")}
                        placeholder="语境说明（可不填）"
                        autoComplete="off"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeRow(i)}
                    disabled={rows.length === 1}
                    className="mt-6 shrink-0 rounded-md px-2 py-1 text-xs text-clay transition-colors hover:bg-clay-soft disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    删除此条
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {error ? <p className="text-xs text-clay">{error}</p> : null}

        <div className="flex items-center gap-2 pt-1">
          <Button type="submit" disabled={saving}>
            {saving ? "保存中…" : "保存"}
          </Button>
          <Button type="button" variant="ghost" onClick={onCancel}>
            取消
          </Button>
        </div>
      </form>
    </section>
  );
}
