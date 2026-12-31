import React from 'react';
import { TextDecoder } from 'util';
import { act, fireEvent, render as rtlRender, type RenderResult } from '@testing-library/react';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import AIModelMenuRow from '../AIModelButton/AIModelMenuRow';
import { describeModelRow } from '../AIModelButton/modelRow';
import {
  useViewerModelResults,
  ViewerModelResultsProvider,
  type ViewerModelResultsContextValue,
} from './ViewerModelResultsProvider';
import { createViewerResultsRepository } from './viewerResultsRepository';
import { menuPhaseLines } from './procedurePhases';
import { resolveCitationResultActions } from './chatCitations';
import {
  diagnosticOnlyPayload,
  diagnosticPlan,
  phasePayload,
  postPciPlan,
  twoPhasePayload,
  LATEST_RESULTS_URL,
  mockLocaleText,
  phaseHttp,
  phaseModel,
  PHASE_STUDY,
  setPhasesSwitch,
} from './procedurePhasesTestSupport';

// What the viewer asks for and draws with the procedure phases switch off. The snapshots were
// written on main, before the phases were added: they are how the viewer looked then.

jest.mock('@pacs-ai/ui', () => ({ StoreFileButton: () => null }));

Object.assign(globalThis, { TextDecoder: globalThis.TextDecoder ?? TextDecoder });

jest.mock('@pacs-ai/extension-core/src/inferenceProcessing/InferenceProcessingProvider', () => ({
  useOptionalInferenceProcessing: () => ({
    canViewStudyProcessingRunHistory: true,
    canUseStudyProcessingREST: true,
  }),
}));

jest.mock('../studyProcessing/useModelExecutionResultViewer', () => ({
  useModelExecutionResultViewer: () => ({
    state: { key: null, selection: null, status: 'idle', result: null, failure: null },
    open: jest.fn(),
    close: jest.fn(),
    retry: jest.fn(),
  }),
}));

jest.mock('./ViewerModelResultFeedback', () => ({ __esModule: true, default: () => null }));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: mockLanguage.current },
    t: (key: string, options?: Record<string, unknown>) =>
      mockLocaleText(mockLanguage.current, key, options),
  }),
}));

const mockLanguage = { current: 'en-US' };

// The ids React gives a second drawer of one test differ (":r2:", ":r3:"); nothing else may.
const sameIds = (html: string) => html.replace(/:r[0-9a-z]+:/g, ':r:');

const servicesManager = {
  services: {
    displaySetService: { getActiveDisplaySets: () => [] },
    viewportGridService: { getState: () => ({}) },
    customizationService: { getCustomization: () => null },
  },
} as unknown as AppTypes.ServicesManager;

describe('procedure phases switch off: the viewer of before', () => {
  let renderer: RenderResult | null = null;
  let context: ViewerModelResultsContextValue | null = null;

  function Probe() {
    context = useViewerModelResults();
    return null;
  }

  const flush = async () => {
    for (let turn = 0; turn < 6; turn++) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  };

  async function mount(http: ReturnType<typeof phaseHttp>) {
    await act(async () => {
      renderer = rtlRender(
        <AlertContext.Provider value={jest.fn()}>
          <ViewerModelResultsProvider
            studyInstanceUID={PHASE_STUDY}
            servicesManager={servicesManager}
            repository={createViewerResultsRepository(http)}
            pollIntervalMs={60_000}
          >
            <Probe />
          </ViewerModelResultsProvider>
        </AlertContext.Provider>
      );
    });
    await act(async () => {
      await context!.refreshLatestResults();
    });
    await flush();
  }

  afterEach(() => {
    renderer?.unmount();
    renderer = null;
    context = null;
    setPhasesSwitch(undefined);
    mockLanguage.current = 'en-US';
  });

  const drawer = () =>
    renderer!.baseElement.querySelector<HTMLElement>('[data-testid="viewer-model-result-drawer"]')!;
  const all = (id: string) =>
    Array.from(drawer().querySelectorAll<HTMLElement>(`[data-testid="${id}"]`));
  const texts = (id: string) => all(id).map(element => element.textContent);
  const tabs = () => all('viewer-model-result-phase-tab');
  const reportRoute = () =>
    drawer().querySelector('[data-testid="viewer-model-result-report"]')?.getAttribute('srcdoc');
  const urlsOf = (http: ReturnType<typeof phaseHttp>) =>
    http.get.mock.calls.map(([url]) => url as string);
  const openTab = async (index: number) => {
    await act(async () => {
      fireEvent.click(tabs()[index]);
    });
    await flush();
  };

  async function menuRowAndDrawer(http: ReturnType<typeof phaseHttp>) {
    await mount(http);
    const viewPhase = jest.fn();
    const row = describeModelRow(phaseModel, PHASE_STUDY, {
      viewerResults: context,
      waking: [],
      serverRuns: new Map(),
    });
    const menu = rtlRender(
      <ul>
        <AIModelMenuRow
          rowKey={row.key}
          state={row.state}
          section={row.section}
          modelName={phaseModel.modelName}
          version={phaseModel.version}
          outputMode="html"
          queueable
          asleep={false}
          checked={false}
          confirming={false}
          hasLatest={!!row.latest}
          latestCompletedAt={row.latest?.completedAt ?? null}
          latestSubset={null}
          hasNewer={!!row.newer}
          newerCompletedAt={row.newer?.completedAt ?? null}
          phaseLines={menuPhaseLines(row.latest)}
          actions={{
            viewResult: jest.fn(),
            viewNewestRun: jest.fn(),
            viewPhase,
            askRerun: jest.fn(),
            confirmRerun: jest.fn(),
            openSeriesPicker: jest.fn(),
            chooseSeries: jest.fn(),
            toggle: jest.fn(),
            wake: jest.fn(),
          }}
        />
      </ul>
    );
    const menuHTML = menu.container.innerHTML;
    const lines = Array.from(
      menu.container.querySelectorAll<HTMLElement>('[data-testid="ai-model-phase-line"]')
    ).map(line => ({
      phase: line.getAttribute('data-phase'),
      text: line.textContent,
      view: line.querySelector('button'),
    }));
    lines.slice(1).forEach(line => fireEvent.click(line.view!));
    menu.unmount();

    await act(async () => {
      context!.openResult(row.latest!);
    });
    await flush();
    const drawer = renderer!.baseElement.querySelector(
      '[data-testid="viewer-model-result-drawer"]'
    );
    return { row, menuHTML, lines, viewPhase, drawerHTML: drawer?.outerHTML ?? '' };
  }

  test.each([
    ['no switch in the configuration', undefined],
    ['the switch off', false],
  ])('%s: the request, the menu line and the drawer of before', async (_name, enabled) => {
    setPhasesSwitch(enabled);
    const http = phaseHttp(diagnosticOnlyPayload);
    const { row, menuHTML, drawerHTML } = await menuRowAndDrawer(http);

    const urls = http.get.mock.calls.map(([url]) => url as string);
    expect(urls.filter(url => url.includes('latest-results'))).toEqual([
      LATEST_RESULTS_URL,
      LATEST_RESULTS_URL,
    ]);
    expect(urls.some(url => url.includes('phases'))).toBe(false);
    expect(row.latest).toMatchSnapshot('result');
    expect(menuHTML).toMatchSnapshot('menu line');
    expect(drawerHTML).toMatchSnapshot('drawer');
  });

  test('the switch on and an api-pacs of before the phases: asked for every phase, drawn as before', async () => {
    const before = await menuRowAndDrawer(phaseHttp(diagnosticOnlyPayload));
    renderer!.unmount();

    setPhasesSwitch(true);
    const http = phaseHttp(twoPhasePayload, { older: true });
    const after = await menuRowAndDrawer(http);

    expect(urlsOf(http).filter(url => url.includes('latest-results'))).toEqual([
      `${LATEST_RESULTS_URL}?phases=all`,
      `${LATEST_RESULTS_URL}?phases=all`,
    ]);
    expect(after.row.latest).toEqual(before.row.latest);
    expect(after.menuHTML).toBe(before.menuHTML);
    expect(sameIds(after.drawerHTML)).toBe(sameIds(before.drawerHTML));
    expect(after.lines).toEqual([]);
    expect(tabs()).toEqual([]);
  });

  test('a diagnostic result alone, with its plan: no tag, no tab, no warning', async () => {
    const before = await menuRowAndDrawer(phaseHttp(diagnosticOnlyPayload));
    renderer!.unmount();

    setPhasesSwitch('true');
    // An exam without a PCI: the plan has no other phase.
    const plan = { ...diagnosticPlan, otherPhases: [] };
    const after = await menuRowAndDrawer(
      phaseHttp(phasePayload({ diagnostic: plan, postPci: null }))
    );

    expect(after.menuHTML).toBe(before.menuHTML);
    expect(sameIds(after.drawerHTML)).toBe(sameIds(before.drawerHTML));
  });

  describe('an exam with a PCI, the switch on', () => {
    beforeEach(() => setPhasesSwitch(true));

    test('the menu has one line per phase under the model, and the model counts once', async () => {
      const { row, lines, viewPhase, menuHTML } = await menuRowAndDrawer(phaseHttp());

      expect(lines.map(line => line.phase)).toEqual(['diagnostic', 'post_pci']);
      expect(lines[0].text).toContain('Diagnostic');
      expect(lines[0].text).toContain('View result · ');
      expect(lines[0].text).not.toContain('less reliable');
      expect(lines[1].text).toMatch(/^Post-PCIView result · .+less reliable$/);
      // Shown once; said once more in the name of the post-PCI button, for a screen reader.
      expect(menuHTML.match(/>less reliable</g)).toHaveLength(1);
      // Each line shows the time of its own result.
      expect(lines[0].view!.textContent).not.toBe(lines[1].view!.textContent);
      expect(viewPhase).toHaveBeenCalledWith(row.key, 'post_pci');
      // Read aloud, each "View result" says its phase, and the post-PCI one that it is less
      // reliable.
      expect(lines[0].view!.getAttribute('aria-label')).toMatch(/^View result · .+ · Diagnostic$/);
      expect(lines[1].view!.getAttribute('aria-label')).toMatch(
        /^View result · .+ · Post-PCI · less reliable$/
      );
      // One model with a result, whatever its phases.
      expect(menuHTML.match(/data-testid="ai-model-previous-result"/g)).toHaveLength(1);
    });

    test('the menu in French', async () => {
      mockLanguage.current = 'fr';
      const { lines } = await menuRowAndDrawer(phaseHttp());

      expect(lines[0].text).toMatch(/^DiagnosticVoir le résultat · /);
      expect(lines[1].text).toMatch(/^Post-ICPVoir le résultat · .+moins fiable$/);
    });

    test('the drawer has one tab per phase, each with the report of its own job', async () => {
      const http = phaseHttp();
      await menuRowAndDrawer(http);

      expect(tabs().map(tab => tab.textContent)).toEqual(['Diagnostic', 'Post-PCI']);
      expect(tabs().map(tab => tab.getAttribute('aria-selected'))).toEqual(['true', 'false']);
      expect(drawer().querySelector('[role="tablist"]')).not.toBeNull();
      expect(drawer().querySelector('#viewer-model-result-title')?.textContent).toBe(
        'DeepCORO-JEPA · Diagnosticv2.2.14'
      );
      expect(reportRoute()).toContain('/processing/runs/run-diag/executions/execution-diag/report');
      expect(all('viewer-model-result-phase-warning')).toHaveLength(0);
      expect(all('viewer-model-result-phase-images')).toHaveLength(0);
      expect(urlsOf(http).some(url => url.includes('job-post'))).toBe(false);

      await openTab(1);

      expect(tabs().map(tab => tab.getAttribute('aria-selected'))).toEqual(['false', 'true']);
      expect(drawer().querySelector('#viewer-model-result-title')?.textContent).toBe(
        'DeepCORO-JEPA · Post-PCIv2.2.14'
      );
      // A post-PCI job has no run and no execution: its report and result come by the job routes.
      expect(reportRoute()).toContain(`/worklist/studies/${PHASE_STUDY}/jobs/job-post/report`);
      expect(urlsOf(http)).toContain(
        `/v1/inference/worklist/studies/${PHASE_STUDY}/jobs/job-post/report?language=en`,
        { timeout: 60_000 }
      );
      expect(urlsOf(http)).toContain(
        `/v1/inference/worklist/studies/${PHASE_STUDY}/jobs/job-post/result`
      );
      const panel = drawer().querySelector('[role="tabpanel"]')!;
      expect(panel.getAttribute('aria-labelledby')).toBe(tabs()[1].id);
      expect(tabs()[1].getAttribute('aria-controls')).toBe(panel.id);
      // The panel holds what the tab shows, the warning first; it can be reached with Tab.
      const [warning] = all('viewer-model-result-phase-warning');
      expect(panel.getAttribute('tabindex')).toBe('0');
      expect(panel.firstElementChild?.contains(warning)).toBe(true);
      expect(panel.contains(all('viewer-model-result-phase-images')[0])).toBe(true);
      expect(panel.contains(all('viewer-model-result-report')[0])).toBe(true);
      expect(panel.contains(tabs()[1])).toBe(false);
      // The warning is announced, and read with the name of its tab.
      expect(warning.getAttribute('role')).toBe('status');
      expect(tabs()[1].getAttribute('aria-describedby')).toBe(warning.id);
      expect(tabs()[0].getAttribute('aria-describedby')).toBeNull();
      // The job has no trigger: it is not said to be an old run.
      expect(drawer().textContent).not.toMatch(/legacy/i);
      // The plan's warning is a code of study-service: the viewer's sentence is shown, once.
      expect(texts('viewer-model-result-phase-warning')).toEqual([
        'Reading after PCI: less reliable. The model was trained on diagnostic angiograms without stents. This report does not replace the diagnostic report.',
      ]);
      expect(drawer().textContent).not.toContain('model_not_validated_after_stenting');
      expect(texts('viewer-model-result-phase-side')).toEqual([
        'Left coronary (treated): 4 videos',
        'Right coronary (not treated): 1 video only',
      ]);
      // The runs offered are those of the phase: the diagnostic run is not one of them.
      expect(all('viewer-model-result-run')).toHaveLength(0);
      // No DICOM UID in what is read.
      expect(drawer().textContent).not.toContain(PHASE_STUDY);

      await openTab(0);
      expect(reportRoute()).toContain('/processing/runs/run-diag/executions/execution-diag/report');
      expect(all('viewer-model-result-phase-warning')).toHaveLength(0);
    });

    test('the arrow keys move between the tabs and keep the focus on them', async () => {
      await menuRowAndDrawer(phaseHttp());
      tabs()[0].focus();

      await act(async () => {
        fireEvent.keyDown(tabs()[0], { key: 'ArrowRight' });
      });
      await flush();
      expect(tabs()[1].getAttribute('aria-selected')).toBe('true');
      expect(document.activeElement).toBe(tabs()[1]);
      expect(tabs().map(tab => tab.tabIndex)).toEqual([-1, 0]);

      await act(async () => {
        fireEvent.keyDown(tabs()[1], { key: 'ArrowRight' });
      });
      await flush();
      expect(tabs()[0].getAttribute('aria-selected')).toBe('true');
      expect(document.activeElement).toBe(tabs()[0]);

      await act(async () => {
        fireEvent.keyDown(tabs()[0], { key: 'End' });
      });
      await flush();
      expect(tabs()[1].getAttribute('aria-selected')).toBe('true');
    });

    test('the post-PCI tab in French', async () => {
      mockLanguage.current = 'fr';
      await menuRowAndDrawer(phaseHttp());
      await openTab(1);

      expect(tabs().map(tab => tab.textContent)).toEqual(['Diagnostic', 'Post-ICP']);
      expect(drawer().querySelector('#viewer-model-result-title')?.textContent).toContain(
        'DeepCORO-JEPA · Post-ICP'
      );
      expect(texts('viewer-model-result-phase-warning')).toEqual([
        'Lecture après ICP : moins fiable. Le modèle a été entraîné sur des coronarographies diagnostiques sans stent. Ce rapport ne remplace pas le rapport diagnostique.',
      ]);
      expect(
        drawer().querySelector('[data-testid="viewer-model-result-phase-images"] h3')?.textContent
      ).toBe('Images utilisées');
      expect(texts('viewer-model-result-phase-side')).toEqual([
        'Coronaire gauche (traitée) : 4 vidéos',
        'Coronaire droite (non traitée) : 1 seule vidéo',
      ]);
    });

    test.each([
      ['en-US', 'Right coronary (not treated): no video'],
      ['fr', 'Coronaire droite (non traitée) : aucune vidéo'],
    ])('a side without a video says so (%s)', async (language, line) => {
      mockLanguage.current = language;
      const postPci = {
        ...postPciPlan,
        sides: { ...postPciPlan.sides, right: { videos: 0, treated: false, reason: 'no_video' } },
      };
      await menuRowAndDrawer(phaseHttp(phasePayload({ postPci })));
      await openTab(1);

      expect(texts('viewer-model-result-phase-side')[1]).toBe(line);
    });

    test("a warning sentence of the plan replaces the viewer's, still once", async () => {
      const postPci = { ...postPciPlan, warning: 'Reading after PCI, on few videos.' };
      await menuRowAndDrawer(phaseHttp(phasePayload({ postPci })));
      await openTab(1);

      expect(texts('viewer-model-result-phase-warning')).toEqual([
        'Reading after PCI, on few videos.',
      ]);
    });

    test.each([
      [
        'en-US',
        'no_video_of_treated_side',
        'No post-PCI report: no video of the treated side after the PCI.',
      ],
      [
        'fr',
        'no_video_of_treated_side',
        "Pas de rapport post-ICP : aucune vidéo du côté traité après l'ICP.",
      ],
      ['en-US', 'unreadable_videos', 'No post-PCI report: some videos could not be classified.'],
      ['fr', 'no_video', 'Pas de rapport post-ICP : aucune vidéo à lire.'],
      ['en-US', 'a_code_of_later', 'No post-PCI report for this exam.'],
      ['fr', 'a_code_of_later', 'Pas de rapport post-ICP pour cet examen.'],
    ])(
      'a post-PCI phase that was skipped is said in one line (%s, %s)',
      async (language, reason, line) => {
        mockLanguage.current = language;
        const diagnostic = {
          ...diagnosticPlan,
          otherPhases: [{ phase: 'post_pci', planned: false, reason }],
        };
        await menuRowAndDrawer(phaseHttp(phasePayload({ diagnostic, postPci: null })));

        expect(texts('viewer-model-result-phase-missing')).toEqual([line]);
        expect(drawer().textContent).not.toContain(reason);
        expect(tabs()).toEqual([]);
        expect(all('viewer-model-result-phase-warning')).toHaveLength(0);
      }
    );

    test('an exam that ran as without phases says why it has no post-PCI report', async () => {
      const diagnostic = {
        ...diagnosticPlan,
        planned: false,
        reason: 'acquisition_order_unknown',
        otherPhases: [],
      };
      await menuRowAndDrawer(phaseHttp(phasePayload({ diagnostic, postPci: null })));

      expect(texts('viewer-model-result-phase-missing')).toEqual([
        'No post-PCI report: the order of the videos is not known.',
      ]);
    });

    test('every reader of the result of the model gets the diagnostic one', async () => {
      const onlyDiagnostic = await menuRowAndDrawer(phaseHttp(diagnosticOnlyPayload));
      const expected = {
        latest: context!.getLatestResult(phaseModel, PHASE_STUDY),
        runs: context!.getResultRuns(phaseModel, PHASE_STUDY),
      };
      renderer!.unmount();

      const { row } = await menuRowAndDrawer(phaseHttp());
      const latest = context!.getLatestResult(phaseModel, PHASE_STUDY)!;
      const identity = ({ executionId, runId, studyServiceJobId, completedAt }: typeof latest) => ({
        executionId,
        runId,
        studyServiceJobId,
        completedAt,
      });

      // The menu's "View result", the result opened by default, the runs offered.
      expect(identity(latest)).toEqual(identity(expected.latest!));
      expect(identity(row.latest!)).toEqual(identity(onlyDiagnostic.row.latest!));
      expect(row.newer).toBeNull();
      expect(context!.getResultRuns(phaseModel, PHASE_STUDY).map(identity)).toEqual(
        expected.runs.map(identity)
      );
      expect(context!.openedResult?.result.studyServiceJobId).toBe('job-diag');
      expect(context!.getStudyServiceResults?.(PHASE_STUDY)).toEqual([]);
      // The post-PCI result is only reachable as such.
      expect(latest.phaseResults?.map(result => result.studyServiceJobId)).toEqual(['job-post']);

      // A chat reference to the model opens the diagnostic result; the post-PCI job is not a
      // result of the list.
      const openResult = jest.fn();
      const results = [latest];
      const cite = (jobId: string) =>
        resolveCitationResultActions(
          {
            studyInstanceUID: PHASE_STUDY,
            modelName: 'DeepCORO-JEPA',
            modelVersion: '2.2.14',
            studyServiceJobId: jobId,
          },
          { canViewResults: true, results, openResult }
        );
      cite('job-diag').open?.();
      expect(openResult).toHaveBeenCalledWith(latest);
      expect(cite('job-post').open).toBeNull();
    });
  });

  describe('a post-PCI result of an exam without a diagnostic one, the switch on', () => {
    beforeEach(() => setPhasesSwitch(true));

    // The diagnostic phase was skipped: no video before the PCI.
    const skipped = (reason: string | null) => ({
      ...postPciPlan,
      otherPhases: reason === null ? [] : [{ phase: 'diagnostic', planned: false, reason }],
    });
    const only = (reason: string | null) =>
      phaseHttp(phasePayload({ diagnostic: null, postPci: skipped(reason) }));
    const openPhaseOnly = async () => {
      const [postPci] = context!.getPhaseOnlyResults!(phaseModel, PHASE_STUDY);
      await act(async () => {
        context!.openResult(postPci);
      });
      await flush();
      return postPci;
    };

    test('the model has no result for any reader, never the post-PCI one', async () => {
      await mount(only('no_video'));

      expect(context!.getLatestResult(phaseModel, PHASE_STUDY)).toBeNull();
      expect(context!.getResultRuns(phaseModel, PHASE_STUDY)).toEqual([]);
      const row = describeModelRow(phaseModel, PHASE_STUDY, {
        viewerResults: context,
        waking: [],
        serverRuns: new Map(),
      });
      expect(row.latest).toBeNull();
      expect(row.newer).toBeNull();
      // A model to run, as if it had no result.
      expect(row.section).toBe('run');
      expect(
        context!.getPhaseOnlyResults!(phaseModel, PHASE_STUDY).map(item => item.studyServiceJobId)
      ).toEqual(['job-post']);
      expect(
        context!.getPhaseOnlyResults!({
          ...phaseModel,
          containerId: 'x',
          modelId: 'x',
          modelName: 'x',
        })
      ).toEqual([]);
    });

    test.each([
      ['en-US', 'no_video', 'Post-PCI', 'No diagnostic report: no video to read.'],
      ['fr', 'no_video', 'Post-ICP', 'Pas de rapport diagnostic : aucune vidéo à lire.'],
      ['en-US', null, 'Post-PCI', 'No diagnostic report for this exam.'],
      ['fr', 'a_code_of_later', 'Post-ICP', 'Pas de rapport diagnostic pour cet examen.'],
    ])(
      'the drawer has the post-PCI tab alone and says there is no diagnostic report (%s, %s)',
      async (language, reason, label, line) => {
        mockLanguage.current = language;
        const http = only(reason);
        await mount(http);
        await openPhaseOnly();

        expect(tabs().map(tab => tab.textContent)).toEqual([label]);
        expect(tabs()[0].getAttribute('aria-selected')).toBe('true');
        expect(drawer().querySelector('#viewer-model-result-title')?.textContent).toBe(
          `DeepCORO-JEPA · ${label}v2.2.14`
        );
        expect(texts('viewer-model-result-phase-missing')).toEqual([line]);
        expect(all('viewer-model-result-phase-warning')).toHaveLength(1);
        expect(all('viewer-model-result-phase-side')).toHaveLength(2);
        expect(reportRoute()).toContain(`/worklist/studies/${PHASE_STUDY}/jobs/job-post/report`);
        expect(urlsOf(http).some(url => url.includes('/processing/runs/'))).toBe(false);
        if (reason) {
          expect(drawer().textContent).not.toContain(reason);
        }
      }
    );

    test('a chat reference and the upstream picker do not find it', async () => {
      await mount(only('no_video'));
      const results = [
        context!.getLatestResult(phaseModel, PHASE_STUDY),
        ...context!.getResultRuns(phaseModel, PHASE_STUDY),
      ].filter((item): item is NonNullable<typeof item> => item !== null);

      expect(
        resolveCitationResultActions(
          {
            studyInstanceUID: PHASE_STUDY,
            modelName: 'DeepCORO-JEPA',
            modelVersion: '2.2.14',
            studyServiceJobId: 'job-post',
          },
          { canViewResults: true, results, openResult: jest.fn() }
        ).open
      ).toBeNull();
    });
  });
  describe('review of the phases, the switch on', () => {
    beforeEach(() => setPhasesSwitch(true));

    test('a post-PCI entry with the ids of the diagnostic execution still opens its own report', async () => {
      const [postPci, diagnostic] = twoPhasePayload.results;
      const shared = { runId: 'run-diag', executionId: 'execution-diag' };
      const http = phaseHttp({
        results: [
          { ...postPci, ...shared, runs: postPci.runs.map(run => ({ ...run, ...shared })) },
          diagnostic,
        ],
      });
      await menuRowAndDrawer(http);
      expect(reportRoute()).toContain('/processing/runs/run-diag/executions/execution-diag/report');
      const before = urlsOf(http).length;

      await openTab(1);

      expect(reportRoute()).toContain(`/worklist/studies/${PHASE_STUDY}/jobs/job-post/report`);
      expect(reportRoute()).not.toContain('/processing/runs/');
      // The switch of tab asks for the report of the other phase.
      expect(urlsOf(http).slice(before)).toContain(
        `/v1/inference/worklist/studies/${PHASE_STUDY}/jobs/job-post/report?language=en`,
        { timeout: 60_000 }
      );
      expect(all('viewer-model-result-phase-warning')).toHaveLength(1);
    });

    // A backend that names the phase on the result only: its listed runs name none.
    const unphasedRuns = (ids: Record<string, unknown> = {}) => {
      const [postPci, diagnostic] = twoPhasePayload.results;
      const { runPhase: _phase, phasePlan: _plan, ...run } = postPci.runs[0];
      const earlier = {
        ...run,
        ...ids,
        bestRun: false,
        studyServiceJobId: 'job-post-earlier',
        completedAt: '2026-12-28T15:11:00Z',
      };
      return {
        results: [
          { ...postPci, ...ids, runs: [{ ...run, ...ids, bestRun: true }, earlier] },
          diagnostic,
        ],
      };
    };

    test.each([
      ['without ids', {}],
      [
        'with the ids of the diagnostic execution',
        { runId: 'run-diag', executionId: 'execution-diag' },
      ],
    ])(
      'post-PCI runs listed without a phase keep both tabs, the warning and their own report (%s)',
      async (_name, ids) => {
        const http = phaseHttp(unphasedRuns(ids));
        await menuRowAndDrawer(http);
        await openTab(1);

        const check = (job: string, sides: number) => {
          expect(tabs().map(tab => tab.textContent)).toEqual(['Diagnostic', 'Post-PCI']);
          expect(tabs().map(tab => tab.getAttribute('aria-selected'))).toEqual(['false', 'true']);
          expect(drawer().querySelector('#viewer-model-result-title')?.textContent).toBe(
            'DeepCORO-JEPA · Post-PCIv2.2.14'
          );
          expect(all('viewer-model-result-phase-missing')).toHaveLength(0);
          expect(all('viewer-model-result-phase-warning')).toHaveLength(1);
          expect(all('viewer-model-result-phase-side')).toHaveLength(sides);
          // The two runs of the phase, once each, none said to be an old run.
          expect(all('viewer-model-result-run')).toHaveLength(2);
          expect(drawer().textContent).not.toMatch(/legacy/i);
          expect(reportRoute()).toContain(`/jobs/${job}/report`);
        };
        check('job-post', 2);

        // The other run of the phase, as the run switcher opens it.
        const listed = context!.getLatestResult(phaseModel, PHASE_STUDY)!.phaseResults![0];
        await act(async () => {
          context!.openResult(listed.runs![1]);
        });
        await flush();
        // The plan of that other job is not known: its videos are not said.
        check('job-post-earlier', 0);

        // Nothing of the post-PCI phase was read from an execution.
        expect(
          urlsOf(http).filter(url => url.includes('/processing/runs/') && !url.includes('run-diag'))
        ).toEqual([]);
        expect(
          urlsOf(http).filter(url => url.includes('/executions/execution-diag/')).length
        ).toBeLessThanOrEqual(2);
      }
    );

    test('a post-PCI result without a job shows no report, never the diagnostic one', async () => {
      const [postPci, diagnostic] = twoPhasePayload.results;
      const http = phaseHttp({
        results: [
          {
            ...postPci,
            studyServiceJobId: null,
            runId: 'run-diag',
            executionId: 'execution-diag',
            runs: [],
          },
          diagnostic,
        ],
      });
      await menuRowAndDrawer(http);
      const before = urlsOf(http).length;
      await openTab(1);

      expect(tabs().map(tab => tab.getAttribute('aria-selected'))).toEqual(['false', 'true']);
      expect(all('viewer-model-result-phase-warning')).toHaveLength(1);
      expect(reportRoute() ?? '').not.toContain('/processing/runs/');
      expect(urlsOf(http).slice(before)).toEqual([]);
    });

    test('the Chinese line of a skipped phase keeps the capitals of "PCI"', async () => {
      mockLanguage.current = 'zh';
      const plan = {
        ...diagnosticPlan,
        otherPhases: [{ phase: 'post_pci', planned: false, reason: 'no_video' }],
      };
      await menuRowAndDrawer(phaseHttp(phasePayload({ diagnostic: plan, postPci: null })));

      expect(texts('viewer-model-result-phase-missing')).toEqual([
        '无PCI 术后报告：没有可判读的视频。',
      ]);
    });

    test('a side whose treatment the plan does not say is shown without it', async () => {
      const plan = {
        ...postPciPlan,
        sides: { left: { videos: 4 }, right: { videos: 1, treated: false } },
      };
      await menuRowAndDrawer(phaseHttp(phasePayload({ postPci: plan })));
      await openTab(1);

      expect(texts('viewer-model-result-phase-side')).toEqual([
        'Left coronary: 4 videos',
        'Right coronary (not treated): 1 video only',
      ]);
    });

    test('a French sentence is never replaced by a warning the plan gives without its language', async () => {
      mockLanguage.current = 'fr';
      await menuRowAndDrawer(
        phaseHttp(phasePayload({ postPci: { ...postPciPlan, warning: 'Read after stenting.' } }))
      );
      await openTab(1);

      expect(texts('viewer-model-result-phase-warning')).toEqual([
        'Lecture après ICP : moins fiable. Le modèle a été entraîné sur des coronarographies diagnostiques sans stent. Ce rapport ne remplace pas le rapport diagnostique.',
      ]);
    });

    test('without a diagnostic result, the runs of the phase stay offered after one is chosen', async () => {
      const [postPci] = twoPhasePayload.results;
      const earlier = {
        ...postPci.runs[0],
        bestRun: false,
        studyServiceJobId: 'job-post-earlier',
        completedAt: '2026-12-28T15:11:00Z',
      };
      await mount(phaseHttp({ results: [{ ...postPci, runs: [postPci.runs[0], earlier] }] }));
      const [listed] = context!.getPhaseOnlyResults!(phaseModel, PHASE_STUDY);
      await act(async () => {
        context!.openResult(listed);
      });
      await flush();
      expect(all('viewer-model-result-run')).toHaveLength(2);

      await act(async () => {
        context!.openResult(listed.runs![1]);
      });
      await flush();

      expect(reportRoute()).toContain('/jobs/job-post-earlier/report');
      expect(all('viewer-model-result-run')).toHaveLength(2);
    });

    test('the runs of a phase are listed best first, then newest', async () => {
      const [postPci] = twoPhasePayload.results;
      const run = (job: string, completedAt: string, bestRun: boolean) => ({
        ...postPci.runs[0],
        bestRun,
        studyServiceJobId: job,
        completedAt,
      });
      const runs = [
        run('job-newest', '2026-12-28T15:30:00Z', false),
        run('job-oldest', '2026-12-28T15:05:00Z', false),
        run('job-best', '2026-12-28T15:11:00Z', true),
      ];
      await mount(phaseHttp({ results: [{ ...postPci, ...runs[2], runs }] }));
      const [listed] = context!.getPhaseOnlyResults!(phaseModel, PHASE_STUDY);
      await act(async () => {
        context!.openResult(listed);
      });
      await flush();

      const offered = all('viewer-model-result-run');
      expect(offered).toHaveLength(3);
      expect(
        offered.map(item => !!item.querySelector('[data-testid="viewer-model-result-run-best"]'))
      ).toEqual([true, false, false]);
      // After the best one: the newest, then the oldest.
      await act(async () => {
        fireEvent.click(offered[1]);
      });
      await flush();
      expect(reportRoute()).toContain('/jobs/job-newest/report');
      await act(async () => {
        fireEvent.click(all('viewer-model-result-run')[2]);
      });
      await flush();
      expect(reportRoute()).toContain('/jobs/job-oldest/report');
      expect(tabs().map(tab => tab.textContent)).toEqual(['Post-PCI']);
    });
  });
});
