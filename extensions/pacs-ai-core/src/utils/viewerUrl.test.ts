import {
  installViewerStudyRequestTracking,
  markViewerStudyRetrieved,
  recordViewerStudyRequest,
  routerBasename,
  routerPathname,
  stripPatientIdentifiersFromAddressBar,
  studyInstanceUIDsFromSearch,
  studyOpenPath,
  takeViewerStudyToRetrieve,
  toStudyOpenPath,
  VIEWER_REQUEST_MAX_AGE_MS,
  VIEWER_REQUEST_STORAGE_KEY,
  VIEWER_RETRIEVE_RETRY_WINDOW_MS,
  viewerPathForStudy,
  viewerSearchForStudy,
  withoutPatientIdentifiers,
} from './viewerUrl';

describe('viewer URLs without patient identifiers', () => {
  it('opens a study with its UID and non-identifying filters only', () => {
    const search = viewerSearchForStudy('1.2.3', {
      modalityId: 'MHI_PACS',
      patientId: 'MRN001*',
      patientName: 'DOE^JANE',
      patientBirthDate: '19700101',
      accessionNumber: 'ACC1',
      modalitiesInStudy: 'XA',
      studyDate: '20261127-20261127',
      studyDescription: 'CORO',
    });
    expect(search).toBe('StudyInstanceUIDs=1.2.3&modalitiesInStudy=XA&studyDate=20261127-20261127');
    expect(search).not.toMatch(/patient|MRN001|DOE|ACC1/i);
  });

  it('drops identifying parameters whatever their case and keeps the rest', () => {
    expect(
      withoutPatientIdentifiers(
        '?StudyInstanceUIDs=1.2.3&PatientID=MRN001&patientName=X&mrn=7&modalitiesInStudy=XA&SeriesInstanceUIDs=4.5'
      ).toString()
    ).toBe('StudyInstanceUIDs=1.2.3&modalitiesInStudy=XA&SeriesInstanceUIDs=4.5');
  });

  it('cleans the address bar of an old deep link without navigating', () => {
    window.history.replaceState({ idx: 3 }, '', '/viewer?StudyInstanceUIDs=1.2.3&patientId=MRN001&studyDate=20261127#x');
    expect(stripPatientIdentifiersFromAddressBar()).toBe(true);
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(
      '/viewer?StudyInstanceUIDs=1.2.3&studyDate=20261127#x'
    );
    expect(window.history.state).toEqual({ idx: 3 });
    expect(stripPatientIdentifiersFromAddressBar()).toBe(false);
  });

  it('leaves a clean URL untouched (no re-encoding)', () => {
    window.history.replaceState(null, '', '/viewer?StudyInstanceUIDs=1.2.3,4.5.6');
    expect(stripPatientIdentifiersFromAddressBar()).toBe(false);
    expect(window.location.search).toBe('?StudyInstanceUIDs=1.2.3,4.5.6');
  });
});

describe('the shared "open this study" link', () => {
  const memory = () => {
    const data = new Map<string, string>();
    return {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
    };
  };

  it('goes through /open-study with the study UID and non-identifying filters only', () => {
    expect(studyOpenPath('1.2.3')).toBe('/open-study?StudyInstanceUIDs=1.2.3');
    const path = studyOpenPath(' 1.2.3 ', {
      patientId: 'MRN001',
      patientName: 'DOE^JANE',
      modalitiesInStudy: 'XA',
      studyDate: '20261127',
    });
    expect(path).toBe('/open-study?StudyInstanceUIDs=1.2.3&modalitiesInStudy=XA&studyDate=20261127');
    expect(path).not.toMatch(/MRN001|DOE|patient/i);
  });

  it('builds the viewer page with the same parameters', () => {
    expect(viewerPathForStudy('1.2.3', { modalitiesInStudy: 'US', patientId: 'X' })).toBe(
      '/viewer?StudyInstanceUIDs=1.2.3&modalitiesInStudy=US'
    );
  });

  it('reads every study UID of a query string, as OHIF does, and rejects anything else', () => {
    expect(studyInstanceUIDsFromSearch('?StudyInstanceUIDs=1.2.3,4.5.6')).toEqual(['1.2.3', '4.5.6']);
    expect(
      studyInstanceUIDsFromSearch('StudyInstanceUIDs=1.2.3&StudyInstanceUIDs=7.8&StudyInstanceUIDs=1.2.3')
    ).toEqual(['1.2.3', '7.8']);
    expect(studyInstanceUIDsFromSearch('studyInstanceUIDs=7.8')).toEqual(['7.8']);
    expect(studyInstanceUIDsFromSearch('StudyInstanceUIDs=1.2%26x%3D3')).toBeNull();
    expect(studyInstanceUIDsFromSearch('StudyInstanceUIDs=1.2,x')).toBeNull();
    expect(studyInstanceUIDsFromSearch('patientId=1')).toBeNull();
  });

  it('keeps a multi-study selection in both links', () => {
    expect(studyOpenPath(['1.2', '3.4'])).toBe('/open-study?StudyInstanceUIDs=1.2%2C3.4');
    expect(viewerPathForStudy(['1.2', '3.4'])).toBe('/viewer?StudyInstanceUIDs=1.2%2C3.4');
    expect(toStudyOpenPath('/viewer?StudyInstanceUIDs=1.2&StudyInstanceUIDs=3.4')).toBe(
      '/open-study?StudyInstanceUIDs=1.2%2C3.4'
    );
  });

  it('turns a handoff /viewer return path into the open-study link, without patient keys', () => {
    expect(toStudyOpenPath('/viewer?StudyInstanceUIDs=1.2.3&patientId=MRN1&modalitiesInStudy=XA')).toBe(
      '/open-study?StudyInstanceUIDs=1.2.3&modalitiesInStudy=XA'
    );
    expect(
      toStudyOpenPath(
        '/viewer?StudyInstanceUIDs=1.2.3&initialSeriesInstanceUID=4.5&hangingprotocolId=mpr&PatientName=X'
      )
    ).toBe('/open-study?StudyInstanceUIDs=1.2.3&initialSeriesInstanceUID=4.5&hangingprotocolId=mpr');
    expect(toStudyOpenPath('/viewer?foo=1')).toBe('/viewer?foo=1');
    expect(toStudyOpenPath('/ai-predictions')).toBe('/ai-predictions');
    expect(toStudyOpenPath('/')).toBe('/');
  });

  it('lets the not-found page retry a recent /viewer request once, then never again', () => {
    const storage = memory();
    let t = 1_000_000;
    const now = () => t;
    recordViewerStudyRequest('/ai-predictions', '?StudyInstanceUIDs=9.9', { storage, now });
    expect(takeViewerStudyToRetrieve({ storage, now })).toBeNull();

    recordViewerStudyRequest('/viewer', '?StudyInstanceUIDs=1.2.3', { storage, now });
    t += 5_000;
    expect(takeViewerStudyToRetrieve({ storage, now })).toEqual(['1.2.3']);
    // The open flow sent the viewer back to the same study and it is still missing.
    recordViewerStudyRequest('/viewer', '?StudyInstanceUIDs=1.2.3', { storage, now });
    expect(takeViewerStudyToRetrieve({ storage, now })).toBeNull();
    // Much later the study may be retrieved again.
    t += VIEWER_RETRIEVE_RETRY_WINDOW_MS + 1;
    recordViewerStudyRequest('/viewer', '?StudyInstanceUIDs=1.2.3', { storage, now });
    expect(takeViewerStudyToRetrieve({ storage, now })).toEqual(['1.2.3']);
  });

  it('ignores a stale request and a study /open-study just retrieved', () => {
    const storage = memory();
    let t = 5_000_000;
    const now = () => t;
    recordViewerStudyRequest('/viewer', '?StudyInstanceUIDs=1.2.3', { storage, now });
    t += VIEWER_REQUEST_MAX_AGE_MS + 1;
    expect(takeViewerStudyToRetrieve({ storage, now })).toBeNull();

    markViewerStudyRetrieved(['4.5.6'], { storage, now });
    recordViewerStudyRequest('/viewer', '?StudyInstanceUIDs=4.5.6', { storage, now });
    expect(takeViewerStudyToRetrieve({ storage, now })).toBeNull();
  });

  it('never recovers a study other than the one that failed (another study route came after)', () => {
    const storage = memory();
    const now = () => 9_000_000;
    recordViewerStudyRequest('/viewer', '?StudyInstanceUIDs=1.1', { storage, now });
    recordViewerStudyRequest('/segmentation', '?StudyInstanceUIDs=2.2', { storage, now });
    expect(takeViewerStudyToRetrieve({ storage, now })).toBeNull();
    // Pages without studies leave the record alone.
    recordViewerStudyRequest('/viewer', '?StudyInstanceUIDs=3.3,4.4', { storage, now });
    recordViewerStudyRequest('/notfoundstudy', '', { storage, now });
    recordViewerStudyRequest('/ai-predictions', '', { storage, now });
    expect(takeViewerStudyToRetrieve({ storage, now })).toEqual(['3.3', '4.4']);
  });

  it('reads paths relative to the router basename', () => {
    const win = { config: { routerBasename: '/ohif-viewer/' } } as unknown as Window;
    expect(routerPathname('/ohif-viewer/viewer', win)).toBe('/viewer');
    expect(routerPathname('/ohif-viewer', win)).toBe('/');
    expect(routerPathname('/ohif-viewerX/viewer', win)).toBe('/ohif-viewerX/viewer');
    expect(routerPathname('/viewer', { config: {} } as unknown as Window)).toBe('/viewer');
    // No routerBasename: OHIF falls back to PUBLIC_URL.
    const sub = { config: { routerBasename: null }, PUBLIC_URL: '/pacs/' } as unknown as Window;
    expect(routerBasename(sub)).toBe('/pacs');
    expect(routerPathname('/pacs/viewer', sub)).toBe('/viewer');
    expect(routerBasename({} as Window)).toBe('');
  });

  // The work list will not act on more than this many studies at once
  // (MAX_BULK_STUDY_SELECTION). An open-study or viewer link is the same
  // selection: a longer list is rejected, not truncated into a retrieval.
  const MAX_OPEN_STUDY_SELECTION = 10;
  const studyUids = (count: number) => Array.from({ length: count }, (_, index) => `1.2.840.${index + 1}`);
  const commaQuery = (count: number) => `StudyInstanceUIDs=${studyUids(count).join(',')}`;
  const repeatedQuery = (count: number) => studyUids(count).map(uid => `StudyInstanceUIDs=${uid}`).join('&');

  const builtStudyCount = (path: string): number | null => {
    const query = path.split('?')[1] ?? '';
    const parsed = studyInstanceUIDsFromSearch(query);
    return parsed ? parsed.length : null;
  };

  it('rejects a study list longer than the selection the viewer opens', () => {
    expect(studyInstanceUIDsFromSearch(commaQuery(MAX_OPEN_STUDY_SELECTION))).toEqual(
      studyUids(MAX_OPEN_STUDY_SELECTION)
    );
    expect(studyInstanceUIDsFromSearch(repeatedQuery(MAX_OPEN_STUDY_SELECTION))).toEqual(
      studyUids(MAX_OPEN_STUDY_SELECTION)
    );

    expect(studyInstanceUIDsFromSearch(commaQuery(MAX_OPEN_STUDY_SELECTION + 1))).toBeNull();
    expect(studyInstanceUIDsFromSearch(repeatedQuery(MAX_OPEN_STUDY_SELECTION + 1))).toBeNull();
    expect(
      studyInstanceUIDsFromSearch(
        `studyInstanceUIDs=${studyUids(MAX_OPEN_STUDY_SELECTION + 1).join(',')}`
      )
    ).toBeNull();
    // Duplicates of one study are one study.
    expect(studyInstanceUIDsFromSearch(`StudyInstanceUIDs=${Array(30).fill('1.2.840.1').join(',')}`)).toEqual([
      '1.2.840.1',
    ]);
  });

  it('does not build a study link that carries more studies than that selection', () => {
    const tooMany = studyUids(MAX_OPEN_STUDY_SELECTION + 1);
    for (const build of [studyOpenPath, viewerPathForStudy]) {
      let path: string | undefined;
      try {
        path = build(tooMany);
      } catch {
        path = undefined;
      }
      if (path !== undefined) {
        const count = builtStudyCount(path);
        expect(count === null || count <= MAX_OPEN_STUDY_SELECTION).toBe(true);
      }
    }

    const fromViewer = toStudyOpenPath(`/viewer?${commaQuery(MAX_OPEN_STUDY_SELECTION + 1)}`);
    if (fromViewer.startsWith('/open-study')) {
      const count = builtStudyCount(fromViewer);
      expect(count).not.toBeNull();
      expect(count as number).toBeLessThanOrEqual(MAX_OPEN_STUDY_SELECTION);
    } else {
      expect(studyInstanceUIDsFromSearch(fromViewer.split('?')[1] ?? '')).toBeNull();
    }
  });

  it('does not hand a too-long viewer request to the open-study retrieve', () => {
    const storage = memory();
    const now = () => 2_000_000;
    recordViewerStudyRequest('/viewer', `?${commaQuery(MAX_OPEN_STUDY_SELECTION)}`, { storage, now });
    expect(takeViewerStudyToRetrieve({ storage, now })).toEqual(studyUids(MAX_OPEN_STUDY_SELECTION));

    const longer = memory();
    recordViewerStudyRequest('/viewer', `?${repeatedQuery(MAX_OPEN_STUDY_SELECTION + 1)}`, {
      storage: longer,
      now,
    });
    expect(takeViewerStudyToRetrieve({ storage: longer, now })).toBeNull();
  });

  it('records /viewer requests made through history navigation', () => {
    window.sessionStorage.clear();
    window.history.pushState({}, '', '/');
    installViewerStudyRequestTracking();
    window.history.pushState({}, '', '/viewer?StudyInstanceUIDs=1.2.840.99');
    expect(JSON.parse(window.sessionStorage.getItem(VIEWER_REQUEST_STORAGE_KEY) || '{}').uids).toEqual([
      '1.2.840.99',
    ]);
    window.history.pushState({}, '', '/');
  });
});
