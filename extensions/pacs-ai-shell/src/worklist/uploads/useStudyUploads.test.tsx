import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { UserRole } from '@pacs-ai/extension-core/src/api/userDTO';
import { normalizeUserAccess } from '@pacs-ai/extension-core/src/access/permissions';
import { useStudyUploads } from './useStudyUploads';

const mockGetUploads = jest.fn();
const mockGetCurrentUser = jest.fn();
const mockUseUserAccess = jest.fn();

jest.mock('@pacs-ai/extension-core/src/hooks/useUserAccess', () => ({
  useUserAccess: () => mockUseUserAccess(),
}));
jest.mock('@pacs-ai/extension-core/src/api/uploadsRepository', () => ({
  __esModule: true,
  default: { GetUploads: () => mockGetUploads() },
}));
jest.mock('@pacs-ai/extension-core/src/api/userRepository', () => ({
  __esModule: true,
  default: { GetCurrentUser: () => mockGetCurrentUser() },
}));

const access = (permissions: string[]) => ({
  access: normalizeUserAccess({ role: UserRole.USER, permissions }),
});

function Probe() {
  const uploads = useStudyUploads();
  return (
    <div data-testid="probe">
      {uploads.available ? 'available' : 'hidden'}|{[...uploads.byStudyUID.keys()].join(',')}|
      {[...uploads.ownStudyUIDs].join(',')}
    </div>
  );
}

const row = (studyInstanceUID: string, id: string) => ({
  studyInstanceUID,
  uploadedBy: { id, name: id },
  uploadedAt: '2026-11-30T12:00:00Z',
  expiresAt: '2026-12-30T12:00:00Z',
  instanceCount: 3,
});

describe('useStudyUploads', () => {
  beforeEach(() => jest.clearAllMocks());

  it('hides the feature when /v1/uploads fails (older gateway)', async () => {
    mockUseUserAccess.mockReturnValue(access(['studies.upload']));
    mockGetUploads.mockRejectedValue({ response: { status: 404 } });
    render(<Probe />);
    await waitFor(() => expect(mockGetUploads).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe('hidden||'));
  });

  it('drops all previous uploads as soon as access is cleared', async () => {
    mockUseUserAccess.mockReturnValue(access([]));
    mockGetUploads.mockResolvedValue([row('1.1', 'me')]);
    const ui = render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toContain('available'));
    mockUseUserAccess.mockReturnValue({ access: null });
    ui.rerender(<Probe />);
    expect(screen.getByTestId('probe').textContent).toBe('hidden||');
  });

  it('lists the caller’s uploads; all of them are their own without uploads.view_all', async () => {
    mockUseUserAccess.mockReturnValue(access([]));
    mockGetUploads.mockResolvedValue([row('1.1', 'me')]);
    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toBe('available|1.1|1.1'));
    expect(mockGetCurrentUser).not.toHaveBeenCalled();
  });

  it('keeps only the caller’s uploads as their own with uploads.view_all', async () => {
    mockUseUserAccess.mockReturnValue(access(['uploads.view_all']));
    mockGetUploads.mockResolvedValue([row('1.1', 'me'), row('2.2', 'someone')]);
    mockGetCurrentUser.mockResolvedValue({ data: { id: 'me' } });
    render(<Probe />);
    await waitFor(() =>
      expect(screen.getByTestId('probe').textContent).toBe('available|1.1,2.2|1.1')
    );
  });
});
