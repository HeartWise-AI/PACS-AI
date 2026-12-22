import React from 'react';
import { render } from '@testing-library/react';
import { useQueryClient, type QueryClient } from 'react-query';
import { clearAuthenticatedSession } from '../utils/authenticatedSession';
import PacsAiAppProviders from './PacsAiAppProviders';

jest.mock('./AlertProvider', () => ({ AlertProvider: ({ children }) => children }));
jest.mock('../inferenceProcessing/InferenceProcessingProvider', () => ({
  __esModule: true,
  default: ({ children }) => children,
}));
jest.mock('../studyProcessing/StudyProcessingProvider', () => ({
  __esModule: true,
  default: ({ children }) => children,
}));
jest.mock('../updateMonitor/FrontendUpdateMonitor', () => ({
  __esModule: true,
  default: () => null,
}));

test('the answers kept for one user are gone when the session is cleared', () => {
  let client: QueryClient;
  const Probe = () => {
    client = useQueryClient();
    return null;
  };
  render(
    <PacsAiAppProviders>
      <Probe />
    </PacsAiAppProviders>
  );
  client.setQueryData(['studyData', 'filter'], { studies: ['synthetic'] });
  clearAuthenticatedSession();
  expect(client.getQueryData(['studyData', 'filter'])).toBeUndefined();
});
