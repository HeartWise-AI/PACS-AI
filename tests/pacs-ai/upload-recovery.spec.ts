import type { APIRequestContext, Page } from '@playwright/test';
import { request as playwrightRequest } from '@playwright/test';
import { test, expect } from './support/fixtures';
import { env } from './support/env';
import { apiCall } from './support/api';
import { SYNTHETIC_STUDY_DESCRIPTION, syntheticXA } from './support/syntheticDicom';

/**
 * Regression for 2026-12-08: the hourly local cache purge deleted uploads
 * after 24 h although they are kept 30 days, and the AI Predictions page then
 * offered a PACS retrieval that always failed for them.
 *
 * Upload a synthetic exam, let the models run, delete its images from Orthanc
 * (what the purge did), then recover it from the AI Predictions row by
 * uploading the same file again: the images go back into the same exam and
 * every earlier model run is still attached, none run again.
 *
 * Opt-in: PACS_AI_E2E_ALLOW_UPLOADS=1 and PACS_AI_E2E_ORTHANC_URL. Only the
 * synthetic exam is touched; it is checked before anything is deleted. The
 * upload stays private to the test user and expires with the usual retention.
 */

test.skip(
  !env.allowUploads || !env.orthancURL,
  'set PACS_AI_E2E_ALLOW_UPLOADS=1 and PACS_AI_E2E_ORTHANC_URL'
);
test.describe.configure({ mode: 'serial' });
test.setTimeout(20 * 60_000);

const FILE = { name: 'synthetic-xa.dcm', mimeType: 'application/dicom', buffer: syntheticXA() };
const EXAM = '[data-testid="ai-predictions-exam"]';
const REMOVED_UPLOAD = /^(Uploaded exam, images deleted|Examen téléversé, images supprimées)$/;

interface Run {
  runId: string;
  modelName: string;
  state: string;
}

async function examRuns(
  page: Page,
  studyInstanceUID: string
): Promise<{ runs: Run[]; settled: boolean } | null> {
  const result = await apiCall<any>(
    page,
    'GET',
    '/v1/inference/predictions?view=mine&limit=50&offset=0'
  );
  expect(result.status).toBe(200);
  const body = result.json?.data ?? result.json;
  const exam = (body?.exams ?? []).find((e: any) => e.studyInstanceUID === studyInstanceUID);
  if (!exam) {
    return null;
  }
  const counts = exam.counts ?? {};
  const pending = ['waiting', 'queued', 'running', 'stalled'].reduce(
    (sum, key) => sum + (counts[key] ?? 0),
    0
  );
  return {
    runs: (exam.models ?? []).map((m: any) => ({
      runId: m.runId,
      modelName: m.modelName,
      state: m.state,
    })),
    settled: (counts.total ?? 0) > 0 && pending === 0,
  };
}

/** The exam's row: the page lists "My runs" in the API's order. */
async function examRow(page: Page, studyInstanceUID: string) {
  const result = await apiCall<any>(
    page,
    'GET',
    '/v1/inference/predictions?view=mine&limit=50&offset=0'
  );
  const exams = (result.json?.data ?? result.json)?.exams ?? [];
  const index = exams.findIndex((e: any) => e.studyInstanceUID === studyInstanceUID);
  expect(index).toBeGreaterThanOrEqual(0);
  return page.locator(EXAM).nth(index);
}

async function orthancStudy(
  orthanc: APIRequestContext,
  studyInstanceUID: string
): Promise<string | null> {
  const found = await orthanc.post('/tools/find', {
    data: { Level: 'Study', Query: { StudyInstanceUID: studyInstanceUID } },
  });
  expect(found.ok()).toBe(true);
  const ids = (await found.json()) as string[];
  return ids[0] ?? null;
}

test('a deleted upload is recovered into the same exam with its AI results', async ({ page }) => {
  const orthanc = await playwrightRequest.newContext({ baseURL: env.orthancURL });

  // 1. Upload the synthetic exam; the viewer opens it and analyses it.
  await page.goto('/');
  await page.getByRole('button', { name: /^(Upload studies|Téléverser des examens)$/ }).click();
  await page.getByTestId('upload-files-input').setInputFiles(FILE);
  await page.waitForURL(/StudyInstanceUIDs=/, { timeout: 5 * 60_000 });
  const studyInstanceUID = new URL(page.url()).searchParams.get('StudyInstanceUIDs') ?? '';
  expect(studyInstanceUID).toMatch(/^2\.25\.\d+$/);

  // 2. Wait until every model run settled.
  let before: Run[] = [];
  await expect
    .poll(
      async () => {
        const exam = await examRuns(page, studyInstanceUID);
        before = exam?.runs ?? [];
        return exam?.settled ?? false;
      },
      { timeout: 15 * 60_000, intervals: [10_000] }
    )
    .toBe(true);
  expect(before.length).toBeGreaterThan(0);

  // 3. Delete its images from Orthanc, only after checking it is the synthetic exam.
  const orthancID = await orthancStudy(orthanc, studyInstanceUID);
  expect(orthancID).not.toBeNull();
  const study = await (await orthanc.get(`/studies/${orthancID}`)).json();
  expect(study.MainDicomTags.StudyDescription).toBe(SYNTHETIC_STUDY_DESCRIPTION);
  expect((await orthanc.delete(`/studies/${orthancID}`)).ok()).toBe(true);
  expect(await orthancStudy(orthanc, studyInstanceUID)).toBeNull();

  // 4. Its row offers to upload it again, not a PACS retrieval.
  await page.goto('/ai-predictions');
  await expect(page.locator(EXAM).first()).toBeVisible({ timeout: 60_000 });
  const row = await examRow(page, studyInstanceUID);
  await expect(row.getByText(REMOVED_UPLOAD)).toBeVisible({ timeout: 60_000 });
  await expect(
    row.getByText(/^(Retrieve from PACS and open|Récupérer du PACS et ouvrir)$/)
  ).toHaveCount(0);

  // 5. Upload the same file again from the row: back into the same exam.
  await row.getByTestId('ai-predictions-reupload-input').setInputFiles(FILE);
  await page.waitForURL(url => url.searchParams.get('StudyInstanceUIDs') === studyInstanceUID, {
    timeout: 5 * 60_000,
  });
  expect(await orthancStudy(orthanc, studyInstanceUID)).not.toBeNull();

  // 6. Every earlier run is still attached and none ran again.
  await page.goto('/ai-predictions');
  await expect(page.locator(EXAM).first()).toBeVisible({ timeout: 60_000 });
  const after = await examRuns(page, studyInstanceUID);
  expect(after?.runs.map(r => r.runId).sort()).toEqual(before.map(r => r.runId).sort());
  const restored = await examRow(page, studyInstanceUID);
  await expect(restored.getByText(SYNTHETIC_STUDY_DESCRIPTION, { exact: false })).toBeVisible({
    timeout: 60_000,
  });
  await expect(restored.getByText(REMOVED_UPLOAD)).toHaveCount(0);
  await orthanc.dispose();
});
