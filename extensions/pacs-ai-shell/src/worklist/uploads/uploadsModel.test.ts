import { UserRole } from '@pacs-ai/extension-core/src/api/userDTO';
import { normalizeUserAccess } from '@pacs-ai/extension-core/src/access/permissions';
import {
  canUploadStudies,
  classifyUploadFailure,
  daysUntilDeletion,
  isDicomPart10,
  isDicomUploadEnabled,
  normalizeUploads,
  ownUploads,
  uploadChipLabel,
  uploadFailureMessage,
} from './uploadsModel';

const t = (key: string, options?: Record<string, unknown>) =>
  String(options?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_, name) =>
    String(options?.[name])
  );

const NOW = Date.parse('2026-12-02T12:00:00Z');

const upload = (overrides = {}) => ({
  studyInstanceUID: '1.2.3',
  uploadedBy: { id: 'u1', name: 'Test User' },
  uploadedAt: '2026-11-30T12:00:00Z',
  expiresAt: '2026-12-30T12:00:00Z',
  instanceCount: 12,
  ...overrides,
});

const config = (dicomUploadEnabled: unknown) => ({
  defaultDataSourceName: 'dicomweb',
  dataSources: [{ sourceName: 'dicomweb', configuration: { dicomUploadEnabled } }],
});

describe('uploads model', () => {
  it('counts the days left before deletion, rounded up and never negative', () => {
    expect(daysUntilDeletion('2026-12-30T12:00:00Z', NOW)).toBe(28);
    expect(daysUntilDeletion('2026-12-02T13:00:00Z', NOW)).toBe(1);
    expect(daysUntilDeletion('2026-12-03T11:00:00Z', NOW)).toBe(1);
    expect(daysUntilDeletion('2026-12-01T12:00:00Z', NOW)).toBe(0);
    expect(daysUntilDeletion('not a date', NOW)).toBe(0);
  });

  it('builds the chip text with the uploader and the days left', () => {
    expect(uploadChipLabel(t, upload(), NOW)).toBe('Uploaded · Test User · deleted in 28 d');
    expect(uploadChipLabel(t, upload({ uploadedBy: { id: 'u2', name: '' } }), NOW)).toBe(
      'Uploaded · unknown user · deleted in 28 d'
    );
  });

  it('keeps only well-formed uploads', () => {
    expect(
      normalizeUploads([
        upload(),
        { studyInstanceUID: '', expiresAt: '2026-12-30T12:00:00Z' },
        { studyInstanceUID: '9.9', expiresAt: 'nope' },
        null,
      ])
    ).toEqual([upload()]);
    expect(normalizeUploads({ data: [] })).toEqual([]);
  });

  it('keeps the caller’s own uploads when the list holds everyone’s', () => {
    const list = normalizeUploads([
      upload(),
      upload({ studyInstanceUID: '4.5', uploadedBy: { id: 'u2', name: 'B' } }),
    ]);
    expect(ownUploads(list, { viewAll: false, userId: null })).toHaveLength(2);
    expect(ownUploads(list, { viewAll: true, userId: 'u2' }).map(u => u.studyInstanceUID)).toEqual([
      '4.5',
    ]);
    expect(ownUploads(list, { viewAll: true, userId: null })).toEqual([]);
  });

  it('maps 403 and 409 answers to their messages', () => {
    expect(classifyUploadFailure({ response: { status: 403 } })).toBe('forbidden');
    expect(
      classifyUploadFailure({
        response: { status: 409, data: { message: 'This study already exists in PACS-AI' } },
      })
    ).toBe('conflict');
    expect(classifyUploadFailure({ response: { status: 413 } })).toBe('tooLarge');
    expect(classifyUploadFailure({ response: { status: 500 } })).toBe('failed');
    expect(classifyUploadFailure(new Error('Network Error'))).toBe('failed');
    expect(uploadFailureMessage(t, 'forbidden')).toBe(
      'You do not have permission to upload studies.'
    );
    expect(uploadFailureMessage(t, 'conflict')).toBe('This study already exists in PACS-AI.');
  });

  it('reads dicomUploadEnabled from the default data source', () => {
    expect(isDicomUploadEnabled(config(true))).toBe(true);
    expect(isDicomUploadEnabled(config(undefined))).toBe(false);
    expect(isDicomUploadEnabled(config('true'))).toBe(false);
    expect(isDicomUploadEnabled({ dataSources: [] })).toBe(false);
  });

  it('allows uploading only with studies.upload and an upload-enabled data source', () => {
    const user = normalizeUserAccess({ role: UserRole.USER, permissions: [] });
    const uploader = normalizeUserAccess({ role: UserRole.USER, permissions: ['studies.upload'] });
    const admin = normalizeUserAccess({ role: UserRole.ADMIN });
    expect(canUploadStudies(user, config(true))).toBe(false);
    expect(canUploadStudies(uploader, config(true))).toBe(true);
    expect(canUploadStudies(admin, config(true))).toBe(true);
    expect(canUploadStudies(uploader, config(false))).toBe(false);
    expect(canUploadStudies(null, config(true))).toBe(false);
  });

  it('recognizes DICOM Part 10 files by their preamble', () => {
    const dicom = new Uint8Array(200);
    dicom.set([68, 73, 67, 77], 128);
    expect(isDicomPart10(dicom.buffer)).toBe(true);
    expect(isDicomPart10(new Uint8Array(200).buffer)).toBe(false);
    expect(isDicomPart10(new Uint8Array(10).buffer)).toBe(false);
  });
});
