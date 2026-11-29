import { parseMedGemmaResultPayload } from './medGemmaContract';
import { resolveModelResultRenderer } from './modelResultRendererRegistry';

const text = [
  'This is a chest X-ray image.',
  '',
  "Here's a description of what I can see:",
  '',
  '*   **Heart:** The heart appears to be somewhat enlarged.',
  '*   **Lungs:** Some areas of increased density.',
  '',
  '**Important Note:** This is a visual description only.',
].join('\n');

describe('MedGemma result', () => {
  test('splits intro, labelled findings and the note, without markdown', () => {
    const payload = parseMedGemmaResultPayload({ diagnosis: text, predictions: {} });
    expect(payload).toEqual({
      intro: ['This is a chest X-ray image.', "Here's a description of what I can see:"],
      findings: [
        { label: 'Heart', text: 'The heart appears to be somewhat enlarged.' },
        { label: 'Lungs', text: 'Some areas of increased density.' },
      ],
      note: 'This is a visual description only.',
    });
  });

  test('the registry renders MedGemma results with its own view', () => {
    expect(
      resolveModelResultRenderer({
        modelName: 'MedGemma_1.5',
        modelVersion: '1.5.3',
        result: { diagnosis: text },
      } as any).kind
    ).toBe('medgemma');
    expect(parseMedGemmaResultPayload({ diagnosis: '' })).toBeNull();
  });
});
