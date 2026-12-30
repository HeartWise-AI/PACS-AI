import React from 'react';
import { act, fireEvent, render as rtlRender, type RenderResult } from '@testing-library/react';
import english from '@pacs-ai/extension-core/src/locales/en-US/AIModelButton.json';
import french from '@pacs-ai/extension-core/src/locales/fr/AIModelButton.json';
import { RunningJobsIndicator, type RunningJobsIndicatorProps } from './RunningJobsIndicator';
import { jobRow, translate, viewerResult } from './testSupport';
import type { RunningJobRow } from './types';

let mockStrings: Record<string, string> = english;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      jest.requireActual('./testSupport').translate(mockStrings, key, options),
  }),
}));

const NOW = 1_065_000;

function text(node: Element): string {
  return node.textContent ?? '';
}

describe('RunningJobsIndicator', () => {
  let renderer: RenderResult | null = null;
  const onToggleCollapsed = jest.fn();
  const onClose = jest.fn();
  const onOpenResult = jest.fn();

  function render(rows: RunningJobRow[], props: Partial<RunningJobsIndicatorProps> = {}) {
    renderer = rtlRender(
      <RunningJobsIndicator
        rows={rows}
        now={NOW}
        collapsed={false}
        onToggleCollapsed={onToggleCollapsed}
        onClose={onClose}
        onOpenResult={onOpenResult}
        {...props}
      />
    );
    return renderer;
  }

  const byTestId = (id: string) =>
    Array.from(renderer!.container.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`));
  // Exactly one matching element.
  const oneByTestId = (id: string) => {
    const found = byTestId(id);
    expect(found).toHaveLength(1);
    return found[0];
  };

  beforeEach(() => {
    mockStrings = english;
    jest.clearAllMocks();
  });

  afterEach(() => {
    renderer?.unmount();
    renderer = null;
  });
  test('a finished row with a provisional result says so, and is not the green of a completed run', () => {
    const examCoverage = { kind: 'partial', seriesRead: null, seriesAnnounced: null, reason: null };
    render([
      jobRow({
        id: 'early',
        state: 'done',
        active: false,
        endedAt: NOW,
        result: viewerResult({ examCoverage }),
        examCoverage,
      }),
      jobRow({ id: 'whole', state: 'done', active: false, endedAt: NOW, result: viewerResult() }),
    ]);

    const [early, whole] = byTestId('running-jobs-state');
    expect(text(early)).toBe('Provisional — exam still arriving · View result');
    expect(early.className).not.toContain(whole.className.replace('min-w-0 ', ''));
    expect(early.getAttribute('data-provisional')).toBe('true');
    expect(text(whole)).toBe('Completed · View result');
    expect(whole.getAttribute('data-provisional')).toBeNull();
    expect(byTestId('running-jobs-provisional-mark')).toHaveLength(1);
    // The header is not the tick of runs that all completed.
    expect(byTestId('running-jobs-provisional-header')).toHaveLength(1);
  });

  test('the header and the folded pill of provisional runs say "Provisional", never "Finished"', () => {
    const examCoverage = { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' };
    const rows = [
      jobRow({
        id: 'early',
        state: 'done',
        active: false,
        endedAt: NOW,
        result: viewerResult({ examCoverage }),
        examCoverage,
      }),
    ];
    render(rows);
    expect(renderer!.container.textContent).not.toContain('Finished');
    renderer!.unmount();

    render(rows, { collapsed: true });
    const pill = oneByTestId('running-jobs-pill');
    expect(pill.textContent).toBe('~Provisional');
    expect(pill.getAttribute('aria-label')).toContain('(Provisional)');
    renderer!.unmount();

    // Runs that are all final: the pill of before.
    render([jobRow({ id: 'whole', state: 'done', active: false, endedAt: NOW })], {
      collapsed: true,
    });
    expect(oneByTestId('running-jobs-pill').textContent).toContain('Finished');
  });

  test('rows that are all final keep the header of completed runs', () => {
    render([jobRow({ id: 'whole', state: 'done', active: false, endedAt: NOW })]);
    expect(byTestId('running-jobs-provisional-header')).toHaveLength(0);
    expect(byTestId('running-jobs-provisional-mark')).toHaveLength(0);
  });

  test('a run of another procedure phase says its phase and its warning, running and done', () => {
    render([
      jobRow({ id: 'a', runPhase: 'post_pci' }),
      jobRow({
        id: 'b',
        state: 'done',
        active: false,
        endedAt: NOW,
        runPhase: 'post_pci',
        result: viewerResult({ runPhase: 'post_pci' }),
      }),
      jobRow({ id: 'c' }),
    ]);

    expect(byTestId('running-jobs-phase').map(text)).toEqual([
      'Post-PCI · less reliable',
      'Post-PCI · less reliable',
    ]);
    // On a line of its own: never inside the one-line title, which is cut off when long.
    byTestId('running-jobs-phase').forEach(line => {
      expect(line.tagName).toBe('P');
      expect(line.closest('.truncate')).toBeNull();
      expect(line.className).not.toMatch(/truncate|whitespace-nowrap/);
    });
    renderer?.unmount();

    mockStrings = french;
    render([jobRow({ id: 'a', runPhase: 'post_pci' })]);
    expect(text(oneByTestId('running-jobs-phase'))).toBe('Post-ICP · moins fiable');
  });

  test('renders nothing without rows', () => {
    render([]);
    expect(renderer!.container.childNodes).toHaveLength(0);
  });

  test('shows a running model with its elapsed time and an indeterminate bar', () => {
    render([jobRow()]);
    const card = oneByTestId('running-jobs-indicator');

    expect(card.getAttribute('role')).toBe('status');
    expect(card.getAttribute('aria-live')).toBe('polite');
    expect(card.className).toContain('w-[280px]');
    expect(card.className).toContain('z-30');
    expect(card.className).toContain('bottom-4 right-4');

    const cardText = text(card);
    expect(cardText).toContain('AI analysis');
    expect(cardText).toContain('1 running');
    expect(cardText).toContain('DeepCORO');
    expect(cardText).toContain('Running');
    expect(cardText).toContain('01:05');

    const [timer] = byTestId('running-jobs-elapsed');
    expect(timer.getAttribute('role')).toBe('timer');
    expect(timer.getAttribute('aria-label')).toBe('Elapsed time 01:05');
    expect(byTestId('running-jobs-progress-indeterminate')).toHaveLength(1);
    expect(byTestId('running-jobs-progress')).toHaveLength(0);
    expect(byTestId('running-jobs-count')).toHaveLength(0);
    // Header and row spinners, stopped for users who prefer reduced motion.
    const spinners = byTestId('running-jobs-spinner');
    expect(spinners).toHaveLength(2);
    expect(spinners[0].className).toContain('animate-spin');
    expect(spinners[0].className).toContain('motion-reduce:animate-none');
    expect(byTestId('running-jobs-open-result')).toHaveLength(0);
  });

  test('shows mixed runs: counts for a processing run, states per row', () => {
    render([
      jobRow({ id: 'a', state: 'queued', startedAt: NOW - 2000 }),
      jobRow({
        id: 'b',
        kind: 'processing',
        modelName: null,
        trigger: 'AUTO',
        progress: { done: 2, total: 7 },
        runningModelNames: ['Model A', 'Model C'],
      }),
      jobRow({
        id: 'c',
        modelName: 'CathEF',
        state: 'failed',
        active: false,
        endedAt: NOW - 1000,
      }),
      jobRow({
        id: 'd',
        kind: 'processing',
        modelName: null,
        trigger: 'MANUAL_REPROCESS',
        state: 'finishing',
        progress: { done: 3, total: 3 },
      }),
    ]);

    const rows = byTestId('running-jobs-row');
    expect(rows.map(row => row.getAttribute('data-state'))).toEqual([
      'queued',
      'running',
      'failed',
      'finishing',
    ]);
    expect(text(rows[0])).toContain('Queued');
    expect(text(rows[0])).toContain('00:02');
    expect(text(rows[1])).toContain('Automatic analysis');
    expect(text(rows[1])).toContain('2 of 7 models');
    expect(text(rows[1])).toContain('Model A, Model C');
    expect(text(rows[2])).toContain('Failed');
    expect(text(rows[2])).toContain('01:04');
    expect(text(rows[3])).toContain('Reprocessing');
    expect(text(rows[3])).toContain('Finishing…');

    const bars = byTestId('running-jobs-progress');
    expect(bars).toHaveLength(2);
    expect(bars[0].getAttribute('aria-valuenow')).toBe('2');
    expect(bars[0].getAttribute('aria-valuemax')).toBe('7');
    expect((bars[0].children[0] as HTMLElement).style.width).toBe(`${(2 / 7) * 100}%`);
    // Three active rows; the failed one has neither spinner nor bar.
    expect(text(oneByTestId('running-jobs-indicator'))).toContain('3 running');
    expect(byTestId('running-jobs-spinner')).toHaveLength(4);
    expect(byTestId('running-jobs-progress-indeterminate')).toHaveLength(1);
  });

  test('a finished row opens its result; other finished rows are not clickable', () => {
    const done = jobRow({
      id: 'a',
      state: 'done',
      active: false,
      endedAt: NOW,
      result: viewerResult(),
    });
    render([
      done,
      jobRow({ id: 'b', modelName: 'EchoPrime', state: 'skipped', active: false, endedAt: NOW }),
      jobRow({ id: 'c', kind: 'processing', modelName: null, state: 'done', active: false }),
    ]);

    const card = oneByTestId('running-jobs-indicator');
    expect(text(card)).toContain('AI analysis · Skipped');
    expect(text(card)).toContain('Completed');
    expect(text(card)).toContain('Study processing');
    expect(byTestId('running-jobs-spinner')).toHaveLength(0);
    expect(byTestId('running-jobs-progress')).toHaveLength(0);
    expect(byTestId('running-jobs-progress-indeterminate')).toHaveLength(0);

    const buttons = byTestId('running-jobs-open-result');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].getAttribute('aria-label')).toBe('DeepCORO: View result');
    act(() => {
      fireEvent.click(buttons[0]);
    });
    expect(onOpenResult).toHaveBeenCalledWith(done);
  });

  test.each<[string, RunningJobRow['state'][], string, string, string]>([
    ['one failed', ['failed'], '✕', 'Failed', 'Échec'],
    ['a failed one among others', ['done', 'failed', 'skipped'], '✕', 'Failed', 'Échec'],
    ['a partial one', ['done', 'partial'], '–', 'Partial', 'Partiel'],
    ['partial over skipped', ['skipped', 'partial'], '–', 'Partial', 'Partiel'],
    ['partial over cancelled', ['cancelled', 'partial'], '–', 'Partial', 'Partiel'],
    ['failed over partial', ['partial', 'failed'], '✕', 'Failed', 'Échec'],
    ['cancelled over skipped', ['skipped', 'cancelled'], '–', 'Cancelled', 'Annulé'],
    ['skipped over completed with skips', ['done_with_skips', 'skipped'], '–', 'Skipped', 'Ignoré'],
    [
      'completed with skips over completed',
      ['done', 'done_with_skips'],
      '✓',
      'Completed, models skipped',
      'Terminé, modèles ignorés',
    ],
    ['a cancelled one', ['done', 'cancelled'], '–', 'Cancelled', 'Annulé'],
    ['all completed', ['done', 'done'], '✓', 'Finished', 'Terminé'],
  ])('the header tells the worst end: %s', (_name, states, mark, inEnglish, inFrench) => {
    const rows = states.map((state, index) =>
      jobRow({ id: String(index), state, active: false, endedAt: NOW })
    );
    for (const [strings, title, word] of [
      [english, 'AI analysis', inEnglish],
      [french, 'Analyse IA', inFrench],
    ] as const) {
      mockStrings = strings;
      render(rows);
      expect(
        text(oneByTestId('running-jobs-indicator')).startsWith(`${mark}${title} · ${word}`)
      ).toBe(true);
      renderer!.unmount();
      render(rows, { collapsed: true });
      expect(text(oneByTestId('running-jobs-pill'))).toBe(`${mark}${word}`);
      renderer!.unmount();
    }
  });

  test('a failed run does not hide that another one is running', () => {
    render([jobRow(), jobRow({ id: 'b', state: 'failed', active: false, endedAt: NOW })]);
    expect(text(oneByTestId('running-jobs-indicator'))).toContain('AI analysis · 1 running');
  });

  test('collapses to a pill with the count, and has labelled buttons', () => {
    render([jobRow(), jobRow({ id: 'b' })]);
    const [collapse] = byTestId('running-jobs-collapse');
    const [close] = byTestId('running-jobs-close');
    expect(collapse.getAttribute('aria-label')).toBe('Collapse');
    expect(close.getAttribute('aria-label')).toBe('Hide until a new run starts');
    act(() => {
      fireEvent.click(collapse);
    });
    act(() => {
      fireEvent.click(close);
    });
    expect(onToggleCollapsed).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    render([jobRow(), jobRow({ id: 'b' })], { collapsed: true });
    const [pill] = byTestId('running-jobs-pill');
    expect(text(pill)).toBe('2 running');
    expect(pill.getAttribute('aria-label')).toBe('Show AI analysis status (2 running)');
    expect(pill.getAttribute('aria-expanded')).toBe('false');
    expect(byTestId('running-jobs-row')).toHaveLength(0);
    expect(byTestId('running-jobs-indicator')[0].getAttribute('role')).toBe('status');
    act(() => {
      fireEvent.click(pill);
    });
    expect(onToggleCollapsed).toHaveBeenCalledTimes(2);
  });

  test('moves aside while the result-ready notice uses the corner', () => {
    render([jobRow()], { besideReadyNotice: true });
    const card = oneByTestId('running-jobs-indicator');
    expect(card.className).toContain('sm:right-[21.5rem]');
  });

  test('renders in French', () => {
    mockStrings = french;
    render([
      jobRow({ state: 'queued' }),
      jobRow({
        id: 'b',
        kind: 'processing',
        modelName: null,
        trigger: 'AUTO',
        progress: { done: 2, total: 7 },
      }),
    ]);

    const cardText = text(oneByTestId('running-jobs-indicator'));
    expect(cardText).toContain('Analyse IA');
    expect(cardText).toContain('2 en cours');
    expect(cardText).toContain("En file d'attente");
    expect(cardText).toContain('Analyse automatique');
    expect(cardText).toContain('2 sur 7 modèles');
    expect(byTestId('running-jobs-collapse')[0].getAttribute('aria-label')).toBe('Réduire');
  });
});

describe('running jobs translations', () => {
  const keys = Object.keys(english).filter(key => key.startsWith('RunningJobs'));

  test('English and French define every string, with the same placeholders', () => {
    expect(keys.length).toBeGreaterThanOrEqual(18);
    const placeholders = (value: string) => (value.match(/{{\w+}}/g) ?? []).sort();
    keys.forEach(key => {
      const frenchValue = (french as Record<string, string>)[key];
      const englishValue = (english as Record<string, string>)[key];
      expect(frenchValue).toBeTruthy();
      expect(placeholders(frenchValue)).toEqual(placeholders(englishValue));
    });
    expect(translate(french, 'RunningJobsStateFinishing')).toBe('Finalisation…');
    expect(translate(french, 'RunStatus:failed')).toBe('Échec');
  });

  test('every key the component uses exists', () => {
    const source = jest
      .requireActual('fs')
      .readFileSync(require.resolve('./RunningJobsIndicator.tsx'), 'utf8') as string;
    const used = [...new Set(source.match(/RunningJobs[A-Z]\w+/g) ?? [])].filter(
      key => !key.startsWith('RunningJobsIndicator')
    );
    expect(used.length).toBeGreaterThan(10);
    used.forEach(key => expect(keys).toContain(key));
    keys.forEach(key => expect(used).toContain(key));
  });
});
