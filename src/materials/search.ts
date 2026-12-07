/**
 * 资料检索：在导入的书籍/讲义切块里按关键词找相关段落。
 * 轻量做法（词频 + 多词命中加权），不引依赖；够教学引用即可。
 */
import type { MaterialRecord } from "../store/db";

export interface MaterialHit {
  /** 《书名》（格式，位置） */
  source: string;
  text: string;
}

/** 检索资料切块：返回最相关的若干段（含出处），无命中返回空数组 */
export function searchMaterials(
  materials: MaterialRecord[],
  query: string,
  limit = 3,
): MaterialHit[] {
  const terms = query
    .toLowerCase()
    .split(/[\s,，。；;、/|]+/)
    .filter((t) => t.length > 0);
  if (terms.length === 0) return [];

  const hits: { score: number; hit: MaterialHit }[] = [];
  for (const m of materials) {
    m.chunks.forEach((chunk, idx) => {
      const text = chunk.text;
      const lower = text.toLowerCase();
      let score = 0;
      for (const t of terms) {
        let from = 0;
        for (;;) {
          const at = lower.indexOf(t, from);
          if (at === -1) break;
          score += 1;
          from = at + t.length;
        }
      }
      // 多个不同词都命中 → 显著加权（更可能是主题段落）
      const distinct = terms.filter((t) => lower.includes(t)).length;
      if (distinct > 1) score += distinct * 3;
      if (score <= 0) return;

      const where = chunk.page != null ? `第 ${chunk.page} 页附近` : `第 ${idx + 1} 段`;
      hits.push({
        score,
        hit: {
          source: `《${m.title}》（${m.format.toUpperCase()}，${where}）`,
          text: text.slice(0, 800),
        },
      });
    });
  }

  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit).map((h) => h.hit);
}

/** 把检索结果格式化给模型看 */
export function formatMaterialHits(hits: MaterialHit[]): string {
  if (hits.length === 0) return "资料里没有找到与该关键词相关的段落。";
  return hits.map((h, i) => `${i + 1}. ${h.source}\n${h.text}`).join("\n\n");
}
