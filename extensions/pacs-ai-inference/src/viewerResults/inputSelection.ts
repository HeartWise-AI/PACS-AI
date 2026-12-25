import type { ResultInputSeries } from './types';

// Which series a run really sent to its model. study-service checks the
// dispatched series against the model's input policy, sends the ones that pass
// and stores the outcome in the result, at `qc` (cardio-agent
// study-service/docs/input-qc.md). The list a run was dispatched with is not
// that: it is what the check started from.

const SCHEMA_PREFIX = 'pacs-ai-input-qc-';
const LIMIT_CHECK = 'maxSeries';
const CHECKS = [
  'modalities',
  'minFrames',
  'requiredViews',
  'minViewConfidence',
  'excludeStatuses',
] as const;

// viewUnknown: a view check failed because the view was not determined.
export type InputCheck = (typeof CHECKS)[number] | 'viewUnknown' | 'other';

interface CheckedSeries {
  // Position in the list the run was dispatched with.
  index: number;
  passed: boolean;
  seriesNumber: string | null;
  viewLabel: string | null;
}

export interface InputSelection {
  // Series the input check looked at, and the ones it sent to the model.
  evaluated: number;
  used: number;
  series: CheckedSeries[];
  // The model's limit, the series left out for it alone, and whether the
  // record says that the earliest acquired were the ones kept: series without
  // a time are put last, whenever they were acquired.
  maxSeries: number | null;
  overLimit: number;
  earliestKept: boolean;
  // Series left out by the other checks, by the first check each one failed.
  leftOut: Partial<Record<InputCheck, number>>;
}

export interface UsedSeries {
  // Null when the series cannot be told for certain.
  seriesInstanceUID: string | null;
  seriesNumber: string | null;
  description: string | null;
  acquiredAt: string | null;
  viewLabel: string | null;
}

export interface DescribedInputSelection {
  // Series the run was given.
  total: number;
  // Series of the run that did not reach the check; the record has no reason.
  beforeCheck: number;
  series: UsedSeries[];
  // Null unless the time of every series used is known.
  acquiredFrom: string | null;
  acquiredTo: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return (typeof value === 'string' && value.trim()) || null;
}

/** The input check of a stored result; null when it has none, or one that contradicts itself. */
export function parseInputSelection(result: unknown): InputSelection | null {
  const qc = isRecord(result) ? result.qc : null;
  if (
    !isRecord(qc) ||
    !text(qc.schema)?.startsWith(SCHEMA_PREFIX) ||
    !Array.isArray(qc.series) ||
    !qc.series.every(
      item => isRecord(item) && Number.isInteger(item.index) && typeof item.passed === 'boolean'
    )
  ) {
    return null;
  }

  let overLimit = 0;
  const leftOut: InputSelection['leftOut'] = {};
  const series = (qc.series as Array<Record<string, unknown>>).map(item => {
    if (!item.passed) {
      const failed = Array.isArray(item.failedChecks) ? item.failedChecks : [];
      if (failed[0] === LIMIT_CHECK) {
        overLimit += 1;
      } else {
        const known = CHECKS.find(name => name === failed[0]) ?? 'other';
        const check =
          (known === 'requiredViews' || known === 'minViewConfidence') && !text(item.viewLabel)
            ? 'viewUnknown'
            : known;
        leftOut[check] = (leftOut[check] ?? 0) + 1;
      }
    }
    return {
      index: item.index as number,
      passed: item.passed as boolean,
      seriesNumber: text(item.seriesNumber),
      viewLabel: text(item.viewLabel),
    };
  });
  const used = series.filter(item => item.passed).length;
  if (!used || used !== qc.passed) {
    return null;
  }

  const limit = isRecord(qc.policy) ? qc.policy[LIMIT_CHECK] : null;
  return {
    evaluated: series.length,
    used,
    series,
    maxSeries: typeof limit === 'number' ? limit : null,
    overLimit,
    earliestKept:
      isRecord(qc.selection) &&
      qc.selection.order === 'acquisition_time' &&
      qc.selection.withoutTime === 0,
    leftOut,
  };
}

/**
 * The series used, named. The record holds no UID: a series is the one at its
 * position in the dispatched list, unless the viewer knows that one under
 * another number; without a list it is the only `known` series of its number.
 */
export function describeInputSelection(
  selection: InputSelection,
  dispatched: string[] | null | undefined,
  known: ResultInputSeries[]
): DescribedInputSelection {
  const find = (item: CheckedSeries) => {
    const uid = dispatched?.[item.index];
    const atPosition = known.find(series => series.seriesInstanceUID === uid);
    if (
      uid &&
      (!atPosition?.seriesNumber ||
        !item.seriesNumber ||
        atPosition.seriesNumber === item.seriesNumber)
    ) {
      return { uid, series: atPosition };
    }
    const sameNumber = known.filter(
      series => !!item.seriesNumber && series.seriesNumber === item.seriesNumber
    );
    return sameNumber.length === 1
      ? { uid: sameNumber[0].seriesInstanceUID, series: sameNumber[0] }
      : { uid: null, series: undefined };
  };

  const series = selection.series
    .filter(item => item.passed)
    .map(item => {
      const match = find(item);
      return {
        seriesInstanceUID: match.uid,
        seriesNumber: item.seriesNumber ?? match.series?.seriesNumber ?? null,
        description: match.series?.description ?? null,
        acquiredAt: match.series?.acquiredAt ?? null,
        viewLabel: item.viewLabel,
      };
    })
    .sort((left, right) => Number(left.seriesNumber) - Number(right.seriesNumber) || 0);

  const times = series.map(item => item.acquiredAt).sort();
  const timed = times.every(Boolean);
  const total = Math.max(
    selection.evaluated,
    dispatched?.length ?? 0,
    ...selection.series.map(item => item.index + 1)
  );
  return {
    total,
    beforeCheck: total - selection.evaluated,
    series,
    acquiredFrom: timed ? times[0] : null,
    acquiredTo: timed ? times[times.length - 1] : null,
  };
}
