/**
 * The built viewer with an invented API, for browser checks without a backend.
 *
 *   node server.mjs <dist folder> [port]
 *
 * Every patient, number and result is made up here ("Test A", 9990001...). There is
 * no way out to a real API: the address built into the viewer is replaced by this
 * server's, and the pages may connect to this server only (Content-Security-Policy).
 * An unknown /api path gets an empty 200 and a line in the log ("unmocked GET /api/...").
 *
 * The scenario is the session token, so that tests can run side by side:
 *   mock-25          25 studies, an OWNER (bulk selection, upload, admin pages)
 *   mock-25-user     the same, a USER without any extra permission
 * Anything after a + keeps two tests of one scenario apart: mock-25+banner.
 *
 * studyListV2 is on for a browser with the cookie mock-v2=1 (/__mock/open?token=mock-25&v2=1).
 * Its results (POST .../worklist/headlines) follow the scenario:
 *   +headlines-404, +headlines-403, +headlines-500   the route answers with that status
 *   +headlines-slow      after 4 s
 *   +headlines-partly    study 1 is missing, study 2 is null, study 3 is not as agreed
 *   +notread-<n>        studies 1 and 2 are not read by the first n requests that name them;
 *                       notRead then names every study without an answer, as the server does
 *   +notread-later      study 1 is read the first time only
 *   +newer-failed, +newer-partly, +newer-running   run 3 of study 1 failed, failed for one
 *                       model or runs, and its (other) results are those of run 2
 *   +provisional-old, +provisional-none   with +drawing: a result of before for the provisional
 *                       exam, or no answer about it
 *   +unread              the right side of the coronaries was not read: a line, no main result
 *   +drawing             the invented exams of the drawing
 *   +mixed              with +drawing: Hugo has results and no main one, Jules results without
 *                       a line, Louis lines of three runs, Karine a long echo report
 *   +runs-500           the run history cannot be read
 *   +viewer             study 1 opens in the viewer, with two results (viewerExam.mjs)
 *   +notshown           with +viewer: two more models, without a result to show
 * GET /__mock/headlines?token=mock-25 lists the studies of each request so far.
 * POST /__mock/connection?token=mock-25&up=false cuts the live updates of that scenario.
 * With &finished=1 it says that the study has just finished.
 * POST /__mock/event?token=mock-25&study=3 sends a live status update of study 3 to
 * the open pages of that scenario.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { changeLabel, dicomweb, latestResults, models } from './viewerExam.mjs';

const root = path.resolve(process.argv[2] ?? 'dist');
const port = Number(process.argv[3] ?? 4173);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
};

const DESCRIPTIONS = [
  'CORONAROGRAPHIE',
  'ECHOCARDIOGRAPHIE TRANSTHORACIQUE',
  'RADIOGRAPHIE PULMONAIRE',
  'CORONAROGRAPHIE ET ANGIOPLASTIE, EXAMEN INVENTE AVEC UN TITRE TRES LONG',
];
const MODALITIES = ['XA', 'US', 'DX', 'XA\\SR'];
const NOW = '2026-01-15T12:00:00Z';

/** A viewer image keeps only the .gz of a script or style: the plain file is empty. */
async function readServed(file) {
  const body = await readFile(file);
  return body.length ? body : readFile(`${file}.gz`).then(gunzipSync, () => body);
}

const letters = index =>
  (index >= 26 ? letters(Math.floor(index / 26) - 1) : '') + String.fromCharCode(65 + (index % 26));
const studyUID = index => `1.2.3.999.${index + 1}`;
const indexOf = uid => Number(uid.split('.').pop()) - 1;

const study = index => ({
  accessionNumber: `ACC-${9990001 + index}`,
  modalitiesInStudy: MODALITIES[index % 4],
  numberOfStudyRelatedSeries: String(3 + (index % 9)),
  patientBirthDate: '19500101',
  patientId: String(9990001 + index),
  patientName: `Test ${letters(index)}`,
  patientSex: 'O',
  queryRetrieveLevel: 'STUDY',
  referringPhysicianName: '',
  retrieveAETitle: 'MOCK',
  specificCharacterSet: 'ISO_IR 192',
  studyDate: '20260115',
  studyDescription: DESCRIPTIONS[index % 4],
  studyId: String(index + 1),
  studyInstanceUID: studyUID(index),
  studyTime: String(235959 - index).padStart(6, '0'),
});

// The exams of the drawing: [patient, exam, modality, series, day, time, result fr, en, level,
// status, minutes since]. A status is [completed, failed, expected] or a word.
const DRAWING = [
  ['Anne', 'Coronarographie', 'XA', 14, 0, '1202', 'Sténose sévère de l’IVA proximale (~80 %)', 'Severe proximal LAD stenosis (~80%)', 'abnormal', [6, 0, 6], 9],
  ['Bruno', 'Coronarographie', 'XA', 14, 0, '1236', null, null, 'none', 'provisional', 1],
  ['Claire', 'Échocardiographie', 'US', 62, 0, '1140', null, null, 'none', 'running', 2],
  ['David', 'Coronarographie et ICP', 'XA', 31, 0, '1015', 'Occlusion de la CD moyenne', 'Occlusion of the mid RCA', 'abnormal', [4, 0, 4], 48],
  ['Élise', 'Coronarographie', 'XA', 11, 0, '0950', 'Sténose sévère de la circonflexe (~75 %)', 'Severe circumflex stenosis (~75%)', 'abnormal', [6, 1, 7], 60],
  ['Farid', 'ECG 12 dérivations', 'ECG', 1, 0, '0931', 'Occlusion coronarienne aiguë suspectée', 'Acute coronary occlusion suspected', 'abnormal', [4, 0, 4], 65],
  ['Gina', 'Échocardiographie', 'US', 48, 0, '0905', 'FEVG ~58 %, pas d\'anomalie détectée', 'LVEF ~58%, no abnormality detected', 'none', [2, 0, 2], 120],
  ['Hugo', 'Coronarographie', 'XA', 16, 0, '0844', 'Coronaire droite non évaluée, pas de sténose significative à gauche', 'Right coronary not assessed, no significant stenosis on the left', 'none', [7, 0, 7], 180],
  ['Inès', 'Radiographie pulmonaire', 'DX', 2, 0, '0820', null, null, 'none', 'waiting', 185],
  ['Jules', 'Coronarographie', 'XA', 12, 1, '1612', 'Pas de sténose significative', 'No significant stenosis', 'normal', [7, 0, 7], 1200],
  ['Karine', 'Échocardiographie', 'US', 55, 1, '1530', 'FEVG ~34 %, réduite', 'LVEF ~34%, reduced', 'abnormal', [2, 0, 2], 1300],
  ['Louis', 'Coronarographie', 'XA', 9, 1, '1458', 'Sténose sévère du tronc commun (~55 %)', 'Severe left main stenosis (~55%)', 'abnormal', [7, 0, 7], 1320],
];
const drawn = index => DRAWING[index % DRAWING.length];
const minutesAgo = minutes => new Date(Date.now() - minutes * 60000).toISOString();

const drawnStudy = index => {
  const [name, description, modality, series, days, time] = drawn(index);
  return {
    ...study(index),
    patientName: `Exemple, ${name}`,
    studyDescription: description,
    modalitiesInStudy: modality,
    numberOfStudyRelatedSeries: String(series),
    studyDate: minutesAgo(1440 * (days + Math.floor(index / 12) * 2)).slice(0, 10).replaceAll('-', ''),
    studyTime: `${time}00`,
  };
};

function drawnRun(index, runNumber = 3) {
  const kind = drawn(index)[9];
  const minutes = drawn(index)[10];
  const [completed, failed, expected] = Array.isArray(kind)
    ? kind
    : { provisional: [6, 0, 6], running: [1, 0, 2], waiting: [0, 0, 0] }[kind];
  const running = kind === 'running' ? 1 : 0;
  return {
    ...run(0, runNumber),
    runId: `run-${index}-${runNumber}`,
    studyInstanceUID: studyUID(index),
    expectedModels: expected,
    completedModels: completed,
    failedModels: failed,
    runningModels: running,
    activeModels: running,
    phase: kind === 'waiting' ? null : running ? 'PROCESSING' : 'TERMINAL',
    outcome: running || kind === 'waiting' ? null : failed ? 'PARTIAL_SUCCESS' : 'SUCCESS',
    completedAt: running ? null : minutesAgo(minutes + 1440 * (3 - runNumber)),
    updatedAt: minutesAgo(minutes),
    // An exam that waits has no run yet.
    ...(kind === 'waiting'
      ? { runId: null, runNumber: null, trigger: null, version: null, startedAt: null, completedAt: null }
      : {}),
    ...(kind === 'provisional'
      ? { examCoverage: { kind: 'partial', seriesRead: 8, seriesAnnounced: 14 } }
      : {}),
  };
}

const LINES = [
  ['Coronaires', 'Coronary arteries', null, null, 'none', 'DeepCORO-JEPA', '2.2.14'],
  ['Score SYNTAX', 'SYNTAX score', 'Inférieur à 23, score estimé : 12,3', 'Below 23, estimated score: 12.3', 'none', 'DeepCORO-SYNTAX', '6.2.0'],
  ['Occlusion chronique', 'Chronic occlusion', 'Non détectée', 'Not detected', 'none', 'DeepCORO-CTO', '2.0.5'],
  ['Dissection spontanée', 'Spontaneous dissection', 'Non détectée', 'Not detected', 'none', 'DeepCORO-SCAD', '1.1.0'],
  ['Ventricule gauche', 'Left ventricle', 'FEVG ~57 %', 'LVEF ~57%', 'none', 'CathEF-CLIP', '1.0.7'],
  ['Ventricule droit', 'Right ventricle', 'Pas d\'anomalie détectée', 'No abnormality detected', 'normal', 'DeepRV-CLIP', '1.0.6'],
];
const linesOf = (index, runNumber, headline, level) =>
  LINES.map(([topicFr, topicEn, fr, en, ownLevel, modelName, modelVersion], model) => ({
    topic: { fr: topicFr, en: topicEn },
    text: model ? { fr, en } : headline,
    level: model ? ownLevel : level,
    modelName,
    modelVersion,
    runId: `run-${index}-${runNumber}`,
    executionId: `run-${index}-${runNumber}-${model}`,
  }));

// A long echo report as its models give it: the organ with each line, in no order.
const ECHO_LINES = [
  ['Ventricule gauche', 'Left ventricle', 'FEVG ~34 %, réduite', 'LVEF ~34%, reduced', 1],
  ['Valve aortique', 'Aortic valve', 'Vmax 1,6 m/s', 'Vmax 1.6 m/s'],
  ['Valve mitrale', 'Mitral valve', 'Pas de sténose signalée', 'No stenosis flagged'],
  ['Ventricule gauche', 'Left ventricle', 'Diamètre télédiastolique 58 mm', 'End-diastolic diameter 58 mm'],
  ['Valve tricuspide', 'Tricuspid valve', 'Pas de sténose signalée', 'No stenosis flagged'],
  ['Valve mitrale', 'Mitral valve', 'Insuffisance modérée', 'Moderate regurgitation', 1],
  ['Oreillette gauche', 'Left atrium', 'Dilatée', 'Dilated', 1],
  ['Valve aortique', 'Aortic valve', 'Gradient moyen 6 mmHg', 'Mean gradient 6 mmHg'],
  ['Ventricule droit', 'Right ventricle', 'TAPSE 19 mm', 'TAPSE 19 mm'],
  ['Ventricule gauche', 'Left ventricle', 'Septum 10 mm', 'Septum 10 mm'],
  ['Valve tricuspide', 'Tricuspid valve', 'Vmax 2,4 m/s', 'Vmax 2.4 m/s'],
  ['Oreillette gauche', 'Left atrium', 'Volume indexé 44 mL/m²', 'Indexed volume 44 mL/m²'],
  ['Aorte', 'Aorta', 'Racine 34 mm', 'Root 34 mm'],
];

/** What the server gives for the exams of +mixed; undefined for the others. */
function mixedStudy(index, headline, level) {
  const name = drawn(index)[0];
  const lines = linesOf(index, 3, headline, level);
  const none = { headline: null, level: 'none', provisional: false, modelName: '', lines: [] };
  switch (name) {
    case 'Hugo':
      return { ...none, lines: lines.slice(1, 3) };
    case 'Jules':
      return none;
    case 'Louis':
      return {
        ...none,
        headline,
        level,
        modelName: 'DeepCORO-JEPA',
        lines: lines.map((line, model) => {
          const runId = `run-${index}-${[3, 3, 2, 1, 1, 2][model]}`;
          return { ...line, runId, executionId: `${runId}-${model}` };
        }),
      };
    case 'Karine':
      return {
        ...none,
        headline,
        level,
        modelName: 'PanEcho',
        lines: ECHO_LINES.map(([topicFr, topicEn, fr, en, abnormal], line) => ({
          ...lines[0],
          topic: { fr: topicFr, en: topicEn },
          text: { fr, en },
          level: abnormal ? 'abnormal' : 'none',
          modelName: line % 3 ? 'PanEcho' : 'EchoAlign',
          modelVersion: line % 3 ? '1.3.3' : '0.1.13',
        })),
      };
    default:
      return undefined;
  }
}

// Another one for each search, as Orthanc gives them.
let queries = 0;
const headlineRequests = new Map();

/** The answer of the route for the main results: { status, data, wait }. */
function headlines(body, token) {
  const uids = JSON.parse(body).studyInstanceUIDs;
  headlineRequests.set(token, [...(headlineRequests.get(token) ?? []), uids]);
  const again = headlineRequests.get(token).length > 1 && uids.length < 5;
  const status = Number(/headlines-(\d+)/.exec(token)?.[1] ?? 200);
  if (status !== 200) {
    return { status, wait: 0 };
  }
  const studies = uids.map(uid => {
    const index = indexOf(uid);
    if (/drawing/.test(token)) {
      const [, , , , , , fr, en, level, kind] = drawn(index);
      const headline = fr && { fr, en };
      if (kind === 'provisional' && /provisional-none/.test(token)) {
        return [uid, null];
      }
      if (kind === 'provisional' && /provisional-old/.test(token)) {
        const old = { fr: 'Pas de sténose significative', en: 'No significant stenosis' };
        return [uid, { headline: old, level: 'normal', provisional: false, modelName: 'DeepCORO-JEPA', lines: linesOf(index, 2, old, 'normal') }];
      }
      if (kind === 'provisional') {
        return [uid, { headline: null, level: 'none', provisional: true, modelName: '', lines: [] }];
      }
      const mixed = /mixed/.test(token) && mixedStudy(index, headline, level);
      if (mixed) {
        return [uid, mixed];
      }
      return [uid, headline && { headline, level, provisional: false, modelName: 'DeepCORO-JEPA', lines: linesOf(index, 3, headline, level) }];
    }
    if (/unread/.test(token)) {
      const lines = linesOf(index, 3, { fr: 'Côté droit non lu', en: 'Right side not read' }, 'none');
      return [uid, { headline: null, level: 'none', provisional: false, modelName: '', lines }];
    }
    const newer = index === 0 && newerRun(token);
    const level = index % 4 === 1 ? 'normal' : 'abnormal';
    const headline = again
      ? { fr: `Nouveau résultat ${index + 1}`, en: `New result ${index + 1}` }
      : { fr: `Résultat inventé ${index + 1}`, en: `Invented result ${index + 1}` };
    return [uid, index % 4 === 2 && !again ? null : { headline, level, provisional: false, modelName: 'Invented model 1', lines: linesOf(index, 3, headline, level).map((line, model) => (newer && (newer !== 'partly' || !model) ? { ...line, runId: 'run-0-2', executionId: `run-0-2-${model}` } : line)) }];
  });
  if (/notread/.test(token)) {
    const asked = uid => headlineRequests.get(token).filter(request => request.includes(uid)).length;
    const times = Number(/notread-(\d+)/.exec(token)?.[1] ?? 0);
    const left = uid =>
      times ? indexOf(uid) < 2 && asked(uid) <= times : indexOf(uid) === 0 && asked(uid) > 1;
    const read = Object.fromEntries(studies.filter(([uid, study]) => study && !left(uid)));
    const notRead = uids.some(left) ? uids.filter(uid => !(uid in read)) : [];
    return { status, data: { studies: read, notRead }, wait: 0 };
  }
  if (/headlines-partly/.test(token)) {
    const of = Object.fromEntries(studies);
    delete of[studyUID(0)];
    of[studyUID(1)] = null;
    of[studyUID(2)] = { headline: 12, lines: [{ topic: 'x' }, null], level: 'terrible' };
    return { status, data: { studies: of }, wait: 0 };
  }
  return { status, data: { studies: Object.fromEntries(studies.filter(([, study]) => study)), notRead: [] }, wait: /slow/.test(token) ? 4000 : 0 };
}

/** Finished with success, with a failure, running, or never run. */
function run(index, runNumber = 1, version = 1) {
  const kind = index % 4;
  const counts = {
    expectedModels: 8,
    pendingModels: 0,
    queuedModels: 0,
    runningModels: kind === 2 ? 3 : 0,
    completedModels: [8, 7, 5, 8][kind],
    failedModels: kind === 1 ? 1 : 0,
    skippedModels: 0,
    cancelledModels: 0,
    activeModels: kind === 2 ? 3 : 0,
  };
  return {
    ...counts,
    runId: `run-${index}-${runNumber}`,
    studyInstanceUID: studyUID(index),
    runNumber,
    trigger: 'AUTO',
    phase: kind === 2 ? 'PROCESSING' : 'TERMINAL',
    outcome: ['SUCCESS', 'PARTIAL_SUCCESS', null, 'SUCCESS'][kind],
    attentionRequired: kind === 1,
    attentionReasons: kind === 1 ? [{ code: 'DISPATCH_FAILED' }] : [],
    version,
    startedAt: NOW,
    completedAt: kind === 2 ? null : NOW,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

const status = index => ({
  ...run(index),
  ingestionStatus: 'RETRIEVED',
  retrievalState: null,
  retrievalError: null,
});

const drawnRunDetail = (index, runNumber) => {
  // The run route says the coverage on the executions, not on the run.
  const { examCoverage, ...facts } = drawnRun(index, runNumber);
  return {
    ...facts,
    executions: LINES.concat(facts.failedModels ? [['', '', '', '', '', 'DeepCORO-MACE', '1.0.2']] : [])
      .slice(0, facts.expectedModels)
      .map(([, , , , , modelName, modelVersion], model) => ({
        ...runDetail(0, runNumber).executions[0],
        executionId: `run-${index}-${runNumber}-${model}`,
        modelName,
        modelVersion,
        status: model < LINES.length ? 'completed' : 'failed',
        completedAt: facts.completedAt,
        ...(examCoverage ? { examCoverage } : {}),
      })),
  };
};

const runDetail = (index, runNumber) => ({
  ...run(index, runNumber),
  executions: Array.from({ length: 8 }, (_, model) => ({
    executionId: `run-${index}-${runNumber}-${model}`,
    modelName: `Invented model ${model + 1}`,
    modelVersion: '1.0.0',
    modality: MODALITIES[index % 4],
    status:
      index % 4 === 1 && model === 7 ? 'failed' : index % 4 === 2 && model > 4 ? 'running' : 'completed',
    errorMessage: index % 4 === 1 && model === 7 ? 'Invented failure' : null,
    skipReason: null,
    startedAt: NOW,
    completedAt: index % 4 === 2 && model > 4 ? null : NOW,
    updatedAt: NOW,
  })),
  cancellable: false,
});

const newerRun = token => /newer-(failed|partly|running)/.exec(token)?.[1];
/** Run 3 of study 1 in these scenarios, with its executions when it has them. */
function withNewerRun(facts, token) {
  const kind = facts.runId === 'run-0-3' && newerRun(token);
  if (!kind) {
    return facts;
  }
  const failed = { failed: 8, partly: 1, running: 0 }[kind];
  const running = kind === 'running' ? 8 : 0;
  return {
    ...facts,
    completedModels: 8 - failed - running,
    failedModels: failed,
    runningModels: running,
    activeModels: running,
    phase: running ? 'PROCESSING' : 'TERMINAL',
    outcome: { failed: 'FAILED', partly: 'PARTIAL_SUCCESS', running: null }[kind],
    completedAt: running ? null : NOW,
    ...(facts.executions && {
      executions: facts.executions.map((execution, model) => ({
        ...execution,
        status: running ? 'running' : model < failed ? 'failed' : 'completed',
      })),
    }),
  };
}

const streams = new Set();
const cutOff = new Set();
const seen = new Set();
let version = 1;

function api(method, url, token) {
  const [, count = '25', role] = /^mock-(\d+)(?:-(user))?(?:\+.*)?$/.exec(token) ?? [];
  const route = url.pathname.replace(/^\/api/, '');
  const user = {
    id: 'mock-user',
    email: 'test@example.invalid',
    firstName: 'Test',
    lastName: 'Utilisateur',
    name: 'Test Utilisateur',
    role: role ? 'USER' : 'OWNER',
    status: 'ACTIVE',
    tenantId: 'mock-tenant',
    isConsentSigned: true,
    isEmailVerified: true,
  };
  const page = extra => ({ limit: 25, offset: 0, hasMore: false, ...extra });
  const runs = /^\/v1\/inference\/worklist\/studies\/([^/]+)\/runs$/.exec(route);
  if (runs) {
    const index = indexOf(decodeURIComponent(runs[1]));
    const detail = /drawing/.test(token) ? drawnRunDetail : runDetail;
    return page({ runs: [3, 2, 1].map(number => withNewerRun(detail(index, number), token)) });
  }
  const results = /^\/v1\/inference\/worklist\/studies\/([^/]+)\/latest-results$/.exec(route);
  if (results && /viewer/.test(token)) {
    return latestResults(results[1], token);
  }
  switch (route) {
    case '/v1/user/me':
      return user;
    case '/v1/user/me/access':
      return { role: user.role, permissions: [], allModels: true, modelIds: [], customRole: null };
    case '/v1/user/metadata':
      return { userId: user.id, metadata: { tutorialProgressStep: 99 } };
    case '/v1/user/policies/status':
      return { acceptanceRequired: false };
    case '/v1/tenant':
      return { id: 'mock-tenant', name: 'Hôpital inventé', onboardingEnableConsent: false };
    case '/':
      return { version: 'mock' };
    case '/v1/inference/model/proxy/available':
      return /viewer/.test(token) ? models(token) : [];
    case '/v1/orthanc/modalities/list':
      return { modalities: { MOCKPACS: {} } };
    case '/v1/orthanc/modality/studies':
      return { queryId: `mock-query-${++queries}`, studies: Array.from({ length: Number(count) }, (_, i) => (/drawing/.test(token) ? drawnStudy : study)(i)) };
    case '/v1/inference/worklist/status':
      return page({ studies: url.searchParams.getAll('studyInstanceUID').map(uid => ({ ...status(indexOf(uid)), ...(newerRun(token) && uid === studyUID(0) ? withNewerRun(run(0, 3), token) : {}), ...(/drawing/.test(token) ? drawnRun(indexOf(uid)) : {}) })) });
    case '/v1/user/viewer-tour':
      return { userId: user.id, viewerTourCompletedAt: 1 };
    case '/v1/uploads':
      return [];
    default:
      if (!seen.has(`${method} ${route}`)) {
        seen.add(`${method} ${route}`);
        console.log(`unmocked ${method} /api${route}`);
      }
      return undefined;
  }
}

// The API address of the build, in env-config.js and in the scripts themselves.
const builtAPI = /APP_PUBLIC_API_URL: "([^"]+)"/.exec(
  (await readServed(path.join(root, 'env-config.js'))).toString()
)?.[1];
if (!builtAPI?.startsWith('http')) {
  throw new Error('No absolute APP_PUBLIC_API_URL in env-config.js: not a build made for this server.');
}
const PAGE = {
  'content-type': TYPES['.html'],
  'content-security-policy': "connect-src 'self' blob: data:",
};
const replaceAPI = (body, host) => body.toString().replaceAll(builtAPI, `http://${host}/api`);

createServer(async (request, response) => {
  const url = new URL(request.url, 'http://mock');
  const token = (request.headers.authorization ?? '').replace(/^Bearer /, '');
  const json = (body, code = 200) => {
    response.writeHead(code, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  };
  if (url.pathname === '/__mock/headlines') {
    return json(headlineRequests.get(url.searchParams.get('token')) ?? []);
  }
  if (url.pathname === '/__mock/event') {
    const index = Number(url.searchParams.get('study') ?? 0);
    const finished = url.searchParams.get('finished')
      ? { ...run(0), runId: `run-${index}-3`, runNumber: 3, studyInstanceUID: studyUID(index) }
      : run(index, 1);
    const event = { type: 'study_status.updated', ...finished, version: ++version, notify: false };
    for (const stream of streams) {
      if (stream.token === url.searchParams.get('token')) {
        stream.response.write(`event: study_status.updated\ndata: ${JSON.stringify(event)}\n\n`);
      }
    }
    return json({ success: true });
  }
  if (url.pathname === '/__mock/connection') {
    const scenario = url.searchParams.get('token');
    cutOff[url.searchParams.get('up') === 'false' ? 'add' : 'delete'](scenario);
    if (cutOff.has(scenario)) {
      [...streams].filter(stream => stream.token === scenario).forEach(stream => stream.response.end());
    }
    return json({ success: true });
  }
  if (url.pathname === '/api/v1/inference/worklist/events' && cutOff.has(token)) {
    return json({ success: false }, 503);
  }
  if (url.pathname === '/api/v1/inference/worklist/events') {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    response.write(': open\n\n');
    const stream = { token, response };
    streams.add(stream);
    request.on('close', () => streams.delete(stream));
    return undefined;
  }
  if (url.pathname === '/__mock/open') {
    // Signs this browser in to a scenario: /__mock/open?token=mock-100&lng=en-US
    const entries = {
      sessionToken: url.searchParams.get('token') ?? 'mock-25',
      tenantId: 'mock-tenant',
      i18nextLng: url.searchParams.get('lng') ?? 'fr',
    };
    response.writeHead(200, {
      ...PAGE,
      'set-cookie': `mock-v2=${url.searchParams.get('v2') ? 1 : 0}; path=/`,
    });
    return response.end(
      `<script>Object.entries(${JSON.stringify(entries).replaceAll('<', '\\u003c')}).forEach(e => localStorage.setItem(...e)); location.replace('/')</script>`
    );
  }
  if (url.pathname === '/api/v1/inference/worklist/headlines') {
    let body = '';
    for await (const part of request) {
      body += part;
    }
    const { status: code, data, wait } = headlines(body, token);
    await new Promise(done => setTimeout(done, wait));
    return json({ success: code === 200, message: 'mock', data: data ?? null }, code);
  }
  if (/viewer/.test(token) && /\/dicom-web\//.test(`${url.pathname}/`)) {
    const [type, body] = dicomweb(url.pathname);
    response.writeHead(200, { 'content-type': type });
    return response.end(body);
  }
  const label = /\/jobs\/([^/]+)\/labels(?:\/([^/]+))?$/.exec(url.pathname);
  if (label && request.method !== 'GET') {
    let body = '';
    for await (const part of request) {
      body += part;
    }
    const name = JSON.parse(body || '{}').label ?? url.searchParams.get('label') ?? decodeURIComponent(label[2] ?? '');
    const change = request.method === 'DELETE' ? all => all.filter(item => item !== name) : all => [...all, name];
    return json({ success: true, message: 'mock', data: changeLabel(token, label[1], change) });
  }
  if (url.pathname.startsWith('/api/')) {
    request.resume();
    if (/runs-500/.test(token) && /\/runs$/.test(url.pathname)) {
      return json({ success: false, message: 'mock' }, 500);
    }
    return json({ success: true, message: 'mock', data: api(request.method, url, token) ?? null });
  }
  const file = path.join(root, path.normalize(decodeURIComponent(url.pathname)));
  try {
    if (!file.startsWith(root) || !path.extname(file)) {
      throw new Error('a page of the app');
    }
    const served = await readServed(file);
    let body = file.endsWith('.js') ? replaceAPI(served, request.headers.host) : served;
    if (url.pathname === '/app-config.js' && /mock-v2=1/.test(request.headers.cookie ?? '')) {
      body += '\nwindow.config.studyListV2 = { enabled: true };';
    }
    response.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    return response.end(body);
  } catch {
    if (path.extname(url.pathname)) {
      response.writeHead(404);
      return response.end();
    }
    response.writeHead(200, PAGE);
    return response.end(await readServed(path.join(root, 'index.html')));
  }
}).listen(port, () => console.log(`mock viewer on http://localhost:${port} from ${root}`));
