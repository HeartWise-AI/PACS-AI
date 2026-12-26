import React from 'react';
import i18n from 'i18next';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import french from '@pacs-ai/extension-core/src/locales/fr/Common.json';
import KibanaLogsPage from './KibanaLogs';
import ecsRepository from '@pacs-ai/extension-core/src/api/ecsRepository';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key, options) =>
      (options?.defaultValue || key).replace(/\{\{(\w+)\}\}/g, (_, name) => options?.[name] ?? ''),
  }),
}));
jest.mock('react-router', () => ({ useNavigate: () => jest.fn() }));
jest.mock('../../components/TopNavigation', () => () => null);
jest.mock('../../alerts', () => ({ AlertContext: require('react').createContext(jest.fn()) }));
jest.mock('@pacs-ai/extension-core/src/service/userService', () => ({ logoutUser: jest.fn() }));
jest.mock('@pacs-ai/extension-core/src/api/ecsRepository', () => ({
  __esModule: true,
  default: { GetECSLogs: jest.fn() },
}));
jest.mock('@pacs-ai/ui', () => ({
  Button: ({ type, ...props }) => <button {...props} />,
  Input: props => <input {...props} />,
}));
jest.mock('react-dates', () => ({
  DateRangePicker: ({ startDatePlaceholderText, endDatePlaceholderText }) => (
    <div>
      Date range fixture {startDatePlaceholderText} {endDatePlaceholderText}
    </div>
  ),
}));

const getLogs = ecsRepository.GetECSLogs as jest.Mock;
beforeEach(() => {
  getLogs.mockReset();
  localStorage.setItem('tenantId', 'synthetic-workspace');
});

test('shows MedLog event fields including new and legacy run origin without inventing summaries', async () => {
  getLogs.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({
    data: [
      {
        eventType: 'inference-start',
        model: 'Synthetic model',
        runId: 'synthetic-run',
        trigger: 'upload-autorun',
      },
      {
        eventType: 'human-output',
        model: 'Synthetic model',
        resultReference: 'synthetic-result',
        trigger: 'VIEWER_REQUEST',
      },
    ],
  });
  render(<KibanaLogsPage />);
  await screen.findByText('No events to display');
  fireEvent.change(screen.getByLabelText('Log type'), { target: { value: 'medlog_events' } });
  await screen.findByText('upload-autorun');
  expect(screen.getByText('VIEWER_REQUEST')).toBeTruthy();
  expect(screen.getAllByRole('columnheader').map(header => header.textContent)).toEqual([
    'Event Type',
    'Model',
    'Trigger',
    'Run Id',
    'Result Reference',
  ]);
  expect(screen.getByText('synthetic-result')).toBeTruthy();
  expect(screen.getByText('1–2 of 2 events')).toBeTruthy();
  expect(getLogs).toHaveBeenLastCalledWith(
    expect.objectContaining({ index: 'medlog_events', query: 'synthetic-workspace' })
  );
});

test('the times on screen follow a change of language', async () => {
  const { language } = i18n;
  getLogs.mockResolvedValue({ data: [{ event: 'synthetic', timestamp: 1798220000 }] });
  try {
    i18n.language = 'en-US';
    const { rerender } = render(<KibanaLogsPage />);
    await screen.findByText(/^Dec 25, 2026/);
    i18n.language = 'fr';
    rerender(<KibanaLogsPage />);
    expect(screen.getByText(/^25 déc. 2026/)).toBeTruthy();
    expect(getLogs).toHaveBeenCalledTimes(1);
  } finally {
    i18n.language = language;
  }
});

test('resets pagination for a fresh search and keeps export tied to current filters', async () => {
  getLogs.mockResolvedValue({
    data: Array.from({ length: 21 }, (_, index) => ({ event: `synthetic-${index}` })),
  });
  render(<KibanaLogsPage />);
  await screen.findByText('synthetic-0');
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByText('synthetic-20')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Search logs'), { target: { value: 'ExactModel' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByText('synthetic-0');
  expect(getLogs).toHaveBeenLastCalledWith(expect.objectContaining({ query: 'ExactModel' }));
  expect(screen.getByRole('button', { name: 'Previous' }).hasAttribute('disabled')).toBe(true);
});

test('renders a retry state on failure and ignores a stale request after changing index', async () => {
  let resolveFirst;
  getLogs.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        resolveFirst = resolve;
      })
  );
  getLogs.mockRejectedValueOnce({ message: 'Synthetic failure' });
  getLogs.mockResolvedValueOnce({ data: [{ event: 'recovered' }] });
  render(<KibanaLogsPage />);
  fireEvent.change(screen.getByLabelText('Log type'), { target: { value: 'medlog_events' } });
  await screen.findByRole('alert');
  await act(async () => {
    resolveFirst({ data: [{ event: 'stale' }] });
  });
  expect(screen.queryByText('stale')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByText('recovered');
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});

test('export downloads current filters without also submitting a search', async () => {
  getLogs.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce('event\nsynthetic');
  window.URL.createObjectURL = jest.fn(() => 'blob:synthetic');
  window.URL.revokeObjectURL = jest.fn();
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  render(<KibanaLogsPage />);
  await screen.findByText('No events to display');
  fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
  await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
  expect(getLogs).toHaveBeenCalledTimes(2);
  expect(getLogs).toHaveBeenLastCalledWith(
    expect.objectContaining({ query: 'synthetic-workspace', export: true })
  );
  click.mockRestore();
});

test('clearing a search term automatically restores workspace events', async () => {
  getLogs.mockResolvedValue({ data: [] });
  render(<KibanaLogsPage />);
  await screen.findByText('No events to display');
  const search = screen.getByLabelText('Search logs');
  fireEvent.change(search, { target: { value: 'SyntheticModel' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByText('No events to display');
  fireEvent.change(search, { target: { value: '' } });
  await waitFor(() => expect(getLogs).toHaveBeenCalledTimes(3), { timeout: 2000 });
  expect(getLogs).toHaveBeenLastCalledWith(
    expect.objectContaining({ query: 'synthetic-workspace' })
  );
});

test('clearing a search cannot restore the previous log type after a switch', async () => {
  getLogs.mockResolvedValue({ data: [] });
  render(<KibanaLogsPage />);
  await screen.findByText('No events to display');
  jest.useFakeTimers();
  try {
    const search = screen.getByLabelText('Search logs');
    fireEvent.change(search, { target: { value: 'SyntheticModel' } });
    fireEvent.change(search, { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Log type'), { target: { value: 'medlog_events' } });
    await act(async () => {
      jest.advanceTimersByTime(1100);
    });
    expect(getLogs).toHaveBeenLastCalledWith(
      expect.objectContaining({ index: 'medlog_events', query: 'synthetic-workspace' })
    );
  } finally {
    jest.useRealTimers();
  }
});

test('the date fields have a placeholder of the language of the viewer', async () => {
  getLogs.mockResolvedValue({ data: [] });
  render(<KibanaLogsPage />);
  expect(await screen.findByText(/Date range fixture Start Date End Date/)).toBeTruthy();
  expect(french.StartDatePlaceholder).toBe('JJ/MM/AAAA');
  expect(french.EndDatePlaceholder).toBe('JJ/MM/AAAA');
});
