/**
 * PACS-AI app config. Selected at build time with APP_CONFIG=config/pacs-ai.js;
 * the build copies it to app-config.js (pacs-ai/build/extend.js).
 *
 * Based on OHIF 3.13.14's locked-down platform/app/public/config/default.js
 * (P3.3). Every value that differs from that file is marked "PACS-AI:" with
 * the reason; the rest is upstream's. The data source reads its base URL from
 * window._env_ (env-config.js, generated at build time by
 * pacs-ai/build/generate-env-config.js).
 */
/** @type {AppTypes.Config} */

window.config = {
  // PACS-AI: our file name.
  name: 'config/pacs-ai.js',
  routerBasename: null,
  // whiteLabeling: {},
  extensions: [],
  // PACS-AI: the PACS-AI viewer mode (modes/pacs-ai) comes first: it serves
  // /viewer. The stock modes still listed in platform/app/pluginConfig.json
  // follow (segmentation, offered by the work list, and the other stock routes).
  modes: ['@pacs-ai/mode-viewer'],
  // PACS-AI: the PACS-AI theme (@pacs-ai/theme: ui-next tokens, chrome and
  // icon colours), the default and only theme. Upstream's opt-in theme module
  // ('@ohif/extension-default.customizationModule.theme') stays out: it adds
  // the Appearance dialog and theme switching, hidden by decision D5.
  customizationService: ['@pacs-ai/theme.customizationModule.pacsAiTheme'],

  // `?customization=` URL loading stays OFF, as in upstream's default:
  // no `customizationUrlPrefixes`.

  // Native ("next") Generic Viewport: off (decision D6), as upstream.
  genericViewports: {
    enabled: false,
  },
  // PACS-AI: OHIF's own study list stays off: the PACS-AI work list is served
  // at `/` by @pacs-ai/extension-shell (routes.customRoutes). With this on,
  // OHIF would register its list at `/` ahead of the custom routes.
  showStudyList: false,
  // some windows systems have issues with more than 3 web workers
  maxNumberOfWebWorkers: 3,
  // PACS-AI: off (decision D3; the data source is our same-origin API proxy).
  showWarningMessageForCrossOrigin: false,
  showCPUFallbackMessage: true,
  showLoadingIndicator: true,
  experimentalStudyBrowserSort: false,
  strictZSpacingForVolumeViewport: true,
  // PACS-AI: off (decision D3).
  groupEnabledModesFirst: false,
  allowMultiSelectExport: false,
  // PACS-AI: cine starts by itself (US and XA autoplay, F15).
  autoPlayCine: true,
  // PACS-AI: runtime rollout controls for study processing. The values below
  // are the defaults in studyProcessing/featureFlags.ts; change them in the
  // deployed app-config.js without rebuilding the bundle.
  studyProcessing: {
    processingUIEnabled: true,
    restSnapshotsEnabled: true,
    runHistoryEnabled: true,
    realtimeSSEEnabled: true,
    studyEventNotificationsEnabled: true,
    manualReprocessingEnabled: true,
    candidatePollingEnabled: true,
    fixturePreviewEnabled: false,
  },
  // PACS-AI: report templates and dot phrases in the chat. Off: needs
  // REPORT_TEMPLATES_ENABLED in api-pacs and REPORT_ELEMENTS_ENABLED in
  // study-service. Change it in the deployed app-config.js, no rebuild needed.
  // aiFields: a template line written by the chat model from the exam's results
  // (needs REPORT_TEMPLATE_AI_FIELDS_ENABLED in api-pacs and TEMPLATE_AI_FIELDS in
  // the chat backend). Off: such a line is neither offered nor shown.
  reportTemplates: { enabled: false, aiFields: false },
  // PACS-AI: procedure phases of an angiogram. On: the viewer asks for the result
  // of every phase (latest-results?phases=all) and shows one line and one tab
  // per phase (Diagnostic, Post-PCI). Off: the diagnostic result only, as before.
  // Needs an api-pacs that answers phases=all; an older one is shown as before.
  // Change it in the deployed app-config.js, no rebuild needed.
  phases: { enabled: false },
  // PACS-AI: in the run list of a result, "Use as best result" (and undo): the run a
  // person chose is the model's result before the automatic rule; and a run's label is
  // edited in place. Needs an api-pacs and a study-service with the best-run routes
  // (study-service migration 20261230_0033). Off: neither is offered; a choice made
  // elsewhere is still marked. Change it in the deployed app-config.js, no rebuild needed.
  runChoice: { enabled: false },
  // PACS-AI: the "Ingestion performance" block of Workspace Settings > Ingestion
  // Jobs: how many exams are retrieved at once and how many transfers run at
  // once, for the whole server. Off: needs an api-pacs with
  // /v1/inference/ingestion/settings and its site_settings table (migration 000034).
  // Change it in the deployed app-config.js, no rebuild needed.
  ingestionSettings: { enabled: false },
  // PACS-AI: PanEcho before 1.3.1 and EchoAlign before 0.1.11 say "(measured + AI)"
  // even when no measurement was read. On: the viewer shows the sources they
  // really had, e.g. "(AI only)". Off until the clinical owner approves it.
  // Display only. Change it in the deployed app-config.js, no rebuild needed.
  echoReport: { rewordEarlierResults: false },
  // PACS-AI: a chat question is sent as a turn that goes on when the connection is
  // cut, its steps and answer come on a WebSocket, and it can be stopped. Off: needs
  // CHAT_STREAMING_ENABLED in api-pacs, a chat service with turns, and the nginx
  // location of .../threads/{id}/stream with the upgrade headers. Change it in the
  // deployed app-config.js, no rebuild needed.
  chat: { streaming: false },
  // PACS-AI: the study list of 2026-12-30: patient and exam on two lines, the main
  // result of each exam, the processing as one label, and a line per model result in
  // an opened study. Off: the study list as before. The results need an api-pacs with
  // /v1/inference/worklist/headlines; with an older one they are left out. Change it
  // in the deployed app-config.js, no rebuild needed.
  studyListV2: { enabled: false },
  maxNumRequests: {
    interaction: 100,
    // PACS-AI: 75 (upstream lowered its default to 5 in 3.13). Our study
    // browser renders every thumbnail with WADO-RS through the API proxy
    // (thumbnailRendering 'wadors') and cardiac studies have up to ~50
    // series. P3.5 measured 5 against 75 on the server (p34-46596c475,
    // median of 3): all 22 thumbnails of an XA study 9.7 s vs 8.4 s,
    // all 24 of an echo study 11.1 s vs 7.3 s; first image not faster. Kept at 75.
    thumbnail: 75,
    // Prefetch number is dependent on the http protocol. For http 2 or
    // above, the number of requests can be go a lot higher.
    prefetch: 25,
  },
  showErrorDetails: 'always', // 'always', 'dev', 'production'
  // `dangerouslyUseDynamicConfig` stays OFF, as in upstream's default.
  // No `multimonitor` layouts, as in upstream's default (3.11.1's default,
  // which this file was copied from, had two; PACS-AI never used them).
  // PACS-AI: our data source.
  defaultDataSourceName: 'dicomweb',
  dataSources: [
    {
      namespace: '@ohif/extension-default.dataSourcesModule.dicomweb',
      // PACS-AI: our data source name (upstream's is 'ohif').
      sourceName: 'dicomweb',
      configuration: {
        friendlyName: 'AWS S3 Static wado server',
        name: 'aws',
        // PACS-AI: Orthanc behind the authenticated API proxy.
        wadoUriRoot: window._env_.APP_PUBLIC_API_URL + '/proxy/orthanc/dicom-web',
        qidoRoot: window._env_.APP_PUBLIC_API_URL + '/proxy/orthanc/dicom-web',
        wadoRoot: window._env_.APP_PUBLIC_API_URL + '/proxy/orthanc/dicom-web',
        qidoSupportsIncludeField: false,
        imageRendering: 'wadors',
        // PACS-AI: thumbnails rendered from the image (WADO-RS) as on 3.11.1;
        // upstream asks the server's /thumbnail with fetch. Not changed until
        // the proxy's rendered thumbnails are checked (P3.5).
        thumbnailRendering: 'wadors',
        enableStudyLazyLoad: true,
        // PACS-AI: Orthanc's QIDO matching (fuzzy on, wildcard off), as on 3.11.1.
        supportsFuzzyMatching: true,
        supportsWildcard: false,
        staticWado: true,
        singlepart: 'bulkdata,video',
        // whether the data source should use retrieveBulkData to grab metadata,
        // and in case of relative path, what would it be relative to, options
        // are in the series level or study level (some servers like series some study)
        bulkDataURI: {
          enabled: true,
          relativeResolution: 'studies',
          transform: url => url.replace('/pixeldata.mp4', '/rendered'),
        },
        omitQuotationForMultipartRequest: true,
        // PACS-AI: STOW-RS through the API proxy. The work list's "Upload
        // studies" button also needs the user's studies.upload permission;
        // the gateway answers 403 without it.
        dicomUploadEnabled: true,
        // No `queryLimit`: it limits OHIF's own study list
        // (useStudyListQuery), which PACS-AI does not use; our work list
        // queries the PACS-AI API.
      },
    },
    // The data sources 3.11.1's default listed besides this one (ohif2,
    // ohif3, local5000, orthanc, dicomwebproxy, dicomjson, dicomlocal) are
    // not enabled, as in upstream's default: nothing in PACS-AI selects them,
    // and dicomjson/dicomwebproxy/dicomlocal load data from `?url=` or local
    // files.
  ],
  httpErrorHandler: error => {
    // This is 429 when rejected from the public idc sandbox too often.
    console.warn(error.status);

    // Could use services manager here to bring up a dialog/modal if needed.
    console.warn('test, navigate to https://ohif.org/');
  },
};
