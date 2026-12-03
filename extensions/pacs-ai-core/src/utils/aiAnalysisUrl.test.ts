import { aiAnalysisPath, consumeViewerFlag, urlStudyInstanceUID } from './aiAnalysisUrl';

describe('aiAnalysisUrl', () => {
  it('opens the viewer on the study with both flags', () => {
    expect(aiAnalysisPath('1.2.3')).toBe('/viewer?StudyInstanceUIDs=1.2.3&aiAutoRun=1&aiChat=1');
  });

  it('reads a flag once and removes it from the URL', () => {
    window.history.replaceState(null, '', '/viewer?StudyInstanceUIDs=1.2.3&aiAutoRun=1&aiChat=1');
    expect(urlStudyInstanceUID()).toBe('1.2.3');
    expect(consumeViewerFlag('aiAutoRun')).toBe(true);
    expect(consumeViewerFlag('aiAutoRun')).toBe(false);
    expect(window.location.search).toBe('?StudyInstanceUIDs=1.2.3&aiChat=1');
    expect(consumeViewerFlag('aiChat')).toBe(true);
    expect(window.location.search).toBe('?StudyInstanceUIDs=1.2.3');
  });
});
