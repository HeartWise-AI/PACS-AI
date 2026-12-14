import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import StoreFileButton from './StoreFileButton';
import orthancRepository from '@pacs-ai/extension-core/src/api/orthancRepository';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
import html2canvas from 'html2canvas';

jest.mock('@pacs-ai/extension-core/src/hooks/useStudyContext', () => ({
  __esModule: true,
  default: () => ({ patientInfo: { PatientID: 'SYN-1', PatientName: 'Synthetic^Test' } }),
}));
jest.mock('@pacs-ai/extension-core/src/api/orthancRepository', () => ({
  __esModule: true,
  default: { StoreStudyCustomSeries: jest.fn(async () => ({})) },
}));
jest.mock('html2canvas', () => jest.fn());
jest.mock('jspdf', () => ({ jsPDF: jest.fn() }));
jest.mock('@ohif/ui-next', () => ({ Icons: { Download: () => null } }));
// eslint-disable-next-line react/display-name, react/prop-types -- minimal Button double
jest.mock('../Button', () => ({ children, disabled, onClick, className }) => (
  <button
    disabled={disabled}
    onClick={onClick}
    className={className}
  >
    {children}
  </button>
));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('react-dom', () => ({
  ...jest.requireActual('react-dom'),
  createPortal: children => children,
}));

const store = orthancRepository.StoreStudyCustomSeries as jest.Mock;
const pdf = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
const renderButton = (props: Record<string, unknown>) =>
  render(
    <AlertContext.Provider value={jest.fn() as never}>
      <StoreFileButton
        modelName="Model"
        modelVersion="1.0"
        target={{
          studyInstanceUID: '1.2.3',
          seriesInstanceUIDs: '[]',
          patientID: 'SYN',
          patientName: 'Test',
        }}
        {...props}
      />
    </AlertContext.Provider>
  );
const writeButton = () => screen.getByText('Write to Study').closest('button') as HTMLButtonElement;
const wrapper = () => screen.getByTestId('store-file-button');

describe('StoreFileButton Write to Study (PACS-184)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    store.mockClear();
    window.history.replaceState(null, '', '/viewer?StudyInstanceUIDs=1.2.3');
  });
  afterEach(() => jest.useRealTimers());

  it('is greyed out with the reason when the user cannot write', () => {
    renderButton({
      file: pdf,
      destinations: [{ modalityId: 'S', aet: 'S' }],
      blockedBy: 'permission',
    });
    expect(writeButton().disabled).toBe(true);
    expect(wrapper().getAttribute('title')).toBe(
      'You do not have permission to write to the study'
    );
    fireEvent.click(writeButton());
    expect(screen.queryByText('Confirm')).toBeNull();
  });

  it('is greyed out when there is no PACS to write to', () => {
    renderButton({ file: pdf, destinations: [], blockedBy: null });
    expect(writeButton().disabled).toBe(true);
    expect(wrapper().getAttribute('title')).toBe(
      'No PACS is set up to receive results for this study'
    );
  });

  it('writes only to the predicted exam even when the URL and header point elsewhere', async () => {
    window.history.replaceState(
      null,
      '',
      '/viewer?StudyInstanceUIDs=first&StudyInstanceUIDs=second'
    );
    const target = {
      studyInstanceUID: 'second',
      seriesInstanceUIDs: '["cine"]',
      patientID: 'B',
      patientName: 'Synthetic B',
    };
    renderButton({ file: pdf, target, destinations: [{ modalityId: 'B', aet: 'B' }] });
    fireEvent.click(writeButton());
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm'));
    });
    expect(store).toHaveBeenCalledWith(expect.objectContaining(target));
  });

  it('does not guess a destination study when prediction metadata is missing', () => {
    renderButton({ file: pdf, target: null, destinations: [{ modalityId: 'S', aet: 'S' }] });
    expect(writeButton().disabled).toBe(true);
  });

  it("stores a model's own PDF as it is, without a snapshot", async () => {
    renderButton({ file: pdf, destinations: [{ modalityId: 'MHI_STORE', aet: 'MHI_STORE' }] });
    expect(writeButton().disabled).toBe(false);
    fireEvent.click(writeButton());
    expect(screen.getByTestId('store-file-destination').textContent).toContain('MHI_STORE');
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm'));
    });
    expect(html2canvas).not.toHaveBeenCalled();
    expect(store).toHaveBeenCalledWith(
      expect.objectContaining({ modalityID: 'MHI_STORE', studyInstanceUID: '1.2.3', file: pdf })
    );
  });

  it('asks which PACS when there are several, and writes only to the one picked', async () => {
    renderButton({
      file: pdf,
      destinations: [
        { modalityId: 'A_STORE', aet: 'ARCHIVE' },
        { modalityId: 'B_STORE', aet: 'B_STORE' },
      ],
    });
    fireEvent.click(writeButton());
    const confirm = screen.getByText('Confirm').closest('button') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(screen.getByText('ARCHIVE (A_STORE)')).toBeTruthy();
    fireEvent.click(screen.getByDisplayValue('B_STORE'));
    expect(confirm.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(store).toHaveBeenCalledTimes(1);
    expect(store.mock.calls[0][0].modalityID).toBe('B_STORE');
  });
});
