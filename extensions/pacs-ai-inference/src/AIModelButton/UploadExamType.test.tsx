import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import UploadExamType, { reloadAndAnalyse } from './UploadExamType';
import { consumeAiAutoRunGrant } from '@pacs-ai/extension-core/src/utils/aiAnalysisUrl';

const mockGetUploads = jest.fn();
const mockChange = jest.fn();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      String(options?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_, name) =>
        String(options?.[name])
      ),
  }),
}));

jest.mock('@pacs-ai/extension-core/src/api/uploadsRepository', () => ({
  __esModule: true,
  default: {
    GetUploads: () => mockGetUploads(),
    ChangeUploadModality: (...args: unknown[]) => mockChange(...args),
  },
}));

describe('UploadExamType', () => {
  beforeEach(() => jest.clearAllMocks());

  it('is not shown for a study that is not one of the user’s uploads', async () => {
    mockGetUploads.mockResolvedValue([{ studyInstanceUID: '2.25.9' }]);
    const { container } = render(
      <UploadExamType
        studyInstanceUID="2.25.1"
        modality="DX"
      />
    );
    await waitFor(() => expect(mockGetUploads).toHaveBeenCalled());
    expect(container.innerHTML).toBe('');
  });

  it('is not shown when uploads cannot be listed', async () => {
    mockGetUploads.mockRejectedValue(new Error('404'));
    const { container } = render(
      <UploadExamType
        studyInstanceUID="2.25.1"
        modality="DX"
      />
    );
    await waitFor(() => expect(mockGetUploads).toHaveBeenCalled());
    expect(container.innerHTML).toBe('');
  });

  it('changes the exam type of an uploaded study, then analyses it again', async () => {
    mockGetUploads.mockResolvedValue([{ studyInstanceUID: '2.25.1' }]);
    mockChange.mockResolvedValue(undefined);
    const onChanged = jest.fn();
    render(
      <UploadExamType
        studyInstanceUID="2.25.1"
        modality="DX"
        onChanged={onChanged}
      />
    );
    const select = (await screen.findByTestId(
      'ai-menu-upload-exam-type-select'
    )) as HTMLSelectElement;
    expect(select.value).toBe('DX');
    expect(screen.queryByTestId('ai-menu-upload-exam-type-apply')).toBeNull();
    fireEvent.change(select, { target: { value: 'US' } });
    expect(
      screen.getByText('The study becomes Ultrasound / echo (US) and is analysed again.')
    ).toBeTruthy();
    fireEvent.click(screen.getByTestId('ai-menu-upload-exam-type-apply'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(mockChange).toHaveBeenCalledWith('2.25.1', 'US');
    expect(onChanged).toHaveBeenCalledWith('2.25.1');
  });

  it('says so when the change fails', async () => {
    mockGetUploads.mockResolvedValue([{ studyInstanceUID: '2.25.1' }]);
    mockChange.mockRejectedValue(new Error('409'));
    const onChanged = jest.fn();
    render(
      <UploadExamType
        studyInstanceUID="2.25.1"
        modality="OT"
        onChanged={onChanged}
      />
    );
    fireEvent.change(await screen.findByTestId('ai-menu-upload-exam-type-select'), {
      target: { value: 'XA' },
    });
    fireEvent.click(screen.getByTestId('ai-menu-upload-exam-type-apply'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('reloads with a one-time aiAutoRun nonce armed for the study, not aiAutoRun=1', () => {
    window.sessionStorage.clear();
    const assign = jest.fn();
    reloadAndAnalyse('2.25.7', assign);
    expect(assign).toHaveBeenCalledTimes(1);
    const path: string = assign.mock.calls[0][0];
    const params = new URLSearchParams(path.split('?')[1]);
    expect(params.get('aiAutoRun')).not.toBe('1');
    expect(params.get('aiChat')).toBe('1');
    window.history.replaceState(null, '', path);
    expect(consumeAiAutoRunGrant()).toBe('2.25.7');
    window.history.replaceState(null, '', path);
    expect(consumeAiAutoRunGrant()).toBeNull();
  });
});
