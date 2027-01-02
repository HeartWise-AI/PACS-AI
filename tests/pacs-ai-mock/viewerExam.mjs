/**
 * One invented exam for the viewer page (scenario +viewer): an XA series of ten grey frames,
 * and two results of an invented model whose labels can be changed.
 */
const SIZE = 128;
const FRAMES = 10;
const MODEL = 'Modèle inventé';
const SERIES = '1.2.3.998.1';
const INSTANCE = '1.2.3.998.1.1';

const tags = values =>
  Object.fromEntries(
    Object.entries(values).map(([key, value]) => {
      const [tag, vr] = key.split(' ');
      const list = [value].flat();
      return [tag, { vr, Value: vr === 'PN' ? list.map(name => ({ Alphabetic: name })) : list }];
    })
  );

const instance = study => ({
  '00080005 CS': 'ISO_IR 192',
  '00080016 UI': '1.2.840.10008.5.1.4.1.1.12.1',
  '00080018 UI': INSTANCE,
  '00080020 DA': '20260115',
  '00080021 DA': '20260115',
  '00080030 TM': '120000',
  '00080031 TM': '120000',
  '00080060 CS': 'XA',
  '00081030 LO': 'EXAMEN INVENTE',
  '0008103E LO': 'SERIE INVENTEE',
  '00100010 PN': 'Test^A',
  '00100020 LO': '9990001',
  '0020000D UI': study,
  '0020000E UI': SERIES,
  '00200011 IS': 1,
  '00200013 IS': 1,
  '00201206 IS': 1,
  '00201208 IS': 1,
  '00201209 IS': 1,
  '00280002 US': 1,
  '00280004 CS': 'MONOCHROME2',
  '00280008 IS': FRAMES,
  '00280010 US': SIZE,
  '00280011 US': SIZE,
  '00280030 DS': [1, 1],
  '00280100 US': 8,
  '00280101 US': 8,
  '00280102 US': 7,
  '00280103 US': 0,
  '00281050 DS': 128,
  '00281051 DS': 256,
  '00281056 CS': 'SIGMOID',
  '00083002 UI': '1.2.840.10008.1.2.1',
});

/** The answer of the DICOMweb proxy, or null: [content type, body]. */
export function dicomweb(route) {
  const [, study, rest = ''] = /dicom-web\/studies(?:\/([^/]+))?(\/.*)?$/.exec(route) ?? [];
  if (/\/frames\//.test(rest)) {
    const pixels = Buffer.from(Array.from({ length: SIZE * SIZE }, (_, i) => (i % SIZE) * 2));
    const head = '--mock\r\nContent-Type: application/octet-stream;transfer-syntax=1.2.840.10008.1.2.1\r\n\r\n';
    return [
      'multipart/related; type="application/octet-stream"; boundary=mock',
      Buffer.concat([Buffer.from(head), pixels, Buffer.from('\r\n--mock--\r\n')]),
    ];
  }
  return ['application/dicom+json', JSON.stringify([tags(instance(study ?? '1.2.3.999.1'))])];
}

const model = {
  id: 'mock-model',
  modelId: 'mock-model',
  containerId: 'mock-container',
  name: MODEL,
  modelName: MODEL,
  version: '1.0.0',
  supportedDicomModalities: ['XA'],
  status: 'ready',
};

const labels = new Map();
const labelsOf = (token, job) => labels.get(`${token} ${job}`) ?? [];

/** Adds or removes a label of a run; answers with those it has then. */
export function changeLabel(token, job, change) {
  labels.set(`${token} ${job}`, change(labelsOf(token, job)));
  return { labels: labelsOf(token, job).map(label => ({ label })) };
}

// +notshown: two models without a result to show, and why (one sentence is long).
const NOT_SHOWN = [
  {
    modelName: 'DeepCORO-CTO',
    kind: 'withheld',
    reason: {
      fr: "DeepCORO-JEPA n'a signalé aucune occlusion chronique (CTO) sur cet examen.",
      en: 'DeepCORO-JEPA flagged no chronic total occlusion (CTO) on this exam.',
    },
  },
  {
    modelName: 'DeepCORO-SYNTAX',
    kind: 'skipped',
    reason: {
      fr: "aucune vidéo coronaire d'avant une angioplastie dans cet examen.",
      en: 'this exam has no coronary video from before a PCI.',
    },
  },
].map(entry => ({
  ...entry,
  containerId: `mock-${entry.modelName}`,
  modality: 'angiogram',
  runPhase: 'diagnostic',
}));

/** The models in service: with +notshown also those without a result to show. */
export const models = token => [
  model,
  ...(/notshown/.test(token)
    ? NOT_SHOWN.map(({ modelName, containerId }) => ({
        ...model,
        id: containerId,
        modelId: modelName,
        containerId,
        name: modelName,
        modelName,
        outputMode: 'HTML',
      }))
    : []),
];

export function latestResults(study, token) {
  const runs = [2, 1].map(number => ({
    modelName: MODEL,
    modelVersion: '1.0.0',
    modality: 'angiogram',
    containerId: 'mock-container',
    runId: `run-0-${number}`,
    executionId: `mock-execution-${number}`,
    studyServiceJobId: `mock-job-${number}`,
    completedAt: `2026-01-15T1${number}:00:00Z`,
    trigger: 'AUTO',
    reportAvailable: false,
    eligibleVideoCount: 1,
    labels: labelsOf(token, `mock-job-${number}`),
    bestRun: number === 2,
  }));
  return {
    studyInstanceUID: study,
    results: [{ ...runs[0], selectedBy: 'rule', runs }],
    ...(/notshown/.test(token) ? { notShown: NOT_SHOWN } : {}),
  };
}
