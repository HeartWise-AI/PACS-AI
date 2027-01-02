import { spawn } from 'child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import React from 'react';
import { TextDecoder } from 'util';
import { act, render as rtlRender, type RenderResult } from '@testing-library/react';
import HTMLOutputModeModal from './HTMLOutputModeModal';
import { ViewerModelResultDrawer } from './viewerResults/ViewerModelResultDrawer';
import {
  createViewerResultsRepository,
  type ViewerResultsHTTPClient,
} from './viewerResults/viewerResultsRepository';
import type { ViewerModelResult } from './viewerResults/types';

// jsdom does not provide TextDecoder, which the report decoder uses.
Object.assign(globalThis, { TextDecoder: globalThis.TextDecoder ?? TextDecoder });

jest.mock('@pacs-ai/ui', () => ({
  StoreFileButton: () => null,
}));

jest.mock('@pacs-ai/extension-core/src/api/orthancRepository', () => ({
  __esModule: true,
  default: {
    GetLnkedDICOMModalityWithEnabledCStore: jest.fn().mockResolvedValue({ data: null }),
  },
}));

jest.mock('./AddModelFeedback', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('./studyProcessing/useModelExecutionResultViewer', () => ({
  useModelExecutionResultViewer: () => ({
    state: { key: null, selection: null, status: 'idle', result: null, failure: null },
    open: jest.fn(),
    close: jest.fn(),
    retry: jest.fn(),
  }),
}));

jest.mock('./studyProcessing/modelResults/ModelResultRenderer', () => ({
  ModelResultRenderer: () => null,
}));

jest.mock('./viewerResults/ViewerModelResultFeedback', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en-US' },
    t: (_key: string, options: Record<string, unknown> = {}) =>
      String(options.defaultValue ?? _key),
  }),
}));

// Obvious placeholder. The report tries to read whatever the viewer stored under this key.
jest.setTimeout(60000);

const SESSION_TOKEN_KEY = 'sessionToken';
const SESSION_TOKEN_VALUE = 'PLACEHOLDER_SESSION_TOKEN';

// Script a model report can carry. It reports the token when the iframe is same-origin,
// and a security error when the sandbox gives it an opaque origin.
const REPORT_HTML = `<!DOCTYPE html><html><body><p>Cx légère ~20 % (signalée par le modèle, à vérifier).</p><script>
var outcome;
try { outcome = 'READ:' + localStorage.getItem('${SESSION_TOKEN_KEY}'); }
catch (error) { outcome = 'BLOCKED:' + (error && error.name); }
parent.postMessage(outcome, '*');
</script></body></html>`;

function reportBase64(): string {
  return Buffer.from(REPORT_HTML, 'utf8').toString('base64');
}

function viewerResult(overrides: Partial<ViewerModelResult> = {}): ViewerModelResult {
  return {
    studyInstanceUID: '1.2.3',
    modelName: 'Example model',
    modelVersion: '1.0.0',
    modality: 'XA',
    modelId: 'model-1',
    artifactModelId: null,
    containerId: null,
    runId: 'run-1',
    executionId: 'execution-1',
    studyServiceJobId: null,
    completedAt: '2026-11-10T10:00:00Z',
    trigger: 'VIEWER_REQUEST',
    selectedViews: null,
    reportAvailable: true,
    ...overrides,
  };
}

function repositoryReturning(htmlBase64: string): ViewerResultsHTTPClient {
  return {
    get: jest.fn().mockResolvedValue({
      data: { success: true, message: '', data: { htmlBase64, contentType: 'text/html' } },
    }),
    post: jest.fn(),
  };
}

// The browser probe runs only with the controlled binary explicitly supplied by CI.
// Without one, the sandbox attribute is still checked without trusting host Chrome.
function findChrome(): string | null {
  const configuredChrome = process.env.CHROME_PATH;
  return configuredChrome && existsSync(configuredChrome) ? configuredChrome : null;
}

const CHROME = findChrome();

type ChromeResult = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
};

function dumpDom(pagePath: string, profile: string): Promise<ChromeResult> {
  const chrome = CHROME as string;
  return new Promise(resolve => {
    const browserEnvironment = { ...process.env };
    // Hosted runners can expose a non-session D-Bus address that Chrome cannot parse.
    // Headless --dump-dom does not need D-Bus, so keep that host detail out of the probe.
    delete browserEnvironment.DBUS_SESSION_BUS_ADDRESS;
    const child = spawn(
      chrome,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--no-first-run',
        '--disable-dev-shm-usage',
        `--user-data-dir=${profile}`,
        '--virtual-time-budget=2000',
        '--dump-dom',
        `file://${pagePath}`,
      ],
      { env: browserEnvironment, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, 15000);
    child.stdout.on('data', chunk => {
      stdout += chunk.toString();
      if (stdout.includes('</html>')) {
        child.kill('SIGKILL');
      }
    });
    child.stderr.on('data', chunk => {
      stderr += chunk.toString();
    });
    child.on('close', (exitCode, signal) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, exitCode, signal, timedOut });
    });
    child.on('error', error => {
      clearTimeout(timer);
      resolve({
        stdout,
        stderr: `${stderr}${error.message}`,
        exitCode: null,
        signal: null,
        timedOut,
      });
    });
  });
}

// Loads the iframe the component actually rendered in Chrome and returns what the
// report script was able to post back: READ:<value>, BLOCKED:<error>, or NO_MESSAGE.
async function probeReportFrame(iframe: Element): Promise<string> {
  const sandbox = iframe.getAttribute('sandbox');
  const srcdoc = iframe.getAttribute('srcdoc') ?? '';
  const spec = Buffer.from(JSON.stringify({ sandbox: sandbox ?? null, srcdoc }), 'utf8').toString(
    'base64'
  );
  const directory = mkdtempSync(path.join(tmpdir(), 'html-report-sandbox-'));
  const pagePath = path.join(directory, 'parent.html');
  const profile = path.join(directory, 'profile');
  writeFileSync(
    pagePath,
    `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>
<pre id="out">PENDING</pre>
<script type="application/json" id="spec">${spec}</script>
<script>
  localStorage.setItem(${JSON.stringify(SESSION_TOKEN_KEY)}, ${JSON.stringify(SESSION_TOKEN_VALUE)});
  var spec = JSON.parse(atob(document.getElementById('spec').textContent.trim()));
  var frame = document.createElement('iframe');
  if (spec.sandbox !== null) frame.setAttribute('sandbox', spec.sandbox);
  frame.srcdoc = spec.srcdoc;
  document.body.appendChild(frame);
  window.addEventListener('message', function (event) {
    if (typeof event.data === 'string' && (event.data.indexOf('READ:') === 0 || event.data.indexOf('BLOCKED:') === 0)) {
      document.getElementById('out').textContent = event.data;
    }
  });
  setTimeout(function () {
    var out = document.getElementById('out');
    if (out.textContent === 'PENDING') out.textContent = 'NO_MESSAGE';
  }, 200);
</script>
</body></html>`
  );

  try {
    const result = await dumpDom(pagePath, profile);
    const match = result.stdout.match(/<pre id="out">([^<]*)<\/pre>/);
    if (!match) {
      throw new Error(
        `Chrome did not render the report probe ` +
          `(binary=${CHROME}, exitCode=${result.exitCode}, signal=${result.signal}, ` +
          `timedOut=${result.timedOut}). ${result.stderr.slice(-2000)}`
      );
    }
    return match[1];
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function expectReportCannotReadSession(iframe: Element) {
  // Every page goes through the same decoder, which leaves out the flag of earlier versions.
  expect(iframe.getAttribute('srcdoc')).toContain('<p>Cx légère ~20 %.</p>');
  // allow-scripts together with allow-same-origin gives the report the viewer's
  // origin; an unsandboxed frame is worse. Neither may ever be rendered.
  const sandbox = iframe.getAttribute('sandbox');
  expect(sandbox).not.toBeNull();
  const tokens = (sandbox ?? '').split(/\s+/).filter(Boolean);
  expect(tokens).not.toContain('allow-same-origin');
  if (!CHROME) {
    console.warn('htmlReportSandbox: no Chrome found (set CHROME_PATH); browser probe skipped');
    return;
  }
  const outcome = await probeReportFrame(iframe);
  expect(outcome).not.toBe('PENDING');
  expect(outcome.startsWith('READ:')).toBe(false);
}

describe('HTML report iframe sandbox', () => {
  let renderer: RenderResult | null = null;

  afterEach(() => {
    renderer?.unmount();
    renderer = null;
  });

  test('a predict HTML report cannot read the viewer session token', async () => {
    await act(async () => {
      renderer = rtlRender(
        <HTMLOutputModeModal
          isOpen
          onClose={() => {}}
          data={{ htmlBase64: reportBase64() }}
          loading={false}
          title="Example model"
        />
      );
    });

    const iframe = document.body.querySelector('iframe');
    expect(iframe).not.toBeNull();
    await expectReportCannotReadSession(iframe!);
  });

  test('a stored run report cannot read the viewer session token', async () => {
    const result = viewerResult();
    const client = repositoryReturning(reportBase64());
    await act(async () => {
      renderer = rtlRender(
        <ViewerModelResultDrawer
          result={result}
          repository={createViewerResultsRepository(client)}
          onClose={() => {}}
          onMinimize={() => {}}
          onSelectView={() => true}
        />
      );
    });

    expect(client.get).toHaveBeenCalledWith(
      '/v1/inference/processing/runs/run-1/executions/execution-1/report?language=en',
      { timeout: 60_000 }
    );
    const iframe = document.body.querySelector('[data-testid="viewer-model-result-report"]');
    expect(iframe).not.toBeNull();
    await expectReportCannotReadSession(iframe!);
  });

  test('a legacy study-service report cannot read the viewer session token', async () => {
    const result = viewerResult({
      runId: null,
      executionId: null,
      studyServiceJobId: 'job-1',
      trigger: null,
    });
    const client = repositoryReturning(reportBase64());
    await act(async () => {
      renderer = rtlRender(
        <ViewerModelResultDrawer
          result={result}
          repository={createViewerResultsRepository(client)}
          onClose={() => {}}
          onMinimize={() => {}}
          onSelectView={() => true}
        />
      );
    });

    expect(client.get).toHaveBeenCalledWith(
      '/v1/inference/worklist/studies/1.2.3/jobs/job-1/report?language=en',
      { timeout: 60_000 }
    );
    const iframe = document.body.querySelector('[data-testid="viewer-model-result-report"]');
    expect(iframe).not.toBeNull();
    await expectReportCannotReadSession(iframe!);
  });
});
