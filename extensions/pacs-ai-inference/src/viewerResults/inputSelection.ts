import type { ResultInputSeries } from './types';

// Which series a run really sent to its model. study-service checks the
// dispatched series against the model's input policy, sends the ones that pass
// and stores the outcome in the result, at `qc` (cardio-agent
// study-service/docs/input-qc.md). The list a run was dispatched with is not
// that: it is what the check started from.

const SCHEMA = 'pacs-ai-input-qc-v1';
const LIMIT_CHECK = 'maxSeries';
const CHECKS = [
  'modalities',
  'minFrames',
  'requiredViews',
  'minViewConfidence',
  'excludeStatuses',
] as const;
// The statuses of a run made during or after an angioplasty.
const PCI_STATUSES: unknown[] = ['PCI', 'POST_PCI'];

// viewUnknown: a view check failed because the view was not determined.
export type InputCheck = (typeof CHECKS)[number] | 'viewUnknown' | 'other';

interface CheckedSeries {
  // Position in the list the run was dispatched with, when no series of it was dropped before.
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
  // The limit is a number of series of each artery (viewsSent), and both were
  // sent: the earliest of each, not of all.
  keptPerArtery: boolean;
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

function seriesNumberOf(value: unknown): string | null {
  return typeof value === 'number' && Number.isInteger(value) ? String(value) : text(value);
}

/**
 * The input check of a stored result; null when it has none, or one that is malformed or
 * contradicts itself or the list the run was dispatched with: the series used are then not known.
 */
export function parseInputSelection(
  result: unknown,
  dispatched?: string[] | null
): InputSelection | null {
  const qc = isRecord(result) ? result.qc : null;
  if (!isRecord(qc) || qc.schema !== SCHEMA || !Array.isArray(qc.series) || !qc.series.length) {
    return null;
  }
  const items: unknown[] = qc.series;
  const failedChecks = (item: Record<string, unknown>): unknown[] =>
    Array.isArray(item.failedChecks) ? item.failedChecks : [];
  if (
    !items.every(
      (item): item is Record<string, unknown> =>
        isRecord(item) &&
        Number.isInteger(item.index) &&
        (item.index as number) >= 0 &&
        typeof item.passed === 'boolean' &&
        !(item.passed && failedChecks(item).length)
    ) ||
    new Set(items.map(item => item.index)).size !== items.length
  ) {
    return null;
  }

  const policy = isRecord(qc.policy) ? qc.policy : {};
  const statuses = policy.excludeStatuses;
  const onlyPci =
    Array.isArray(statuses) &&
    statuses.length > 0 &&
    statuses.every(status => PCI_STATUSES.includes(status));
  let overLimit = 0;
  const leftOut: InputSelection['leftOut'] = {};
  const series = items.map(item => {
    if (!item.passed) {
      const [failed] = failedChecks(item);
      if (failed === LIMIT_CHECK) {
        overLimit += 1;
      } else {
        const known = CHECKS.find(name => name === failed) ?? 'other';
        const check =
          (known === 'requiredViews' || known === 'minViewConfidence') && !text(item.viewLabel)
            ? 'viewUnknown'
            : known === 'excludeStatuses' && !onlyPci
              ? 'other'
              : known;
        leftOut[check] = (leftOut[check] ?? 0) + 1;
      }
    }
    return {
      index: item.index as number,
      passed: item.passed as boolean,
      seriesNumber: seriesNumberOf(item.seriesNumber),
      viewLabel: text(item.viewLabel),
    };
  });

  const used = series.filter(item => item.passed).length;
  const limit = policy[LIMIT_CHECK] ?? null;
  const maxSeries = Number.isInteger(limit) && (limit as number) > 0 ? (limit as number) : null;
  if (
    qc.evaluated !== series.length ||
    qc.passed !== used ||
    qc.excluded !== series.length - used ||
    (limit !== null && maxSeries === null) ||
    (maxSeries !== null && used > maxSeries) ||
    // Series are left out for the limit only once it is reached.
    (overLimit > 0 && used !== maxSeries) ||
    (dispatched?.length && Math.max(...series.map(item => item.index)) >= dispatched.length)
  ) {
    return null;
  }

  return {
    evaluated: series.length,
    used,
    series,
    maxSeries,
    overLimit,
    earliestKept:
      isRecord(qc.selection) &&
      qc.selection.order === 'acquisition_time' &&
      qc.selection.withoutTime === 0,
    keptPerArtery:
      isRecord(policy.viewsSent) &&
      new Set(series.filter(item => item.passed).map(item => item.viewLabel)).size > 1,
    leftOut,
  };
}

// Series without a number, or with one that is not a number, come last.
function listPosition(seriesNumber: string | null): number {
  const value = seriesNumber === null ? NaN : Number(seriesNumber);
  return Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
}

/**
 * The series used, named. The record holds no UID, so a series is linked only when it is certain:
 * - every series of the run reached the check: the one at its position, known under its number;
 * - some did not, so positions may have moved: the only one of its number, when every series of
 *   the run is known with a number;
 * - the run reports no list: the only `known` series of its number.
 * Any other series keeps what the record says of it, without a link.
 */
export function describeInputSelection(
  selection: InputSelection,
  dispatched: string[] | null | undefined,
  known: ResultInputSeries[]
): DescribedInputSelection {
  const total = Math.max(
    selection.evaluated,
    dispatched?.length ?? 0,
    ...selection.series.map(item => item.index + 1)
  );
  const beforeCheck = total - selection.evaluated;
  const byUID = (uid: string) => known.find(series => series.seriesInstanceUID === uid);
  const candidates = dispatched?.length ? dispatched.map(byUID) : known;
  const allNumbered = candidates.every(series => series?.seriesNumber);

  const find = (item: CheckedSeries): ResultInputSeries | undefined => {
    if (dispatched?.length && !beforeCheck) {
      const atPosition = candidates[item.index];
      return atPosition && (atPosition.seriesNumber ?? null) === item.seriesNumber
        ? atPosition
        : undefined;
    }
    if (!item.seriesNumber || (dispatched?.length && !allNumbered)) {
      return undefined;
    }
    const sameNumber = (series: { seriesNumber: string | null } | undefined) =>
      series?.seriesNumber === item.seriesNumber;
    const found = candidates.filter(sameNumber);
    return found.length === 1 && selection.series.filter(sameNumber).length === 1
      ? found[0]
      : undefined;
  };

  const series = selection.series
    .filter(item => item.passed)
    .map(item => {
      const match = find(item);
      return {
        seriesInstanceUID: match?.seriesInstanceUID ?? null,
        seriesNumber: item.seriesNumber,
        description: match?.description ?? null,
        acquiredAt: match?.acquiredAt ?? null,
        viewLabel: item.viewLabel,
      };
    })
    .sort((left, right) => listPosition(left.seriesNumber) - listPosition(right.seriesNumber));

  const times = series.map(item => item.acquiredAt).sort();
  const timed = times.length > 0 && times.every(Boolean);
  return {
    total,
    beforeCheck,
    series,
    acquiredFrom: timed ? times[0] : null,
    acquiredTo: timed ? times[times.length - 1] : null,
  };
}
