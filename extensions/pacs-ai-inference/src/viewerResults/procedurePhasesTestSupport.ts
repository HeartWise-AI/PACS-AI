// Invented exam, runs and plans for the tests of the procedure phases. No patient data.
import enUS from '@pacs-ai/extension-core/src/locales/en-US/AIModelButton.json';
import fr from '@pacs-ai/extension-core/src/locales/fr/AIModelButton.json';
import zh from '@pacs-ai/extension-core/src/locales/zh/AIModelButton.json';
import type { ViewerResultsHTTPClient } from './viewerResultsRepository';

export const PHASE_STUDY = '1.2.3';
export const LATEST_RESULTS_URL = `/v1/inference/worklist/studies/${PHASE_STUDY}/latest-results`;

export const phaseModel = {
  modelId: 'DeepCORO_JEPA',
  containerId: 'container-jepa',
  modelName: 'DeepCORO-JEPA',
  version: '2.2.14',
};

const LOCALES: Record<string, Record<string, string>> = { 'en-US': enUS, fr, zh };

/** `t` of the AIModelButton namespace, read from the locale files of the viewer. */
export function mockLocaleText(
  language: string,
  key: string,
  options: Record<string, unknown> = {}
): string {
  const text = LOCALES[language]?.[key] ?? String(options.defaultValue ?? key);
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_match, name: string) =>
    String(options[name] ?? '')
  );
}

/** `phases: { enabled }` of the deployed configuration; undefined removes the entry. */
export function setPhasesSwitch(enabled: boolean | string | undefined): void {
  const target = window as unknown as { config?: Record<string, unknown> };
  const { phases: _phases, ...rest } = target.config ?? {};
  target.config = enabled === undefined ? rest : { ...rest, phases: { enabled } };
}

const row = {
  modelName: 'DeepCORO-JEPA',
  modelVersion: '2.2.14',
  modality: 'angiogram',
  modelId: 'registration-jepa',
  artifactModelId: 'DeepCORO_JEPA',
  containerId: 'container-jepa',
  trigger: 'AUTO',
  selectedViews: null,
  reportAvailable: true,
  dispatchSeriesInstanceUIDs: null,
  labels: [],
};

const diagnosticRun = {
  ...row,
  runId: 'run-diag',
  executionId: 'execution-diag',
  studyServiceJobId: 'job-diag',
  completedAt: '2026-12-28T15:10:00Z',
  inputVideoCount: 9,
  eligibleVideoCount: 7,
};

// A post-PCI job has no api-pacs run and no execution.
const postPciRun = {
  ...row,
  runId: null,
  executionId: null,
  trigger: null,
  studyServiceJobId: 'job-post',
  completedAt: '2026-12-28T15:12:00Z',
  inputVideoCount: 5,
  eligibleVideoCount: 5,
};

export const diagnosticPlan = {
  phase: 'diagnostic',
  label: { fr: 'Diagnostic', en: 'Diagnostic' },
  warning: null,
  planned: true,
  reason: 'always',
  reasons: ['always'],
  sides: {
    left: { videos: 4, treated: true, reason: null },
    right: { videos: 3, treated: false, reason: null },
  },
  eligibleVideos: 7,
  maxVideos: 12,
  classifierVersion: '2.0.0',
  minDeviceProbability: 0.5,
  minDeviceRuns: 2,
  deviceViews: [5, 6],
  otherPhases: [{ phase: 'post_pci', planned: true, reason: 'device_runs_on_side' }],
};

export const postPciPlan = {
  ...diagnosticPlan,
  phase: 'post_pci',
  label: { fr: 'Post-ICP', en: 'Post-PCI' },
  warning: 'model_not_validated_after_stenting',
  reason: 'device_runs_on_side',
  reasons: ['device_runs_on_side', 'few_videos'],
  sides: {
    left: { videos: 4, treated: true, reason: null },
    right: { videos: 1, treated: false, reason: 'few_videos' },
  },
  eligibleVideos: 5,
  otherPhases: [{ phase: 'diagnostic', planned: true, reason: 'always' }],
};

/** What api-pacs answers to `?phases=all` for an exam with a PCI: one entry per phase. */
export const twoPhasePayload = {
  results: [
    {
      ...postPciRun,
      runPhase: 'post_pci',
      phasePlan: postPciPlan,
      runs: [{ ...postPciRun, bestRun: true, runPhase: 'post_pci', phasePlan: postPciPlan }],
    },
    {
      ...diagnosticRun,
      runPhase: 'diagnostic',
      phasePlan: diagnosticPlan,
      runs: [
        { ...diagnosticRun, bestRun: true, runPhase: 'diagnostic', phasePlan: diagnosticPlan },
      ],
    },
  ],
};

/** The same exam as an api-pacs of before the phases answers, and as it answers without `phases`. */
export const diagnosticOnlyPayload = {
  results: [{ ...diagnosticRun, runs: [{ ...diagnosticRun, bestRun: true }] }],
};

/** `twoPhasePayload` with other plans (null: the entry of that phase is left out). */
export function phasePayload(plans: {
  diagnostic?: Record<string, unknown> | null;
  postPci?: Record<string, unknown> | null;
}) {
  const [postPci, diagnostic] = twoPhasePayload.results;
  const withPlan = (entry: typeof diagnostic | typeof postPci, plan?: Record<string, unknown>) =>
    plan
      ? {
          ...entry,
          phasePlan: plan,
          runs: entry.runs.map(run => ({ ...run, phasePlan: plan })),
        }
      : entry;
  return {
    results: [
      ...(plans.postPci === null ? [] : [withPlan(postPci, plans.postPci)]),
      ...(plans.diagnostic === null ? [] : [withPlan(diagnostic, plans.diagnostic)]),
    ],
  };
}

const base64 = (text: string) => Buffer.from(text, 'utf-8').toString('base64');

/**
 * api-pacs as the viewer sees it: latest results, and a report and a stored result per run or job.
 * The page of a report names the route it was read from. `older`: a gateway of before the phases,
 * which ignores `phases=all`.
 */
export function phaseHttp(
  payload: { results: unknown[] } = twoPhasePayload,
  { older = false }: { older?: boolean } = {}
) {
  const get = jest.fn(async (url: string) => {
    if (url.startsWith(LATEST_RESULTS_URL)) {
      const all = url.includes('phases=all') && !older;
      return { data: { success: true, message: '', data: all ? payload : diagnosticOnlyPayload } };
    }
    if (/\/report\?language=/.test(url)) {
      const route = url.replace(/\?.*$/, '');
      return {
        data: {
          success: true,
          message: '',
          data: {
            htmlBase64: base64(`<html><body><p>${route}</p></body></html>`),
            contentType: 'text/html',
          },
        },
      };
    }
    if (url.endsWith('/result')) {
      return {
        data: { success: true, message: '', data: { result: { input_selection: null } } },
      };
    }
    throw { response: { status: 404, data: {} } };
  });
  return {
    get,
    post: jest.fn(),
    delete: jest.fn(),
  } as unknown as jest.Mocked<ViewerResultsHTTPClient>;
}
