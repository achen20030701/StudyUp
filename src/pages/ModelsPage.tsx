/**
 * 思维模型：复述改对后收藏的图（vibe-learning 融合）。
 */
import { useCallback, useEffect, useState } from "react";
import { DiagramView } from "../components/DiagramView";
import { Card } from "../components/ui";
import { deleteModel, listModels, type ModelRecord } from "../store/db";

export default function ModelsPage() {
  const [models, setModels] = useState<ModelRecord[]>([]);

  const refresh = useCallback(() => {
    void listModels().then(setModels);
  }, []);

  useEffect(refresh, [refresh]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-ink">思维模型</h1>
        <p className="mt-1.5 text-sm text-graphite">
          复述改对后收藏的图。多看几眼，模型就是你的了。
        </p>
      </div>

      {models.length === 0 ? (
        <Card className="text-sm text-graphite">
          还没有收藏。在教学里点图上的「复述」讲一遍自己的理解，AI 改对后把图收进来。
        </Card>
      ) : (
        <div className="space-y-4">
          {models.map((m) => (
            <Card key={m.id} className="py-3.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-sm font-medium text-ink">{m.title}</h2>
                  {m.alt ? <p className="mt-0.5 text-xs text-faint">{m.alt}</p> : null}
                </div>
                <button
                  onClick={() => {
                    if (window.confirm(`删除「${m.title}」？`)) void deleteModel(m.id!).then(refresh);
                  }}
                  className="shrink-0 rounded-md px-2 py-1 text-xs text-faint transition-colors hover:bg-clay-soft hover:text-clay"
                >
                  删除
                </button>
              </div>
              <div className="mt-2">
                <DiagramView diagram={{ kind: "draw", title: m.title, alt: m.alt, svg: m.svg }} />
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
