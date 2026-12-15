import {
  AI_AUTORUN_NONCE_STORAGE_KEY,
  aiAnalysisPath,
  consumeAiAutoRunGrant,
  consumeViewerFlag,
  urlStudyInstanceUID,
} from './aiAnalysisUrl';

describe('aiAnalysisUrl', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  it('opens the viewer on the study with an armed nonce and the chat flag', () => {
    const path = aiAnalysisPath('1.2.3');
    const params = new URLSearchParams(path.split('?')[1]);
    expect(path.startsWith('/viewer?StudyInstanceUIDs=1.2.3&aiAutoRun=')).toBe(true);
    expect(params.get('aiAutoRun')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(params.get('aiChat')).toBe('1');
    expect(JSON.parse(window.sessionStorage.getItem(AI_AUTORUN_NONCE_STORAGE_KEY))).toEqual({
      studyInstanceUID: '1.2.3',
      nonce: params.get('aiAutoRun'),
    });
  });

  it('reads a flag once and removes it from the URL', () => {
    window.history.replaceState(null, '', '/viewer?StudyInstanceUIDs=1.2.3&aiChat=1');
    expect(urlStudyInstanceUID()).toBe('1.2.3');
    expect(consumeViewerFlag('aiChat')).toBe(true);
    expect(consumeViewerFlag('aiChat')).toBe(false);
    expect(window.location.search).toBe('?StudyInstanceUIDs=1.2.3');
  });

  it('grants the armed study once and removes the nonce from the URL', () => {
    const path = aiAnalysisPath('1.2.3');
    window.history.replaceState(null, '', path);
    expect(consumeAiAutoRunGrant()).toBe('1.2.3');
    expect(window.location.search).toBe('?StudyInstanceUIDs=1.2.3&aiChat=1');
    expect(window.sessionStorage.getItem(AI_AUTORUN_NONCE_STORAGE_KEY)).toBeNull();

    window.history.replaceState(null, '', path);
    expect(consumeAiAutoRunGrant()).toBeNull();
  });

  it.each(['1', 'true', '', 'null', 'undefined'])(
    'refuses aiAutoRun=%p without the nonce',
    value => {
      aiAnalysisPath('1.2.3');
      window.history.replaceState(null, '', `/viewer?StudyInstanceUIDs=1.2.3&aiAutoRun=${value}`);
      expect(consumeAiAutoRunGrant()).toBeNull();
      expect(window.location.search).toBe('?StudyInstanceUIDs=1.2.3');
      expect(window.sessionStorage.getItem(AI_AUTORUN_NONCE_STORAGE_KEY)).not.toBeNull();
    }
  );

  it('refuses a link without an armed grant', () => {
    window.history.replaceState(
      null,
      '',
      '/viewer?StudyInstanceUIDs=1.2.3&aiAutoRun=1&aiAutoRun=1'
    );
    expect(consumeAiAutoRunGrant()).toBeNull();
    expect(window.location.search).toBe('?StudyInstanceUIDs=1.2.3');
  });

  it('refuses the nonce on a link for another study', () => {
    const nonce = new URLSearchParams(aiAnalysisPath('1.2.3').split('?')[1]).get('aiAutoRun');
    window.history.replaceState(
      null,
      '',
      `/viewer?StudyInstanceUIDs=4.5.6,1.2.3&aiAutoRun=${nonce}`
    );
    expect(consumeAiAutoRunGrant()).toBeNull();
  });
});
