// MedGemma 1.5 (pacs-ai-backend model-examples/med_gemma_1.5): a generative description of a
// chest radiograph. The result is { diagnosis: text, predictions: {}, modelRecommendations: {en, fr} }.
export const MED_GEMMA_MODEL_NAME = 'MedGemma_1.5';

export interface MedGemmaFinding {
  label: string | null;
  text: string;
}

export interface MedGemmaResultPayload {
  intro: string[];
  findings: MedGemmaFinding[];
  note: string | null;
}

const BOLD = /\*\*([^*]+)\*\*/g;
const strip = (value: string) => value.replace(BOLD, '$1').replace(/\s+/g, ' ').trim();

/** Splits the model's markdown-like text into intro lines, bullet findings and its closing note. */
export function parseMedGemmaText(text: string): MedGemmaResultPayload {
  const intro: string[] = [];
  const findings: MedGemmaFinding[] = [];
  let note: string | null = null;
  for (const raw of text.split(/\n+/)) {
    const line = raw.trim();
    if (!line) {
      continue;
    }
    const bullet = line.match(/^[*\-•]\s+(.*)$/);
    if (bullet) {
      const labelled = bullet[1].match(/^\*\*([^*]+?):?\*\*:?\s*(.*)$/);
      findings.push(
        labelled
          ? { label: labelled[1].replace(/:$/, '').trim(), text: strip(labelled[2]) }
          : { label: null, text: strip(bullet[1]) }
      );
      continue;
    }
    const noteMatch = line.match(/^\*\*(Important )?Note:?\*\*:?\s*(.*)$/i);
    if (noteMatch) {
      note = strip(noteMatch[2]);
      continue;
    }
    if (findings.length && !note) {
      // Text after the findings that is not a note: keep it with the last finding.
      findings[findings.length - 1].text += ` ${strip(line)}`;
      continue;
    }
    intro.push(strip(line));
  }
  return { intro, findings, note };
}

export function parseMedGemmaResultPayload(value: unknown): MedGemmaResultPayload | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const record = value as Record<string, unknown>;
  const recommendations = record.modelRecommendations as Record<string, unknown> | undefined;
  const text =
    (typeof record.diagnosis === 'string' && record.diagnosis) ||
    (typeof recommendations?.en === 'string' && recommendations.en) ||
    '';
  if (!text.trim()) {
    return null;
  }
  const parsed = parseMedGemmaText(text);
  return parsed.findings.length || parsed.intro.length ? parsed : null;
}
