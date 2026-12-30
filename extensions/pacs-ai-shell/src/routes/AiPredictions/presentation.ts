import { knownErrorKey, skipReasonKey } from '@pacs-ai/extension-core/src/utils/runEndReason';
import { formatViewerDate } from '@pacs-ai/extension-core/src/utils/viewerDate';
import {
  type ExamCoverage,
  isProvisional,
  provisionalText,
  provisionalWord,
} from '@pacs-ai/extension-core/src/examCoverage/examCoverage';
import type { Translate } from './keyResults';
import type {
  PredictionCounts,
  PredictionExam,
  PredictionExecution,
  PredictionLauncher,
  PredictionModel,
  PredictionState,
} from './types';

const SHORT_LABELS: Record<string, string> = {
  deepcorojepa: 'JEPA',
  deepcorosyntax: 'SYNTAX',
  deepcorocto: 'CTO',
  deepcoromace: 'MACE',
  cathefclip: 'CathEF',
  deeprvclip: 'DeepRV',
  panecho: 'PanEcho',
  echoprime: 'EchoPrime',
};

/** Short chip label of a model: JEPA, SYNTAX, CathEF... */
export function shortModelLabel(modelName: string): string {
  const known = SHORT_LABELS[modelName.toLowerCase().replace(/[^a-z0-9]/g, '')];
  if (known) {
    return known;
  }
  const stripped = modelName.replace(/^DeepCORO[-_ ]?/i, '').replace(/[-_ ]?CLIP$/i, '');
  return stripped || modelName;
}

// Dark theme chip colours from the approved mock-up; every pair is above
// 4.5:1 and the state is always written out, never conveyed by colour alone.
export const STATE_CLASSES: Record<PredictionState, string> = {
  completed: 'bg-[#1F3A26] text-[#9BE7AE]',
  running: 'bg-[#1D3340] text-[#9AD3F0]',
  waiting: 'bg-[#2C2F3E] text-[#C3C9F2]',
  queued: 'bg-[#2C2F3E] text-[#C3C9F2]',
  failed: 'bg-[#40231C] text-[#FFB199]',
  skipped: 'bg-[#3A3320] text-[#F3C988]',
  cancelled: 'bg-[#2E2E2E] text-[#D2D2D2]',
  // Grey: these models will not run.
  stalled: 'bg-[#34362F] text-[#D6DAD2]',
  expired: 'bg-[#2A2A2A] text-[#BDBDBD]',
};

// A provisional result is never the green of a completed one.
export const PROVISIONAL_CLASS = 'bg-[#3A3320] text-[#F3C988]';

/**
 * True for an execution whose result was made while its exam was still arriving. Only an
 * execution that has a result (completed) can be provisional.
 */
export function isProvisionalExecution(
  execution: Pick<PredictionExecution, 'state' | 'examCoverage'>
): boolean {
  return execution.state === 'completed' && isProvisional(execution);
}

/**
 * The execution as it is shown: provisional when the list says so, or when its stored result,
 * once read, says so. The list may be older than the result, or say nothing.
 */
export function withStoredCoverage<T extends Pick<PredictionExecution, 'state' | 'examCoverage'>>(
  execution: T,
  stored: ExamCoverage | null | undefined
): T {
  return stored && !isProvisionalExecution(execution) && isProvisional({ examCoverage: stored })
    ? { ...execution, examCoverage: stored }
    : execution;
}

/** The key result of a provisional execution says so first; any other is unchanged. */
export function withProvisionalMark(
  execution: Pick<PredictionExecution, 'state' | 'examCoverage'>,
  text: string | null,
  tProvisional: Translate
): string | null {
  if (!isProvisionalExecution(execution)) {
    return text;
  }
  const mark = provisionalText(tProvisional, execution) as string;
  return text ? `${mark} · ${text}` : mark;
}

/** States of a model that may still produce a result. */
export const IN_PROGRESS_STATES: readonly PredictionState[] = ['waiting', 'queued', 'running'];

/**
 * Whether the exam has a model that may still produce a result. Stalled
 * models never ran and will not start by themselves, so an exam whose only
 * unfinished models are stalled is not in progress.
 */
export function examInProgress(exam: PredictionExam): boolean {
  return exam.active && exam.models.some(model => IN_PROGRESS_STATES.includes(model.state));
}

// How long after a provisional result the page keeps looking for the one of the whole exam.
// A bound on the page's own polling, not the wait of any model: that one comes from the
// model's facts, on the server, and the page never reads it.
export const PROVISIONAL_REFRESH_MS = 30 * 60_000;

/**
 * Whether the page keeps reading the exam again: a model may still produce a result, or a
 * result shown is provisional and the one of the whole exam is to come.
 */
export function examAwaitsResults(exam: PredictionExam, now: number = Date.now()): boolean {
  return (
    examInProgress(exam) ||
    exam.models.some(model => {
      if (!isProvisionalExecution(model)) {
        return false;
      }
      // An exam that never completes is not read again for ever.
      const completedAt = model.completedAt ? Date.parse(model.completedAt) : NaN;
      return Number.isNaN(completedAt) || now - completedAt < PROVISIONAL_REFRESH_MS;
    })
  );
}

export function stateLabel(state: PredictionState, t: Translate): string {
  switch (state) {
    case 'completed':
      return t('Completed');
    case 'running':
      return t('Running');
    case 'waiting':
      return t('Waiting');
    case 'queued':
      return t('Queued');
    case 'failed':
      return t('Failed');
    case 'skipped':
      return t('Skipped');
    case 'cancelled':
      return t('Cancelled');
    case 'stalled':
      return t('Never ran');
    case 'expired':
      return t('Expired');
  }
}

export function formatElapsed(startedAt: string | null, now: number): string | null {
  const started = startedAt ? Date.parse(startedAt) : NaN;
  if (!Number.isFinite(started) || now < started) {
    return null;
  }
  const seconds = Math.floor((now - started) / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

export interface ModelChip {
  key: string;
  state: PredictionState;
  text: string;
  label: string;
  // The result is provisional: shown as such, never as completed.
  provisional?: boolean;
}

/** One chip per model, or a single "N of N ✓" chip when every model completed. */
export function examChips(
  exam: PredictionExam,
  now: number,
  t: Translate,
  // A `t` of the AIModelButton namespace, for the word of a provisional result.
  tProvisional: Translate = (key, options) => String(options?.defaultValue ?? key)
): ModelChip[] {
  const { models } = exam;
  // A provisional result never counts among "N of N" completed.
  if (
    models.length > 1 &&
    models.every(model => model.state === 'completed' && !isProvisionalExecution(model))
  ) {
    return [
      {
        key: 'all-completed',
        state: 'completed',
        text: t('{{completed}} of {{total}} ✓', { completed: models.length, total: models.length }),
        label: t('All {{total}} models completed', { total: models.length }),
      },
    ];
  }
  return models.map(model => {
    const short = shortModelLabel(model.modelName);
    if (isProvisionalExecution(model)) {
      const word = provisionalWord(tProvisional);
      return {
        key: model.executionId,
        state: model.state,
        text: `${short} ${word.toLocaleLowerCase()}`,
        label: t('{{model}} state {{state}}', { model: model.modelName, state: word }),
        provisional: true,
      };
    }
    let suffix: string;
    switch (model.state) {
      case 'completed':
        suffix = '✓';
        break;
      case 'running': {
        const elapsed = formatElapsed(model.startedAt, now);
        suffix = elapsed ? t('running {{elapsed}}', { elapsed }) : t('running');
        break;
      }
      case 'waiting':
        suffix = t('waiting');
        break;
      case 'queued':
        suffix = t('queued');
        break;
      case 'failed':
        suffix = t('failed');
        break;
      case 'skipped':
        suffix = t('skipped');
        break;
      case 'stalled':
        suffix = t('never ran');
        break;
      case 'expired':
        suffix = t('expired');
        break;
      default:
        suffix = t('cancelled');
    }
    return {
      key: model.executionId,
      state: model.state,
      text: `${short} ${suffix}`,
      label: t('{{model}} state {{state}}', {
        model: model.modelName,
        state: model.state === 'stalled' ? t('did not run') : stateLabel(model.state, t),
      }),
    };
  });
}

/** "4 completed · 1 waiting · 1 failed" (queued models count as waiting). */
export function countsLine(
  counts: PredictionCounts,
  t: Translate,
  // How many of the completed models have a provisional result, and the word for them.
  provisional: { count: number; word: string } = { count: 0, word: '' }
): string {
  const parts: string[] = [];
  const push = (value: number, key: string) => {
    if (value > 0) {
      parts.push(t(key, { count: value }));
    }
  };
  push(Math.max(counts.completed - provisional.count, 0), '{{count}} completed');
  if (provisional.count > 0) {
    parts.push(`${provisional.word} (${provisional.count})`);
  }
  push(counts.running, '{{count}} running');
  push(counts.waiting + counts.queued, '{{count}} waiting');
  push(counts.failed, '{{count}} failed');
  push(counts.skipped, '{{count}} skipped');
  push(counts.cancelled, '{{count}} cancelled');
  push(counts.stalled ?? 0, '{{count}} never ran');
  push(counts.expired ?? 0, '{{count}} expired');
  return parts.join(' · ');
}

export function launcherName(
  launcher: Pick<PredictionLauncher, 'kind' | 'name' | 'you'>,
  t: Translate
): string {
  if (launcher.kind === 'automatic') {
    return t('Automatic');
  }
  if (launcher.you) {
    return t('You');
  }
  return launcher.name ?? t('Another user');
}

export function executionLauncherName(execution: PredictionExecution, t: Translate): string {
  if (!execution.requestedByUserId) {
    return t('Automatic');
  }
  if (execution.requestedByYou) {
    return t('You');
  }
  return execution.requestedByName ?? t('Another user');
}

export function triggerOrigin(trigger: string, t: Translate): string | null {
  switch (trigger) {
    case 'VIEWER_REQUEST':
      return t('from the viewer');
    case 'MANUAL_REPROCESS':
      return t('from the work list');
    case 'LEGACY_IMPORT':
      return t('imported');
    default:
      return null;
  }
}

export interface LaunchedBySummary {
  primary: string;
  detail: string | null;
}

/** "Automatic" + "+ Dr X (1 rerun)", or "Dr X" + "from the viewer". */
export function launchedBySummary(
  launchers: PredictionLauncher[],
  t: Translate
): LaunchedBySummary {
  if (!launchers.length) {
    return { primary: '—', detail: null };
  }
  const [first, ...others] = launchers;
  const primary = launcherName(first, t);
  if (!others.length) {
    return {
      primary,
      detail: first.kind === 'automatic' ? t('on arrival') : triggerOrigin(first.trigger, t),
    };
  }
  const reruns = others.reduce((total, launcher) => total + launcher.runs, 0);
  const people = [...new Set(others.map(launcher => launcherName(launcher, t)))];
  const who = people.length === 1 ? people[0] : t('{{count}} others', { count: people.length });
  return {
    primary,
    detail:
      reruns === 1
        ? t('+ {{who}} (1 rerun)', { who })
        : t('+ {{who}} ({{count}} reruns)', { who, count: reruns }),
  };
}

export function failureReason(execution: PredictionExecution, t: Translate): string | null {
  const parts: string[] = [];
  if (execution.skipReason) {
    const label = skipReasonLabel(execution.skipReason.code, t, execution.modelName);
    if (label) {
      parts.push(label);
    }
  }
  const error = knownErrorKey(execution.errorMessage);
  if (error && execution.state !== 'completed') {
    parts.push(t(error));
  }
  return parts.length ? parts.join(' — ') : null;
}

/** Null for a code this page does not know. */
export function skipReasonLabel(
  code: string,
  t: Translate,
  modelName?: string | null
): string | null {
  const key = skipReasonKey(code, modelName);
  return key && t(key);
}

/** What the key result column says when a run has no result. */
export function noResultText(execution: PredictionExecution, t: Translate): string {
  switch (execution.state) {
    case 'waiting':
      return t('Exam still receiving images');
    case 'queued':
      return t('Queued');
    case 'running':
      return t('Running…');
    case 'cancelled':
      return t('No result. Cancelled');
    case 'stalled':
      return t('No result. It never ran');
    default: {
      const reason = failureReason(execution, t);
      if (execution.state === 'failed') {
        return reason ? t('The run failed. {{reason}}', { reason }) : t('The run failed.');
      }
      return reason ? t('No result. {{reason}}', { reason }) : t('No result.');
    }
  }
}

export function canRunAgain(model: PredictionModel): boolean {
  return model.state === 'failed' || model.state === 'skipped' || model.state === 'cancelled';
}

export function formatDateTime(value: string): { time: string; date: string } {
  return {
    time: formatViewerDate(value, { hour: '2-digit', minute: '2-digit' }) || '—',
    date: formatViewerDate(value, {}),
  };
}

/** DICOM person names use ^ between components. */
export function readablePersonName(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const readable = value
    .split('^')
    .map(part => part.trim())
    .filter(Boolean)
    .join(' ');
  return readable || null;
}
