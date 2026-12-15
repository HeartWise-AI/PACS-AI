import React from 'react';
import { act, render } from '@testing-library/react';
import PDFOutputModeModal from './PDFOutputModeModal';

jest.mock('./AddModelFeedback', () => () => null);
jest.mock('./assets/icons/close-inactive.png', () => 'close.png');

describe('PDF result window (PACS-184)', () => {
  beforeAll(() => {
    URL.createObjectURL = jest.fn(() => 'blob:pdf');
    URL.revokeObjectURL = jest.fn();
  });

  it('shows a direct PDF without offering to send an unregistered file', async () => {
    await act(async () => {
      render(
        <PDFOutputModeModal
          isOpen
          onClose={() => {}}
          data={{ pdfBase64: btoa('%PDF-1.4 synthetic') }}
          loading={false}
          title="Model"
        />
      );
    });
    expect(document.querySelector('iframe')?.src).toBe('blob:pdf');
    expect(document.querySelector('[data-testid="store-file-button"]')).toBeNull();
  });
});
