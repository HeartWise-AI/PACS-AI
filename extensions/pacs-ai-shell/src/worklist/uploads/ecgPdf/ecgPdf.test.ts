/**
 * @jest-environment node
 */
import {
  acceptEcgPdf,
  anonymizeAcceptedEcgPdf,
  displayPageSize,
  estimateHelveticaWidth,
  prepareEcgPdfForUpload,
  syntheticEcgPdfWithPhi,
  syntheticModernEcgPdf,
  syntheticNonEcgPdf,
  syntheticRasterLikePdf,
  syntheticValidEcgPdf,
} from './index';
import { EcgPdfError } from './errors';
import { PdfReader } from './pdfReader';
import { walkPage } from './contentWalk';

const toBuffer = (bytes: Uint8Array): ArrayBuffer =>
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

describe('ecgPdf structural acceptance', () => {
  it('accepts a synthetic 3x4 + II vector ECG', async () => {
    const pdf = syntheticValidEcgPdf();
    const accepted = await acceptEcgPdf(pdf);
    expect(accepted.speedMmS).toBe(25);
    expect(accepted.gainMmMv).toBe(10);
    expect(accepted.labels.some(l => l.name === 'V1')).toBe(true);
  });

  it('rejects a non-ECG PDF', async () => {
    await expect(acceptEcgPdf(syntheticNonEcgPdf())).rejects.toBeInstanceOf(EcgPdfError);
  });

  it('rejects a raster-like PDF without vector grid/traces', async () => {
    await expect(acceptEcgPdf(syntheticRasterLikePdf())).rejects.toBeInstanceOf(EcgPdfError);
  });

  it('rejects wrong lead layout', async () => {
    await expect(acceptEcgPdf(syntheticValidEcgPdf({ wrongLabels: true }))).rejects.toThrow(
      /lead labels|layout/i
    );
  });

  it('rejects sparse traces with gaps over 0.020 s', async () => {
    await expect(acceptEcgPdf(syntheticValidEcgPdf({ sparseTraces: true }))).rejects.toThrow(
      /gaps/i
    );
  });

  it('rejects two ECG-like pages', async () => {
    await expect(acceptEcgPdf(syntheticValidEcgPdf({ secondEcgPage: true }))).rejects.toThrow(
      /exactly one ECG page/i
    );
  });

  it('rejects a bare %PDF stub', async () => {
    const stub = new TextEncoder().encode('%PDF-1.4\n%%EOF\n');
    await expect(acceptEcgPdf(stub)).rejects.toBeInstanceOf(EcgPdfError);
  });
});

describe('ecgPdf anonymization', () => {
  it('strips header PHI text and Info metadata while keeping vectors', async () => {
    const withPhi = syntheticEcgPdfWithPhi();
    const before = new TextDecoder('latin1').decode(withPhi);
    expect(before).toContain('Jane Q Public');
    expect(before).toContain('MRN: 1234567');
    expect(before).toContain('/Author');

    const accepted = await acceptEcgPdf(withPhi);
    const cleaned = anonymizeAcceptedEcgPdf(accepted);
    const after = new TextDecoder('latin1').decode(cleaned);
    expect(after).not.toContain('Jane Q Public');
    expect(after).not.toContain('1234567');
    expect(after).not.toContain('ACC999');
    expect(after).not.toContain('General Hospital');
    expect(after).not.toMatch(/\/Author\s*\(/);
    expect(after).toContain('25 mm/s');
    expect(after).toContain('10 mm/mV');
    expect(after).toContain('(I)');
    expect(after).toContain('(V1)');

    // Still a valid ECG for the checker.
    await acceptEcgPdf(cleaned);
  });

  it('prepareEcgPdfForUpload anonymizes when asked', async () => {
    const result = await prepareEcgPdfForUpload(toBuffer(syntheticEcgPdfWithPhi()), true);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.anonymized).toBe(true);
      const text = new TextDecoder('latin1').decode(result.pdf);
      expect(text).not.toContain('Jane Q Public');
    }
  });

  it('prepareEcgPdfForUpload rejects non-ECG before upload', async () => {
    const result = await prepareEcgPdfForUpload(toBuffer(syntheticNonEcgPdf()), true);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('notEcgLayout');
    }
  });
});

describe('ecgPdf xref/object streams (modern cart PDFs)', () => {
  it('opens a PDF with ObjStm + XRef stream + incremental /Prev', async () => {
    const pdf = await syntheticModernEcgPdf();
    const text = new TextDecoder('latin1').decode(pdf);
    expect(text).not.toMatch(/\nxref\n/);
    expect(text).toContain('/Type /XRef');
    expect(text).toContain('/Type /ObjStm');
    expect(text).toContain('/Prev ');
    expect(text).toContain('/Predictor 12');
    expect(text).toContain('Jane Q Public'); // Info from incremental update

    const reader = await PdfReader.open(pdf);
    const doc = await reader.loadDocument();
    expect(doc.pages).toHaveLength(1);
    expect(doc.info?.Author).toBe('Jane Q Public');
  });

  it('accepts a modern vector ECG PDF', async () => {
    const pdf = await syntheticModernEcgPdf();
    const accepted = await acceptEcgPdf(pdf);
    expect(accepted.speedMmS).toBe(25);
    expect(accepted.labels.some(l => l.name === 'II')).toBe(true);
  });

  it('anonymizes a modern ECG PDF and round-trips through the validator', async () => {
    const pdf = await syntheticModernEcgPdf({
      extraText: [
        { text: 'Patient: Jane Q Public', x: 40, y: 700 },
        { text: 'MRN: 1234567', x: 300, y: 700 },
      ],
    });
    const before = new TextDecoder('latin1').decode(pdf);
    expect(before).toContain('Jane Q Public');

    const accepted = await acceptEcgPdf(pdf);
    const cleaned = anonymizeAcceptedEcgPdf(accepted);
    const after = new TextDecoder('latin1').decode(cleaned);
    expect(after).not.toContain('Jane Q Public');
    expect(after).not.toContain('1234567');
    expect(after).not.toMatch(/\/Author\s*\(/);

    // Rebuilt classic PDF must still satisfy structural acceptance.
    await acceptEcgPdf(cleaned);
    const prepared = await prepareEcgPdfForUpload(toBuffer(pdf), true);
    expect(prepared.ok).toBe(true);
    if (prepared.ok) {
      await acceptEcgPdf(prepared.pdf);
    }
  });
});

describe('ecgPdf font encoding (Differences / ToUnicode)', () => {
  it('accepts labels encoded via /Differences uniXXXX glyph names', async () => {
    const pdf = syntheticValidEcgPdf({ differencesFont: true });
    const text = new TextDecoder('latin1').decode(pdf);
    expect(text).toContain('/Differences');
    expect(text).toContain('/uni0049');
    expect(text).not.toMatch(/\(II\)/); // shown as custom codes, not ASCII

    const accepted = await acceptEcgPdf(pdf);
    expect(accepted.labels.some(l => l.name === 'II')).toBe(true);
    expect(accepted.labels.some(l => l.name === 'aVL')).toBe(true);
    expect(accepted.speedMmS).toBe(25);
  });

  it('accepts labels encoded via /ToUnicode CMap', async () => {
    const pdf = syntheticValidEcgPdf({ toUnicodeFont: true });
    const text = new TextDecoder('latin1').decode(pdf);
    expect(text).toContain('/ToUnicode');
    expect(text).toContain('beginbfchar');
    expect(text).not.toContain('/Differences');

    const accepted = await acceptEcgPdf(pdf);
    expect(accepted.labels.some(l => l.name === 'V6')).toBe(true);
    expect(accepted.gainMmMv).toBe(10);
  });
});

describe('ecgPdf /Rotate 90 page geometry', () => {
  it('accepts a portrait MediaBox with /Rotate 90', async () => {
    const pdf = syntheticValidEcgPdf({ rotate90: true });
    const text = new TextDecoder('latin1').decode(pdf);
    expect(text).toContain('/Rotate 90');

    const reader = await PdfReader.open(pdf);
    const doc = await reader.loadDocument();
    expect(doc.pages[0].rotate).toBe(90);
    const [dw, dh] = displayPageSize(doc.pages[0]);
    expect(dw).toBeGreaterThan(dh); // landscape display

    const accepted = await acceptEcgPdf(pdf);
    expect(accepted.labels).toHaveLength(13);
  });

  it('anonymized output keeps all strokes inside the visible page box', async () => {
    const pdf = syntheticValidEcgPdf({ rotate90: true });
    const accepted = await acceptEcgPdf(pdf);
    const cleaned = anonymizeAcceptedEcgPdf(accepted);
    const cleanedText = new TextDecoder('latin1').decode(cleaned);
    expect(cleanedText).not.toContain('/Rotate');

    const reader = await PdfReader.open(cleaned);
    const doc = await reader.loadDocument();
    const page = doc.pages[0];
    expect(page.rotate).toBe(0);
    const [pageW, pageH] = displayPageSize(page);
    // Must be display-sized (landscape), not the unrotated portrait box.
    expect(pageW).toBeGreaterThan(pageH);

    const { strokes } = await walkPage(reader, page);
    const pad = 1; // floating-point slack
    for (const stroke of strokes) {
      for (const [x, y] of stroke.points) {
        expect(x).toBeGreaterThanOrEqual(-pad);
        expect(y).toBeGreaterThanOrEqual(-pad);
        expect(x).toBeLessThanOrEqual(pageW + pad);
        expect(y).toBeLessThanOrEqual(pageH + pad);
      }
    }
    await acceptEcgPdf(cleaned);
  });

  it('preserves small font size and keeps a right-edge scale line inside MediaBox', async () => {
    const pdf = syntheticValidEcgPdf({ rotate90: true, scaleNearRightEdge: true });
    const accepted = await acceptEcgPdf(pdf);
    const scaleRun = accepted.texts.find(([t]) => /mm\s*\/\s*s/i.test(t));
    expect(scaleRun).toBeDefined();
    const [, scaleX, , , scaleSize] = scaleRun!;
    expect(scaleSize).toBeCloseTo(8, 0);
    // At Helvetica 10 pt the original x would overrun the page (the bug).
    const pageW = displayPageSize(accepted.doc.pages[accepted.pageIndex])[0];
    expect(scaleX + estimateHelveticaWidth(scaleRun![0].trim(), 10)).toBeGreaterThan(pageW);

    const cleaned = anonymizeAcceptedEcgPdf(accepted);
    const reader = await PdfReader.open(cleaned);
    const doc = await reader.loadDocument();
    const [cleanW] = displayPageSize(doc.pages[0]);
    const { texts } = await walkPage(reader, doc.pages[0]);
    const redrawn = texts.find(([t]) => /mm\s*\/\s*s/i.test(t));
    expect(redrawn).toBeDefined();
    const [text, x, , , size] = redrawn!;
    expect(size).toBeLessThan(10);
    expect(size).toBeCloseTo(8, 0);
    expect(x + estimateHelveticaWidth(text.trim(), size)).toBeLessThanOrEqual(cleanW - 1);
    await acceptEcgPdf(cleaned);
  });
});

describe('ecgPdf Codex review hardening', () => {
  it('does not keep PHI that shares a text run with scale tokens', async () => {
    const pdf = syntheticValidEcgPdf({
      extraText: [{ text: 'Synthetic Patient EXAMPLE 25 mm/s 10 mm/mV', x: 40, y: 40 }],
    });
    const result = await prepareEcgPdfForUpload(toBuffer(pdf), true);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const after = new TextDecoder('latin1').decode(result.pdf);
      expect(after).not.toContain('Synthetic Patient');
      expect(after).not.toContain('EXAMPLE');
      expect(after).toContain('25 mm/s');
    }
  });

  it('inherits /Resources and MediaBox from a parent /Pages node', async () => {
    const pdf = syntheticValidEcgPdf({ inheritedPageAttrs: true });
    const text = new TextDecoder('latin1').decode(pdf);
    expect(text).toMatch(/\/Type\s*\/Pages[\s\S]*?\/Resources/);
    // Leaf page must not redefine Resources.
    expect(text).toMatch(/\/Type\s*\/Page\s*\/Parent[\s\S]*?\/Contents/);

    const accepted = await acceptEcgPdf(pdf);
    expect(accepted.speedMmS).toBe(25);
    expect(accepted.labels.some(l => l.name === 'V1')).toBe(true);
  });

  it('samples Bézier traces so anonymize does not flatten to endpoints', async () => {
    const countDarkPts = (strokes: Awaited<ReturnType<typeof walkPage>>['strokes']) =>
      strokes.filter(s => Math.max(...s.rgb) <= 0.35).reduce((n, s) => n + s.points.length, 0);

    const lineAccepted = await acceptEcgPdf(syntheticValidEcgPdf());
    const curvePdf = syntheticValidEcgPdf({ curveTraces: true });
    expect(new TextDecoder('latin1').decode(curvePdf)).toMatch(/\sc\s/);
    const curveAccepted = await acceptEcgPdf(curvePdf);

    const linePts = countDarkPts(lineAccepted.strokes);
    const curvePts = countDarkPts(curveAccepted.strokes);
    // Endpoint-only would match line density; sampling yields many more points.
    expect(curvePts).toBeGreaterThan(linePts * 5);

    const cleaned = anonymizeAcceptedEcgPdf(curveAccepted);
    await acceptEcgPdf(cleaned);
    const reader = await PdfReader.open(cleaned);
    const doc = await reader.loadDocument();
    const { strokes } = await walkPage(reader, doc.pages[0]);
    expect(countDarkPts(strokes)).toBeGreaterThan(linePts * 5);
  });
});
