import type { InferenceStudySummary } from '../buildInferenceStudyModalities';

/**
 * One block of the AI Models menu: an open exam and the models that accept
 * its modality. With several exams open (e.g. a TTE and an angiogram), each
 * exam gets its own block, so an echo model is never offered on the
 * angiogram and each block shows that exam's results.
 */
export interface AIModelMenuSection<Model> {
  // null when the exam is not known yet (no study list entry, no images).
  studyInstanceUID: string | null;
  // The study-list modality key, e.g. "US" or "XA\\SR".
  modality: string;
  date?: string;
  description?: string;
  // Display sets (series) the viewer has loaded for this exam, when known.
  seriesCount?: number;
  // Only on the PACS: retrieved on demand before a model can run on it.
  onPacs?: boolean;
  models: Model[];
}

interface ModalityGroup {
  studies?: InferenceStudySummary[];
  displaySets?: Array<{ StudyInstanceUID?: string; studyDate?: string; studyDescription?: string }>;
}

interface MenuModel {
  supportedDicomModalities?: string[];
}

function groupStudies(group: ModalityGroup): InferenceStudySummary[] {
  if (group.studies?.length) {
    return group.studies;
  }
  const studies: InferenceStudySummary[] = [];
  for (const displaySet of group.displaySets || []) {
    const uid = displaySet?.StudyInstanceUID;
    if (uid && !studies.some(study => study.studyInstanceUID === uid)) {
      studies.push({
        studyInstanceUID: uid,
        date: displaySet.studyDate,
        description: displaySet.studyDescription,
      });
    }
  }
  return studies;
}

/**
 * Whether a model applies to an exam. An imaging exam ("US\\DOC\\SR") is matched
 * on its imaging modality only: its report (DOC) or SR series must not offer
 * a model of PDF ECGs (DOC) on an echo, which study-service then rejects.
 * An exam without an imaging modality (an ECG stored as DOC) is matched on any
 * of its modalities, as before.
 */
export function modelFitsExam(model: MenuModel, modality: string): boolean {
  const supported = model.supportedDicomModalities || [];
  const main = mainModality(modality);
  if (MAIN_MODALITIES.includes(main)) {
    return supported.some(item => item.trim().toUpperCase() === main);
  }
  return supported.some(item => modality.includes(item));
}

export function buildAIModelMenuSections<Model extends MenuModel>(
  groups: Record<string, ModalityGroup> | null | undefined,
  models: Model[],
  uploads?: ReadonlySet<string>,
  // Whether an exam has a stored result of a model that the site retired: it stays in the menu.
  hasRetiredResult?: (studyInstanceUID: string) => boolean
): AIModelMenuSection<Model>[] {
  const sections: AIModelMenuSection<Model>[] = [];
  for (const [modality, group] of Object.entries(groups || {})) {
    const sectionModels = models.filter(model => modelFitsExam(model, modality));
    if (!sectionModels.length && !uploads?.size && !hasRetiredResult) {
      continue;
    }
    const studies = groupStudies(group || {});
    if (!studies.length && sectionModels.length) {
      sections.push({ studyInstanceUID: null, modality, models: sectionModels });
      continue;
    }
    for (const study of studies) {
      if (
        !sectionModels.length &&
        !uploads?.has(study.studyInstanceUID) &&
        !hasRetiredResult?.(study.studyInstanceUID)
      ) {
        continue;
      }
      const seriesCount = (group?.displaySets || []).filter(
        displaySet => displaySet?.StudyInstanceUID === study.studyInstanceUID
      ).length;
      sections.push({
        studyInstanceUID: study.studyInstanceUID,
        modality,
        date: study.date,
        description: study.description,
        ...(seriesCount ? { seriesCount } : {}),
        ...(study.onPacs && !seriesCount ? { onPacs: true } : {}),
        models: sectionModels,
      });
    }
  }
  return sections;
}

/** "XA · 2026-11-17 · CORONAROGRAPHIE" */
export function aiModelMenuSectionTitle(section: AIModelMenuSection<unknown>): string {
  return [section.modality.replace(/\\/g, '/'), section.date, section.description]
    .map(part => (part || '').trim())
    .filter(Boolean)
    .join(' · ');
}

/** Stable key of a section (one open exam). */
export function aiModelMenuSectionKey(section: AIModelMenuSection<unknown>): string {
  return `${section.studyInstanceUID ?? ''}|${section.modality}`;
}

const MAIN_MODALITIES = ['US', 'XA', 'ECG', 'CT', 'MR', 'NM', 'PT', 'CR', 'DX', 'MG', 'RF'];

/** The imaging modality that names the exam: "XA\\DOC\\SR" → "XA". */
export function mainModality(modality: string): string {
  const parts = (modality || '')
    .split(/[\\/,]+/)
    .map(part => part.trim().toUpperCase())
    .filter(Boolean);
  return MAIN_MODALITIES.find(known => parts.includes(known)) ?? parts[0] ?? '';
}

function parseExamDate(value: string): Date | null {
  const text = value.trim();
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  const match = compact || iso;
  if (match) {
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return Number.isNaN(date.getTime()) ? null : date;
  }
  // The study list's own format: "26 Nov 2026" (English month abbreviation).
  const named = /^(\d{1,2})[\s-]+([A-Za-z]{3})[A-Za-z]*\.?[\s-]+(\d{4})$/.exec(text);
  if (named) {
    const month = MONTHS.indexOf(named[2].toLowerCase());
    if (month >= 0) {
      return new Date(Number(named[3]), month, Number(named[1]));
    }
  }
  return null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Sort key of an exam date (ms), 0 when unknown. */
export function examDateValue(value: string | undefined): number {
  const date = value ? parseExamDate(value) : null;
  return date ? date.getTime() : 0;
}

/** "26 nov." (short) or "26 nov. 2026" (with year); the raw text when not a date. */
export function formatExamDate(
  value: string | undefined,
  language: string,
  withYear: boolean
): string {
  if (!value) {
    return '';
  }
  const date = parseExamDate(value);
  if (!date) {
    return value.trim();
  }
  try {
    return date.toLocaleDateString(language || 'fr', {
      day: 'numeric',
      month: 'short',
      ...(withYear ? { year: 'numeric' } : {}),
    });
  } catch {
    return value.trim();
  }
}
