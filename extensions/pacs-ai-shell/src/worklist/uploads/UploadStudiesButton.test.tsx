import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UserRole } from '@pacs-ai/extension-core/src/api/userDTO';
import { normalizeUserAccess } from '@pacs-ai/extension-core/src/access/permissions';
import { UploadStudiesButton } from './UploadStudiesButton';

const mockUseUserAccess = jest.fn();
const mockStoreDicomFile = jest.fn();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      String(options?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_, name) =>
        String(options?.[name])
      ),
  }),
}));

jest.mock('@pacs-ai/extension-core/src/hooks/useUserAccess', () => ({
  useUserAccess: () => mockUseUserAccess(),
}));

jest.mock('@pacs-ai/extension-core/src/api/uploadsRepository', () => ({
  __esModule: true,
  default: { StoreDicomFile: (...args: unknown[]) => mockStoreDicomFile(...args) },
}));

jest.mock('./imageToDicom', () => ({
  ...jest.requireActual('./imageToDicom'),
  decodeImageFile: async () => ({ width: 2, height: 2, rgba: new Uint8Array(16) }),
}));

jest.mock('@pacs-ai/ui', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const React = require('react');
  return {
    // eslint-disable-next-line react/prop-types
    Button: ({ children, onClick }) => React.createElement('button', { onClick }, children),
  };
});

const enabledConfig = {
  defaultDataSourceName: 'dicomweb',
  dataSources: [{ sourceName: 'dicomweb', configuration: { dicomUploadEnabled: true } }],
};

const withPermissions = (permissions: string[]) =>
  mockUseUserAccess.mockReturnValue({
    access: normalizeUserAccess({ role: UserRole.USER, permissions }),
  });

function dicomFile(name: string): File {
  const bytes = new Uint8Array(200);
  bytes.set([68, 73, 67, 77], 128);
  return new File([bytes], name, { type: 'application/dicom' });
}

describe('UploadStudiesButton', () => {
  beforeEach(() => jest.clearAllMocks());

  it('is hidden without studies.upload', () => {
    withPermissions([]);
    const { container } = render(<UploadStudiesButton appConfig={enabledConfig} />);
    expect(container.innerHTML).toBe('');
  });

  it('is hidden when the data source does not accept uploads', () => {
    withPermissions(['studies.upload']);
    const { container } = render(
      <UploadStudiesButton
        appConfig={{
          ...enabledConfig,
          dataSources: [{ sourceName: 'dicomweb', configuration: {} }],
        }}
      />
    );
    expect(container.innerHTML).toBe('');
  });

  it('shows with studies.upload, and the dialog tells that uploads are private for 30 days', () => {
    withPermissions(['studies.upload']);
    render(<UploadStudiesButton appConfig={enabledConfig} />);
    fireEvent.click(screen.getByText('Upload studies'));
    expect(screen.getByRole('note').textContent).toBe(
      'Uploaded studies are private and deleted automatically after 30 days.'
    );
    expect(screen.getByText('Choose files')).toBeTruthy();
  });

  it('explains a 409 and a 403 per file, and skips files that are not DICOM', async () => {
    withPermissions(['studies.upload']);
    const onUploaded = jest.fn();
    mockStoreDicomFile.mockResolvedValueOnce(undefined).mockRejectedValueOnce({
      response: { status: 409, data: { message: 'This study already exists in PACS-AI' } },
    });
    render(
      <UploadStudiesButton
        appConfig={enabledConfig}
        onUploaded={onUploaded}
      />
    );
    fireEvent.click(screen.getByText('Upload studies'));
    fireEvent.change(screen.getByTestId('upload-files-input'), {
      target: {
        files: [dicomFile('a.dcm'), dicomFile('b.dcm'), new File(['hello'], 'notes.txt')],
      },
    });

    await waitFor(() => expect(screen.getByText('1 of 3 files uploaded')).toBeTruthy());
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2));
    const alerts = screen.getAllByRole('alert').map(alert => alert.textContent);
    expect(alerts).toEqual(
      expect.arrayContaining(['This study already exists in PACS-AI.', 'Not a DICOM file.'])
    );
    await waitFor(() => expect(onUploaded).toHaveBeenCalledTimes(1));
  });

  it('marks the remaining files forbidden after a 403', async () => {
    withPermissions(['studies.upload']);
    mockStoreDicomFile.mockRejectedValue({ response: { status: 403 } });
    render(<UploadStudiesButton appConfig={enabledConfig} />);
    fireEvent.click(screen.getByText('Upload studies'));
    fireEvent.change(screen.getByTestId('upload-files-input'), {
      target: { files: [dicomFile('a.dcm'), dicomFile('b.dcm')] },
    });
    await waitFor(() =>
      expect(screen.getAllByRole('alert').map(alert => alert.textContent)).toEqual([
        'You do not have permission to upload studies.',
        'You do not have permission to upload studies.',
      ])
    );
  });

  it('asks the exam type for images, uploads them as one anonymous study and opens it with AI', async () => {
    withPermissions(['studies.upload']);
    const onAnalyse = jest.fn();
    const stored: ArrayBuffer[] = [];
    mockStoreDicomFile.mockImplementation(async (buffer: ArrayBuffer) => {
      stored.push(buffer);
    });
    render(
      <UploadStudiesButton
        appConfig={enabledConfig}
        onAnalyse={onAnalyse}
      />
    );
    fireEvent.click(screen.getByText('Upload studies'));
    fireEvent.change(screen.getByTestId('upload-files-input'), {
      target: {
        files: [
          new File(['x'], 'chest.png', { type: 'image/png' }),
          new File(['y'], 'lateral.jpg', { type: 'image/jpeg' }),
        ],
      },
    });
    expect(screen.getByTestId('upload-image-step')).toBeTruthy();
    fireEvent.click(screen.getByText('X-ray (CR)'));
    fireEvent.click(screen.getByText('Upload and analyse'));

    await waitFor(() => expect(onAnalyse).toHaveBeenCalledTimes(1));
    expect(stored).toHaveLength(2);
    const text = stored.map(buffer => Buffer.from(buffer).toString('latin1'));
    const uid = onAnalyse.mock.calls[0][0];
    text.forEach(file => {
      expect(file).toContain('ANONYMOUS^UPLOAD');
      expect(file).toContain(uid);
      expect(file).toContain('CR');
    });
  });

  it('opens the drop overlay when files are dragged over the page', () => {
    withPermissions(['studies.upload']);
    render(<UploadStudiesButton appConfig={enabledConfig} />);
    const event = new Event('dragenter') as DragEvent;
    Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'] } });
    act(() => {
      window.dispatchEvent(event);
    });
    expect(screen.getByTestId('upload-drop-overlay').textContent).toContain(
      'Drop to analyse with AI'
    );
  });
});
