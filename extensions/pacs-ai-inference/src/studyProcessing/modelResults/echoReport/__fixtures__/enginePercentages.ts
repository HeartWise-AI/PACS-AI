// The Python engine (echo_report.py, up to thresholds 2026-11-30.1) gives the lines of graded
// findings the sum of every positive class: "Moderate or severe ..." with the mild class in it.
// The viewer gives the class the line names, for PanEcho only. This rewrites the engine's report for the findings
// listed in a test, and only there. Remove it once the engine does the same.
export interface EnginePercentage {
  concept: string;
  en: string;
  fr: string;
  engine: number;
  viewer: number;
  // The model's exact output, when it is not viewer / 100 (32-bit numbers).
  probability?: number;
}

type Item = { concept: string; probability?: number | null };

export function withNamedClassPercentages<T>(report: T, changes: readonly EnginePercentage[]): T {
  let text = JSON.stringify(report);
  for (const { en, fr, engine, viewer } of changes) {
    text = text
      .split(`${en} (AI estimate, ${engine} %)`)
      .join(`${en} (AI estimate, ${viewer} %)`)
      .split(`${fr} (estimation IA, ${engine} %)`)
      .join(`${fr} (estimation IA, ${viewer} %)`);
  }
  if (changes.length && text === JSON.stringify(report)) {
    throw new Error('the engine no longer gives these percentages');
  }
  const rewritten = JSON.parse(text);
  for (const item of rewritten.conclusion as Item[]) {
    const change = changes.find(({ concept }) => concept === item.concept);
    if (change && typeof item.probability === 'number') {
      item.probability = change.probability ?? change.viewer / 100;
    }
  }
  return rewritten;
}
