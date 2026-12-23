import React from 'react';
import { render } from '@testing-library/react';
import { StudyProcessingProvider } from '@pacs-ai/extension-core/src/studyProcessing/StudyProcessingProvider';
import { useStudyProcessingRealtime } from './useStudyProcessingRealtime';

/**
 * A minifier writes a function that is used once in the place where it is used: read at
 * every render, it is a new function at every render. The getters do the same here.
 */
const mockConnection = {
  start: jest.fn().mockResolvedValue(undefined),
  reconnect: jest.fn().mockResolvedValue(undefined),
  stop: jest.fn(),
  isActive: jest.fn().mockReturnValue(false),
  subscribe: jest.fn().mockReturnValue(jest.fn()),
};
const mockController = {
  start: jest.fn().mockResolvedValue(undefined),
  stop: jest.fn(),
  isRunning: jest.fn().mockReturnValue(false),
};
const mockRecovery = {
  start: jest.fn(),
  stop: jest.fn(),
  waitForIdle: jest.fn().mockResolvedValue(undefined),
};
const mockCreated = jest.fn();

jest.mock('./sseConnection', () => ({
  get createStudyProcessingSSEConnection() {
    return () => {
      mockCreated('connection');
      return mockConnection;
    };
  },
}));
jest.mock('./sseReconnect', () => ({
  get createStudyProcessingSSEReconnectController() {
    return () => {
      mockCreated('controller');
      return mockController;
    };
  },
}));
jest.mock('./sseRecovery', () => ({
  get createStudyProcessingSSERecovery() {
    return () => {
      mockCreated('recovery');
      return mockRecovery;
    };
  },
}));

const refreshVisibleStudySnapshot = jest.fn();

function Harness() {
  useStudyProcessingRealtime({
    enabled: true,
    authenticatedIdentity: '["tenant-1","user-1"]',
    refreshVisibleStudySnapshot,
  });
  return null;
}

test('a page rendered again keeps its one connection in a minified build', () => {
  const page = () => (
    <StudyProcessingProvider>
      <Harness />
    </StudyProcessingProvider>
  );
  const { rerender, unmount } = render(page());
  rerender(page());
  rerender(page());

  expect(mockCreated.mock.calls).toEqual([['connection'], ['controller'], ['recovery']]);
  expect(mockController.start).toHaveBeenCalledTimes(1);
  expect(mockController.stop).not.toHaveBeenCalled();
  unmount();
  expect(mockController.stop).toHaveBeenCalledTimes(1);
});
