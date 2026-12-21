import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UserRole } from '@pacs-ai/extension-core/src/api/userDTO';
import { normalizeUserAccess } from '@pacs-ai/extension-core/src/access/permissions';
import { TextDecoder, TextEncoder } from 'util';
import dcmjs from 'dcmjs';
import { clearAuthenticatedSession } from '@pacs-ai/extension-core/src/utils/authenticatedSession';
import { useIncompleteUploads } from './incompleteUploads';
import { UploadStudiesButton } from './UploadStudiesButton';
import { syntheticEcgPdfWithPhi, syntheticNonEcgPdf, syntheticValidEcgPdf } from './ecgPdf';

// dcmjs (anonymization) needs them; jsdom has neither.
Object.assign(global, { TextEncoder, TextDecoder });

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
  decodeImageFile: jest.fn(async () => ({ width: 2, height: 2, rgba: new Uint8Array(16) })),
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
    // Bare test files (preamble only) cannot be anonymized.
    fireEvent.click(screen.getByTestId('upload-anonymize'));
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
    fireEvent.click(screen.getByTestId('upload-anonymize'));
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

  it('unmount during image detection prevents upload and analysis', async () => {
    withPermissions(['studies.upload']);
    let release: () => void;
    const wait = new Promise<void>(resolve => {
      release = resolve;
    });
    const { decodeImageFile } = jest.requireMock('./imageToDicom');
    decodeImageFile.mockImplementationOnce(() => wait);
    const analyse = jest.fn();
    const ui = render(
      <UploadStudiesButton
        appConfig={enabledConfig}
        onAnalyse={analyse}
      />
    );
    fireEvent.click(screen.getByText('Upload studies'));
    fireEvent.change(screen.getByTestId('upload-files-input'), {
      target: { files: [new File(['x'], 'image.png', { type: 'image/png' })] },
    });
    expect(decodeImageFile).toHaveBeenCalledTimes(1);
    ui.unmount();
    await act(async () => {
      release!();
    });
    expect(mockStoreDicomFile).not.toHaveBeenCalled();
    expect(analyse).not.toHaveBeenCalled();
  });

  it('does not auto-analyse a partially uploaded image study', async () => {
    withPermissions(['studies.upload']);
    mockStoreDicomFile.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('offline'));
    const onAnalyse = jest.fn();
    render(
      <UploadStudiesButton
        appConfig={enabledConfig}
        onAnalyse={onAnalyse}
      />
    );
    fireEvent.click(screen.getByText('Upload studies'));
    fireEvent.change(screen.getByTestId('upload-files-input'), {
      target: {
        files: ['a', 'b'].map(name => new File(['x'], name + '.png', { type: 'image/png' })),
      },
    });
    await screen.findByText(/Some files failed/);
    expect(onAnalyse).not.toHaveBeenCalled();
  });

  it('detects the exam type of images, uploads them as one anonymous study and opens it with AI', async () => {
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
    // Nothing to pick: grey images are X-rays.

    await waitFor(() => expect(onAnalyse).toHaveBeenCalledTimes(1));
    expect(stored).toHaveLength(2);
    const text = stored.map(buffer => Buffer.from(buffer).toString('latin1'));
    const uid = onAnalyse.mock.calls[0][0];
    text.forEach(file => {
      expect(file).toContain('ANONYMOUS^UPLOAD');
      expect(file).toContain(uid);
      expect(file).toContain('DX');
    });
    expect(screen.getByTestId('upload-detected-modality').textContent).toContain('X-ray (DX)');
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
    expect(screen.getByTestId('upload-drop-overlay').textContent).toContain('PDF');
  });

  it('converts a vector ECG PDF to Encapsulated PDF (ECG), anonymizes page text, and opens it with AI', async () => {
    withPermissions(['studies.upload']);
    const onAnalyse = jest.fn();
    const stored: ArrayBuffer[] = [];
    mockStoreDicomFile.mockImplementation(async (buffer: ArrayBuffer) => {
      stored.push(buffer);
    });
    const pdfBytes = syntheticEcgPdfWithPhi();
    render(
      <UploadStudiesButton
        appConfig={enabledConfig}
        onAnalyse={onAnalyse}
      />
    );
    fireEvent.click(screen.getByText('Upload studies'));
    expect(screen.getByText(/images \(PNG, JPEG\), or PDF/i)).toBeTruthy();
    fireEvent.change(screen.getByTestId('upload-files-input'), {
      target: {
        files: [new File([pdfBytes], 'ecg_report.pdf', { type: 'application/pdf' })],
      },
    });
    await waitFor(() => expect(onAnalyse).toHaveBeenCalledTimes(1), { timeout: 15000 });
    expect(stored).toHaveLength(1);
    const text = Buffer.from(stored[0]).toString('latin1');
    expect(text).toContain('1.2.840.10008.5.1.4.1.1.104.1');
    expect(text).toContain('ECG');
    expect(text).toContain('application/pdf');
    expect(text).toContain('%PDF-1.4');
    expect(text).toContain('ANONYMOUS^UPLOAD');
    expect(text).toContain('Uploaded PDF');
    expect(text).not.toContain('ecg_report.pdf');
    expect(text).not.toContain('Jane Q Public');
    expect(text).not.toContain('1234567');
    expect(screen.getByTestId('upload-detected-modality').textContent).toContain('PDF');
    expect(screen.getByTestId('upload-pdf-anonymize-warning').textContent).toMatch(
      /vector ECG traces/i
    );
  });

  it('rejects a non-ECG PDF with a clear per-file message before upload', async () => {
    withPermissions(['studies.upload']);
    mockStoreDicomFile.mockClear();
    render(<UploadStudiesButton appConfig={enabledConfig} />);
    fireEvent.click(screen.getByText('Upload studies'));
    fireEvent.change(screen.getByTestId('upload-files-input'), {
      target: {
        files: [new File([syntheticNonEcgPdf()], 'report.pdf', { type: 'application/pdf' })],
      },
    });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/vector ECG/i), {
      timeout: 15000,
    });
    expect(mockStoreDicomFile).not.toHaveBeenCalled();
  });

  it('detects a PDF by %PDF signature even without a .pdf name', async () => {
    withPermissions(['studies.upload']);
    const stored: ArrayBuffer[] = [];
    mockStoreDicomFile.mockImplementation(async (buffer: ArrayBuffer) => {
      stored.push(buffer);
    });
    const pdfBytes = syntheticValidEcgPdf();
    render(<UploadStudiesButton appConfig={enabledConfig} />);
    fireEvent.click(screen.getByText('Upload studies'));
    fireEvent.change(screen.getByTestId('upload-files-input'), {
      target: { files: [new File([pdfBytes], 'IM0001', { type: '' })] },
    });
    await waitFor(() => expect(stored).toHaveLength(1), { timeout: 15000 });
    expect(Buffer.from(stored[0]).toString('latin1')).toContain('ECG');
  });

  it('puts signature-only PDFs into one anonymous ECG study and auto-analyses', async () => {
    withPermissions(['studies.upload']);
    const onAnalyse = jest.fn();
    const stored: ArrayBuffer[] = [];
    mockStoreDicomFile.mockImplementation(async (buffer: ArrayBuffer) => {
      stored.push(buffer);
    });
    const pdfA = syntheticValidEcgPdf();
    const pdfB = syntheticValidEcgPdf({
      extraText: [{ text: 'batch-b', x: 40, y: 12 }],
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
        files: [new File([pdfA], 'IM0001', { type: '' }), new File([pdfB], 'IM0002', { type: '' })],
      },
    });
    await waitFor(() => expect(onAnalyse).toHaveBeenCalledTimes(1), { timeout: 20000 });
    expect(stored).toHaveLength(2);
    const uid = onAnalyse.mock.calls[0][0];
    stored.forEach(buffer => {
      const text = Buffer.from(buffer).toString('latin1');
      expect(text).toContain(uid);
      expect(text).toContain('ECG');
      expect(text).not.toContain('batch-b');
    });
  });

  it('anonymizes DICOM files before upload by default', async () => {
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
    expect((screen.getByTestId('upload-anonymize') as HTMLInputElement).checked).toBe(true);
    fireEvent.change(screen.getByTestId('upload-files-input'), {
      target: { files: [new File([Buffer.from(FAKE_PHI, 'base64')], 'IM0001')] },
    });
    await waitFor(() => expect(onAnalyse).toHaveBeenCalledTimes(1));
    const text = Buffer.from(stored[0]).toString('latin1');
    expect(text).not.toContain('FAKE^PATIENT');
    expect(text).not.toContain('FAKE123');
    expect(text).not.toContain('1.2.3.100');
    const { dict } = dcmjs.data.DicomMessage.readFile(stored[0]);
    expect(dcmjs.data.DicomMetaDictionary.naturalizeDataset(dict).StudyInstanceUID).toBe(
      onAnalyse.mock.calls[0][0]
    );
  });

  it('uses the exam type the user chose, for images and DICOM files', async () => {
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
    const select = screen.getByTestId('upload-exam-type') as HTMLSelectElement;
    expect(select.value).toBe('auto');
    fireEvent.change(select, { target: { value: 'XA' } });
    // A grey image would be detected as DX: the choice wins.
    fireEvent.change(screen.getByTestId('upload-files-input'), {
      target: { files: [new File(['x'], 'IMG_0001.png', { type: 'image/png' })] },
    });
    await waitFor(() => expect(onAnalyse).toHaveBeenCalledTimes(1));
    const image = dcmjs.data.DicomMessage.readFile(stored[0]);
    expect(dcmjs.data.DicomMetaDictionary.naturalizeDataset(image.dict).Modality).toBe('XA');
    expect(screen.getByTestId('upload-detected-modality').textContent).toContain(
      'Angiography (XA) (chosen)'
    );

    // The ultrasound DICOM file becomes XA too, anonymized or not.
    fireEvent.click(screen.getByText('Upload more'));
    fireEvent.change(screen.getByTestId('upload-exam-type'), { target: { value: 'DX' } });
    fireEvent.click(screen.getByTestId('upload-anonymize'));
    fireEvent.change(screen.getByTestId('upload-files-input'), {
      target: { files: [new File([Buffer.from(FAKE_PHI, 'base64')], 'IM0001')] },
    });
    await waitFor(() => expect(onAnalyse).toHaveBeenCalledTimes(2));
    const dicom = dcmjs.data.DicomMetaDictionary.naturalizeDataset(
      dcmjs.data.DicomMessage.readFile(stored[1]).dict
    );
    expect(dicom.Modality).toBe('DX');
    expect(dicom.PatientID).toBe('FAKE123'); // not anonymized: only the type changed
    expect(screen.getByTestId('upload-detected-modality').textContent).toContain('X-ray (DX)');
  });
});

// Synthetic ultrasound file with made-up identifiers (see anonymizeDicom.test.ts).
const FAKE_PHI =
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABESUNNAgAAAFVMBACqAAAAAgABAE9CAAACAAAAAAECAAIAVUkcADEuMi44NDAuMTAwMDguNS4xLjQuMS4xLjYuMQACAAMAVUkMADEuMi4zLjEwMC4zAAIAEABVSRQAMS4yLjg0MC4xMDAwOC4xLjIuMQACABIAVUkcADEuMi44MjYuMC4xLjM2ODAwNDMuOC40OTguMQACABMAU0gOAFBZRElDT00gMi40LjIgAgAWAEFFBgBGQUtFQUUIABYAVUkcADEuMi44NDAuMTAwMDguNS4xLjQuMS4xLjYuMQAIABgAVUkMADEuMi4zLjEwMC4zAAgAIABEQQgAMjAyNjAxMTUIAFAAU0gGAEFDQzk5OQgAYABDUwIAVVMIAIAATE8OAEZBS0UgSE9TUElUQUwgCACQAFBODABGQUtFXkRPQ1RPUiAIAHAQUE4OAEZBS0VeT1BFUkFUT1IgCABAEVNRAABAAAAA/v8A4DgAAAAIAFARVUkcADEuMi44NDAuMTAwMDguNS4xLjQuMS4xLjYuMQAIAFURVUkMADEuMi4zLjEwMC40AAkAEABMTwoARkFLRVZFTkRPUgkAARBMTwwARkFLRSBTRUNSRVQgEAAQAFBODABGQUtFXlBBVElFTlQQACAATE8IAEZBS0UxMjMgEAAwAERBCAAxOTUwMDEwMRAAQABDUwIARiAQABAQQVMEADA3NlkgAA0AVUkKADEuMi4zLjEwMAAgAA4AVUkMADEuMi4zLjEwMC4yACAAEABTSAIAUzEgAFIAVUkMADEuMi4zLjEwMC45ACgAAgBVUwIAAQAoAAQAQ1MMAE1PTk9DSFJPTUUyICgAEABVUwIAAgAoABEAVVMCAAIAKAAAAVVTAgAIACgAAQFVUwIACAAoAAIBVVMCAAcAKAADAVVTAgAAAEAAMKdTUQAAGgAAAP7/AOASAAAAQAAjoVBOCgBGQUtFXk5VUlNF4H8QAE9CAAAEAAAAAQIDBA==';

describe('cancelling an upload', () => {
  const images = (...names: string[]) =>
    names.map(name => new File(['x'], `${name}.png`, { type: 'image/png' }));
  const choose = (files: File[]) =>
    fireEvent.change(screen.getByTestId('upload-files-input'), { target: { files } });
  const Marks = () => (
    <output data-testid="marks">{[...useIncompleteUploads().keys()].join()}</output>
  );
  const marks = () => screen.getByTestId('marks').textContent;
  const never = () => new Promise(() => undefined);

  function mount() {
    withPermissions(['studies.upload']);
    const onUploaded = jest.fn();
    const onAnalyse = jest.fn();
    const ui = render(
      <>
        <Marks />
        <UploadStudiesButton
          appConfig={enabledConfig}
          onUploaded={onUploaded}
          onAnalyse={onAnalyse}
        />
      </>
    );
    fireEvent.click(screen.getByText('Upload studies'));
    return { ...ui, onUploaded, onAnalyse };
  }

  beforeEach(() => {
    mockStoreDicomFile.mockReset();
    localStorage.setItem('sessionToken', 'test');
  });
  afterEach(() => act(() => clearAuthenticatedSession()));

  it('refreshes the list, says the study is incomplete and marks it', async () => {
    mockStoreDicomFile.mockResolvedValueOnce(undefined).mockImplementation(never);
    const { onUploaded, onAnalyse } = mount();
    choose(images('a', 'b'));
    await screen.findByText('1 of 2 files uploaded');
    fireEvent.click(screen.getByText('Cancel'));

    expect(onUploaded).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert').textContent).toContain(
      '1 of 2 files were uploaded. The study is incomplete.'
    );
    expect(screen.queryByText('Analyse with AI')).toBeNull();
    expect(onAnalyse).not.toHaveBeenCalled();
    expect(marks()).toMatch(/^2\.25\.\d+$/);
    expect(mockStoreDicomFile.mock.calls[1][1].signal.aborted).toBe(true);

    fireEvent.click(screen.getByText('Upload more'));
    expect(screen.getByText('Choose files')).toBeTruthy();
  });

  it('before any file is stored it closes, and refreshes for the file on its way', async () => {
    mockStoreDicomFile.mockImplementation(never);
    const { onUploaded } = mount();
    choose(images('a'));
    await waitFor(() => expect(mockStoreDicomFile).toHaveBeenCalled());
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.queryByTestId('upload-cancelled')).toBeNull();
    expect(screen.queryByText('Choose files')).toBeNull();
    expect(onUploaded).toHaveBeenCalledTimes(1);
    expect(marks()).not.toBe('');
  });

  it('leaving the work list during an upload marks the study too', async () => {
    mockStoreDicomFile.mockResolvedValueOnce(undefined).mockImplementation(never);
    const { unmount } = mount();
    choose(images('a', 'b'));
    await screen.findByText('1 of 2 files uploaded');
    unmount();
    render(<Marks />);
    expect(marks()).not.toBe('');
  });

  it('signing out during an upload leaves no mark for the next user', async () => {
    mockStoreDicomFile.mockImplementation(never);
    const { unmount } = mount();
    choose(images('a'));
    await waitFor(() => expect(mockStoreDicomFile).toHaveBeenCalled());
    act(() => clearAuthenticatedSession());
    unmount();
    render(<Marks />);
    expect(marks()).toBe('');
  });

  it('a complete upload marks nothing', async () => {
    mockStoreDicomFile.mockResolvedValue(undefined);
    const { onUploaded, onAnalyse } = mount();
    choose(images('a', 'b'));
    await waitFor(() => expect(onAnalyse).toHaveBeenCalledTimes(1));
    expect(onUploaded).toHaveBeenCalledTimes(1);
    expect(marks()).toBe('');
  });
});
