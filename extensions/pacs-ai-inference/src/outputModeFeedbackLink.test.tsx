import React from 'react';
import { act, render } from '@testing-library/react';
import { TextDecoder } from 'util';
import HTMLOutputModeModal from './HTMLOutputModeModal';
import PDFOutputModeModal from './PDFOutputModeModal';
import JSONOutputModeModal from './JSONOutputModeModal';
import WebappOutputModeModal from './WebappOutputModeModal';
import { predictionReportRefOf } from './AIModelButton/predictionReportRef';

// jsdom does not provide TextDecoder, which the HTML report decoder uses.
Object.assign(globalThis, { TextDecoder: globalThis.TextDecoder ?? TextDecoder });

const feedbackProps: Record<string, unknown>[] = [];
jest.mock('./AddModelFeedback', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => {
    feedbackProps.push(props);
    return null;
  },
}));
jest.mock('@pacs-ai/ui', () => ({ StoreFileButton: () => null }));
jest.mock('./writeToStudy/useWriteToStudy', () => ({
  useWriteToStudy: () => ({ destinations: [], blockedBy: null }),
}));
jest.mock('@pacs-ai/extension-core/src/api/orthancRepository', () => ({
  __esModule: true,
  default: {
    GetLnkedDICOMModalityWithEnabledCStore: jest.fn().mockResolvedValue({ data: null }),
  },
}));
jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }));
jest.mock('react-router', () => ({ useNavigate: () => jest.fn() }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: Record<string, unknown> = {}) =>
      String(options.defaultValue ?? key),
    i18n: { language: 'en' },
  }),
}));
jest.mock('react-d3-speedometer', () => ({ __esModule: true, default: () => null }));
jest.mock('./assets/icons/close-inactive.png', () => 'close.png');

// A synthetic model; no patient data.
const model = {
  modelId: 'example-model',
  containerId: 'container-example',
  containerName: 'example-model',
  modelName: 'Example model',
  version: '1.0.0',
  outputMode: 'JSON',
  supportedDicomModalities: ['US'],
  supportedAdditionalMetadata: [],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any;

const reportRef = predictionReportRefOf('predict-00000000-0000-4000-8000-000000000001');

describe('direct prediction votes name the logged run (MedLog)', () => {
  beforeAll(() => {
    URL.createObjectURL = jest.fn(() => 'blob:report');
    URL.revokeObjectURL = jest.fn();
  });

  beforeEach(() => {
    feedbackProps.length = 0;
  });

  test('predictionReportRefOf uses the run as the execution', () => {
    expect(reportRef).toEqual({ executionId: 'predict-00000000-0000-4000-8000-000000000001' });
    expect(predictionReportRefOf(undefined)).toBeUndefined();
    expect(predictionReportRefOf('  ')).toBeUndefined();
  });

  const modals: [string, () => React.ReactElement][] = [
    [
      'HTML',
      () => (
        <HTMLOutputModeModal
          isOpen
          onClose={() => {}}
          data={{ htmlBase64: btoa('<p>synthetic</p>') }}
          modelName="Example model"
          modelVersion="1.0.0"
          seriesInstanceUIDs="[]"
          outputMode="HTML"
          loading={false}
          title="Example model"
          selectedInferenceModel={model}
          reportRef={reportRef}
        />
      ),
    ],
    [
      'PDF',
      () => (
        <PDFOutputModeModal
          isOpen
          onClose={() => {}}
          data={{ pdfBase64: btoa('%PDF-1.4 synthetic') }}
          modelName="Example model"
          modelVersion="1.0.0"
          seriesInstanceUIDs="[]"
          loading={false}
          title="Example model"
          selectedInferenceModel={model}
          reportRef={reportRef}
        />
      ),
    ],
    [
      'JSON',
      () => (
        <JSONOutputModeModal
          isOpen
          onClose={() => {}}
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          data={{} as any}
          loading={false}
          title="Example model"
          selectedInferenceModel={model}
          reportRef={reportRef}
        />
      ),
    ],
    [
      'Webapp',
      () => (
        <WebappOutputModeModal
          isOpen
          onClose={() => {}}
          data={{ webappPath: '/app/viewer/', webappDataBase64: 'placeholder-output' }}
          containerName="example-model"
          loading={false}
          title="Example model"
          selectedInferenceModel={model}
          reportRef={reportRef}
        />
      ),
    ],
  ];

  test.each(modals)('%s modal passes the report to the vote', async (_name, modal) => {
    let unmount = () => {};
    await act(async () => {
      ({ unmount } = render(modal()));
    });
    expect(feedbackProps.length).toBeGreaterThan(0);
    expect(feedbackProps[feedbackProps.length - 1].reportRef).toEqual(reportRef);
    unmount();
  });
});
