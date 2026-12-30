import React from 'react';
import { render, screen } from '@testing-library/react';
import { studyProcessingSummaryFixtures } from '@pacs-ai/extension-core/src/studyProcessing/fixtures';
import { StudyProcessingStatusCell } from './StudyProcessingStatusCell';
import { getStudyProcessingStatusPresentation } from './statusPresentation';

jest.mock('@ohif/ui-next', () => ({
  Icons: { StatusWarning: 'span' },
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: Record<string, unknown> = {}) => {
      let translation = String(options.defaultValue ?? key);

      Object.entries(options).forEach(([name, value]) => {
        translation = translation.replace(`{{${name}}}`, String(value));
      });

      return translation;
    },
  }),
}));

describe('StudyProcessingStatusCell', () => {
  test.each([
    ['waiting', 'Waiting'],
    ['retrieving', 'Retrieving'],
    ['queued', 'Queued'],
    ['processing', 'Running'],
    ['success', 'Completed'],
    ['successWithSkips', 'Completed, models skipped'],
    ['partialSuccess', 'Partial'],
    ['noResult', 'Skipped'],
    ['failed', 'Failed'],
    ['cancelled', 'Cancelled'],
  ] as const)('maps the %s fixture to the %s status', (fixtureName, expectedLabel) => {
    expect(
      getStudyProcessingStatusPresentation(studyProcessingSummaryFixtures[fixtureName]).label
    ).toBe(expectedLabel);
  });

  it('renders completed versus expected model progress', () => {
    const { container, unmount } = render(
      <StudyProcessingStatusCell summary={studyProcessingSummaryFixtures.processing} />
    );

    const progressBars = container.querySelectorAll('[role="progressbar"]');
    expect(progressBars).toHaveLength(1);
    const progress = progressBars[0];
    const modelCount = screen.getByTestId('study-processing-model-count');

    expect(progress.getAttribute('aria-valuenow')).toBe('1');
    expect(progress.getAttribute('aria-valuemax')).toBe('3');
    expect(modelCount.textContent).toBe('1 / 3 models');
    expect(screen.getByTestId('study-processing-progress-fill').style.width).toBe('33%');

    unmount();
  });

  it('can shrink inside the fixed worklist processing column', () => {
    render(<StudyProcessingStatusCell summary={studyProcessingSummaryFixtures.processing} />);

    const statusCell = screen.getByTestId('study-processing-status-cell');
    const progress = screen.getByRole('progressbar');

    expect(statusCell.className).toContain('min-w-0');
    expect(statusCell.className).not.toContain('min-w-[360px]');
    expect(progress.className).toContain('flex-1');
    expect(progress.className).not.toContain('w-[208px]');
  });

  it('never shows a provisional result as a green "Completed"', () => {
    const provisional = {
      ...studyProcessingSummaryFixtures.success,
      examCoverage: { kind: 'partial', seriesRead: 1, seriesAnnounced: 6, reason: 'timeout' },
    };
    const { unmount } = render(<StudyProcessingStatusCell summary={provisional} />);

    expect(screen.getByTestId('study-processing-status-label').textContent).toBe('Provisional');
    const badge = screen.getByTestId('study-processing-status-badge');
    expect(badge.className).not.toContain('4ade80');
    expect(badge.className).toContain('facc15');
    expect(screen.getByTestId('study-processing-provisional').textContent).toBe(
      'Provisional — exam still arriving (1 of 6 series)'
    );
    expect(screen.getByTestId('study-processing-status-cell').getAttribute('aria-label')).toContain(
      'Provisional — exam still arriving (1 of 6 series)'
    );
    unmount();

    // Counts that cannot be shown: still provisional, without numbers.
    const withoutCounts = render(
      <StudyProcessingStatusCell
        summary={{
          ...provisional,
          examCoverage: { kind: 'partial', seriesRead: 6, seriesAnnounced: 6, reason: null },
        }}
      />
    );
    expect(screen.getByTestId('study-processing-provisional').textContent).toBe(
      'Provisional — exam still arriving'
    );
    withoutCounts.unmount();

    // A run that failed keeps its own status, and says provisional beside it.
    const failed = render(
      <StudyProcessingStatusCell
        summary={{
          ...studyProcessingSummaryFixtures.failed,
          examCoverage: provisional.examCoverage,
        }}
      />
    );
    expect(screen.getByTestId('study-processing-status-label').textContent).toBe('Failed');
    expect(screen.getByTestId('study-processing-provisional')).toBeTruthy();
    failed.unmount();
  });

  it('shows a result of the whole exam, and one without coverage, as before', () => {
    for (const examCoverage of [
      undefined,
      { kind: 'whole', seriesRead: 6, seriesAnnounced: 6, reason: null },
    ]) {
      const { unmount } = render(
        <StudyProcessingStatusCell
          summary={{
            ...studyProcessingSummaryFixtures.success,
            ...(examCoverage ? { examCoverage } : {}),
          }}
        />
      );
      expect(screen.getByTestId('study-processing-status-label').textContent).toBe('Completed');
      expect(screen.getByTestId('study-processing-status-badge').className).toContain('4ade80');
      expect(screen.queryByTestId('study-processing-provisional')).toBeNull();
      expect(screen.getByTestId('study-processing-status-cell').getAttribute('aria-label')).toMatch(
        /^Completed\. /
      );
      unmount();
    }
  });

  it('shows attention without replacing the run outcome', () => {
    const { unmount } = render(
      <StudyProcessingStatusCell summary={studyProcessingSummaryFixtures.partialSuccess} />
    );

    const statusLabel = screen.getByTestId('study-processing-status-label');
    const attention = screen.getByTestId('study-processing-attention');

    expect(Array.from(statusLabel.childNodes, node => node.textContent)).toContain('Partial');
    expect(attention.getAttribute('aria-label')).toBe('Processing requires attention');

    unmount();
  });
});
