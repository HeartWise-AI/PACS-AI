/**
 * Whether a result was made on the whole exam, as api-pacs says it on every execution and
 * result (`examCoverage`). The one place where the viewer decides that a result is
 * provisional, and which numbers it may show.
 *
 * Fail closed: a result that carries the field is final only when its kind is exactly
 * "whole". A result without the field is final: it is older than the rule, or the backend
 * switch is off, and it is then shown as it always was.
 */
export interface ExamCoverage {
  // "whole", "partial", or whatever else was sent; null when no kind was.
  kind: string | null;
  // The series the run was sent, and the series the PACS announces; null when not a count.
  seriesRead: number | null;
  seriesAnnounced: number | null;
  reason: string | null;
}

// As api-pacs sends it. Every key is read as unknown: nothing is trusted to be there.
export interface ExamCoverageDTO {
  kind?: string | null;
  seriesRead?: number | null;
  seriesAnnounced?: number | null;
  reason?: string | null;
}

export const WHOLE_EXAM = 'whole';

type Covered = { examCoverage?: unknown } | null | undefined;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/**
 * The coverage of a raw api-pacs object, to spread into the mapped one: no key when the
 * backend sends none (or null), so that an object of a backend without the rule is unchanged.
 * Anything else that is sent is kept, and is not "whole" unless it says so.
 */
export function mapExamCoverage(value: unknown): { examCoverage?: ExamCoverage } {
  if (value === undefined || value === null) {
    return {};
  }
  const record = isRecord(value) ? value : {};
  return {
    examCoverage: {
      // Not trimmed, not lowercased: only the exact word makes a result final.
      kind: typeof record.kind === 'string' ? record.kind : null,
      seriesRead: count(record.seriesRead),
      seriesAnnounced: count(record.seriesAnnounced),
      reason: text(record.reason),
    },
  };
}

// The coverage study-service writes inside the result it stores, under `examCoverage`.
export const EXAM_COVERAGE_SCHEMA = 'pacs-ai-exam-coverage-v1';

function storedCoverageOf(payload: unknown): Record<string, unknown> | null {
  const stored = isRecord(payload) ? payload.examCoverage : undefined;
  return isRecord(stored) && stored.schema === EXAM_COVERAGE_SCHEMA ? stored : null;
}

/**
 * A stored result without the coverage study-service wrote in it: that is what was sent of the
 * exam, not a finding of the model, and is never listed or compared as one. A result without
 * it, or with a field of that name that is the model's own, is returned as it is.
 */
export function withoutStoredExamCoverage<T>(payload: T): T {
  if (!storedCoverageOf(payload)) {
    return payload;
  }
  const { examCoverage: _coverage, ...rest } = payload as Record<string, unknown>;
  void _coverage;
  return rest as T;
}

/**
 * The coverage of a stored result read from api-pacs: what api-pacs says beside the result,
 * and what the result itself carries. Provisional when either says so; final only when none
 * says otherwise. No key when neither says anything.
 */
export function mapStoredResultCoverage(
  beside: unknown,
  payload: unknown
): { examCoverage?: ExamCoverage } {
  const said = mapExamCoverage(beside);
  const stored = mapExamCoverage(storedCoverageOf(payload) ?? undefined);
  if (isProvisional(said)) {
    return said;
  }
  if (isProvisional(stored)) {
    return stored;
  }
  return said.examCoverage ? said : stored;
}

/** True for a result made while its exam was still arriving: never shown as a final result. */
export function isProvisional(result: Covered): boolean {
  const coverage = result?.examCoverage;
  if (coverage === undefined || coverage === null) {
    return false;
  }
  return !(isRecord(coverage) && coverage.kind === WHOLE_EXAM);
}

/**
 * The two numbers to show for a provisional result: the series it was read on, of how many.
 * Null when they are not two whole numbers that say "some, not all" (none read, no total, a
 * total that is not larger): the result is then said provisional without numbers.
 */
export function provisionalSeriesCounts(
  result: Covered
): { seriesRead: number; seriesAnnounced: number } | null {
  if (!isProvisional(result) || !isRecord(result?.examCoverage)) {
    return null;
  }
  const seriesRead = count(result.examCoverage.seriesRead);
  const seriesAnnounced = count(result.examCoverage.seriesAnnounced);
  return seriesRead !== null &&
    seriesAnnounced !== null &&
    seriesRead > 0 &&
    seriesAnnounced > seriesRead
    ? { seriesRead, seriesAnnounced }
    : null;
}

export const PROVISIONAL_NAMESPACE = 'AIModelButton';

export interface ProvisionalWording {
  key: 'ViewerProvisionalExam' | 'ViewerProvisionalExamSeries';
  options: { defaultValue: string; count?: number; total?: number };
}

/**
 * The sentence (namespace AIModelButton) said of a provisional result, with its numbers when
 * they can be shown; null for a final result.
 */
export function provisionalWording(result: Covered): ProvisionalWording | null {
  if (!isProvisional(result)) {
    return null;
  }
  const counts = provisionalSeriesCounts(result);
  return counts
    ? {
        key: 'ViewerProvisionalExamSeries',
        options: {
          count: counts.seriesRead,
          total: counts.seriesAnnounced,
          defaultValue: 'Provisional — exam still arriving ({{count}} of {{total}} series)',
        },
      }
    : {
        key: 'ViewerProvisionalExam',
        options: { defaultValue: 'Provisional — exam still arriving' },
      };
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** The same sentence, said with a `t` of the AIModelButton namespace; null for a final result. */
export function provisionalText(t: Translate, result: Covered): string | null {
  const wording = provisionalWording(result);
  return wording ? t(wording.key, wording.options) : null;
}

/** The one word of a chip or a badge ("Provisional"), with a `t` of the same namespace. */
export function provisionalWord(t: Translate): string {
  return t('ViewerProvisional', { defaultValue: 'Provisional' });
}
