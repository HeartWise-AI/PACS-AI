import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import StoreFileButton from './StoreFileButton';
import orthancRepository from '@pacs-ai/extension-core/src/api/orthancRepository';
import { AlertContext } from '@pacs-ai/extension-core/src/providers/AlertProvider';
jest.mock('@pacs-ai/extension-core/src/api/orthancRepository', () => ({
  __esModule: true,
  default: { StoreStudyCustomSeries: jest.fn(async () => ({})) },
}));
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
const target = { studyInstanceUID: '1.2.3', runId: 'run', executionId: 'exec' };
const renderButton = (props: Record<string, unknown>) =>
  render(
    <AlertContext.Provider value={jest.fn() as never}>
      <StoreFileButton
        target={target}
        destinations={[]}
        blockedBy={null}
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

  it('is greyed out, and says why, for a provisional result that could otherwise be written', () => {
    renderButton({
      destinations: [{ modalityId: 'S', aet: 'S' }],
      blockedBy: 'provisional',
    });
    const reason =
      'A provisional result cannot be written to the study while the exam is still arriving';
    expect(writeButton().disabled).toBe(true);
    expect(wrapper().getAttribute('title')).toBe(reason);
    // Said in full beside the button, not only on hover.
    expect(screen.getByTestId('store-file-provisional').textContent).toBe(reason);
    fireEvent.click(writeButton());
    expect(screen.queryByText('Confirm')).toBeNull();
    expect(store).not.toHaveBeenCalled();
  });

  it('says nothing of a provisional result when the button is blocked for another reason', () => {
    renderButton({ destinations: [{ modalityId: 'S', aet: 'S' }], blockedBy: 'permission' });
    expect(screen.queryByTestId('store-file-provisional')).toBeNull();
  });

  it('is greyed out when there is no PACS to write to', () => {
    renderButton({ destinations: [], blockedBy: null });
    expect(writeButton().disabled).toBe(true);
    expect(wrapper().getAttribute('title')).toBe('No verified PACS destination for this study');
  });

  it('writes only to the predicted exam even when the URL and header point elsewhere', async () => {
    window.history.replaceState(
      null,
      '',
      '/viewer?StudyInstanceUIDs=first&StudyInstanceUIDs=second'
    );
    const chosen = { ...target, studyInstanceUID: 'second' };
    renderButton({ target: chosen, destinations: [{ modalityId: 'B', aet: 'B' }] });
    fireEvent.click(writeButton());
    expect(screen.getByTestId('store-file-destination').textContent).toContain('B');
    await act(async () => {
      fireEvent.click(screen.getByText('Confirm'));
    });
    expect(store).toHaveBeenCalledWith({ ...chosen, modalityID: 'B' });
  });

  it('asks which PACS when there are several, and writes only to the one picked', async () => {
    renderButton({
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
