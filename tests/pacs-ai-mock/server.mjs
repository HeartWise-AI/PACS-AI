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
 * POST /__mock/connection?token=mock-25&up=false cuts the live updates of that scenario.
 * POST /__mock/event?token=mock-25&study=3 sends a live status update of study 3 to
 * the open pages of that scenario.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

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
    return page({ runs: [3, 2, 1].map(number => runDetail(index, number)) });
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
      return [];
    case '/v1/orthanc/modalities/list':
      return { modalities: { MOCKPACS: {} } };
    case '/v1/orthanc/modality/studies':
      return { queryId: 'mock-query', studies: Array.from({ length: Number(count) }, (_, i) => study(i)) };
    case '/v1/inference/worklist/status':
      return page({ studies: url.searchParams.getAll('studyInstanceUID').map(uid => status(indexOf(uid))) });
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
  if (url.pathname === '/__mock/event') {
    const index = Number(url.searchParams.get('study') ?? 0);
    const event = { type: 'study_status.updated', ...run(index, 1, ++version), notify: false };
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
    response.writeHead(200, PAGE);
    return response.end(
      `<script>Object.entries(${JSON.stringify(entries).replaceAll('<', '\\u003c')}).forEach(e => localStorage.setItem(...e)); location.replace('/')</script>`
    );
  }
  if (url.pathname.startsWith('/api/')) {
    request.resume();
    return json({ success: true, message: 'mock', data: api(request.method, url, token) ?? null });
  }
  const file = path.join(root, path.normalize(decodeURIComponent(url.pathname)));
  try {
    if (!file.startsWith(root) || !path.extname(file)) {
      throw new Error('a page of the app');
    }
    const served = await readServed(file);
    const body = file.endsWith('.js') ? replaceAPI(served, request.headers.host) : served;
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
