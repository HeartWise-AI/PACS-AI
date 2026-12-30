import React from 'react';
import { render } from '@testing-library/react';
import { SelectedViewsLegend } from './SelectedViewsLegend';

let mockOpened: unknown = null;
jest.mock('./ViewerModelResultsProvider', () => ({
  useViewerModelResults: () => ({
    openedResult: mockOpened,
    setResultMinimized: jest.fn(),
    closeResult: jest.fn(),
  }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    // As i18next does: the values are put in the sentence.
    t: (key: string, options: Record<string, unknown> = {}) =>
      String(options.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_match, name) =>
        String(options[name])
      ),
  }),
}));

const result = {
  studyInstanceUID: '1.2.826.0.1.3680043.8.498.999900010001',
  modelName: 'DeepCORO-JEPA',
  selectedViews: [],
};

describe('the legend of the selected views', () => {
  test('says that the views are those of a provisional result', () => {
    mockOpened = {
      minimized: true,
      result: {
        ...result,
        examCoverage: { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' },
      },
    };
    const view = render(<SelectedViewsLegend />);
    expect(view.getByTestId('selected-views-legend-provisional').textContent).toBe(
      'Provisional — exam still arriving (4 of 6 series)'
    );
  });

  test('says nothing more of a final result', () => {
    for (const examCoverage of [
      undefined,
      { kind: 'whole', seriesRead: 6, seriesAnnounced: 6, reason: null },
    ]) {
      mockOpened = { minimized: false, result: { ...result, examCoverage } };
      const view = render(<SelectedViewsLegend />);
      expect(view.queryByTestId('selected-views-legend-provisional')).toBeNull();
      view.unmount();
    }
  });
});
