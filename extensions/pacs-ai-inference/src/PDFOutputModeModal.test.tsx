import React from 'react';
import { act, render } from '@testing-library/react';
import PDFOutputModeModal from './PDFOutputModeModal';

const storeProps: Record<string, unknown>[] = [];
jest.mock('@pacs-ai/ui', () => ({
  StoreFileButton: (props: Record<string, unknown>) => {
    storeProps.push(props);
    return null;
  },
}));
jest.mock('./AddModelFeedback', () => () => null);
jest.mock('./writeToStudy/useWriteToStudy', () => ({
  useWriteToStudy: () => ({ destinations: [{ modalityId: 'S', aet: 'S' }], blockedBy: null }),
}));
jest.mock('./assets/icons/close-inactive.png', () => 'close.png');

describe('PDF result window (PACS-184)', () => {
  beforeAll(() => {
    URL.createObjectURL = jest.fn(() => 'blob:pdf');
    URL.revokeObjectURL = jest.fn();
  });

  it("offers Write to Study with the model's own PDF", async () => {
    await act(async () => {
      render(
        <PDFOutputModeModal
          isOpen
          onClose={() => {}}
          data={{ pdfBase64: btoa('%PDF-1.4 synthetic') }}
          loading={false}
          title="Model"
          modelName="Model"
          modelVersion="1.0"
          seriesInstanceUIDs="[]"
        />
      );
    });
    const last = storeProps[storeProps.length - 1];
    expect(last.file).toBeInstanceOf(Blob);
    expect((last.file as Blob).type).toBe('application/pdf');
    expect(last.blockedBy).toBeNull();
    expect(last).toMatchObject({
      modelName: 'Model',
      modelVersion: '1.0',
      destinations: [{ modalityId: 'S', aet: 'S' }],
    });
  });

  it('keeps the button greyed out while the PDF is loading', async () => {
    await act(async () => {
      render(
        <PDFOutputModeModal
          isOpen
          onClose={() => {}}
          data={{ pdfBase64: '' }}
          loading
          title="Model"
        />
      );
    });
    expect(storeProps[storeProps.length - 1].blockedBy).toBe('loading');
  });
});
