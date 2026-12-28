import { createRunPhaseSource, forgetRunPhases, mapRunPhaseAdvice } from './runPhaseSource';

const setSwitch = (enabled: boolean | undefined) => {
  (window as unknown as { config?: Record<string, unknown> }).config =
    enabled === undefined ? {} : { phases: { enabled } };
};
const model = { containerId: 'container-1', modelId: 'deepcoro-jepa' } as never;
const answer = {
  success: true,
  data: {
    phases: [
      { phase: 'diagnostic', label: { fr: 'Diagnostic', en: 'Diagnostic' } },
      { phase: 'post_pci', label: { fr: 'Post-ICP', en: 'Post-PCI' } },
    ],
    suggestedPhase: 'post_pci',
    reason: 'before_and_after_pci',
  },
};

describe('procedure phase of a run on picked series', () => {
  afterEach(() => {
    setSwitch(undefined);
    forgetRunPhases();
    jest.useRealTimers();
  });

  test('a failure after the phases were read once: the same phases, without a hint', async () => {
    setSwitch(true);
    const client = { post: jest.fn().mockResolvedValueOnce({ data: answer }) };
    const source = createRunPhaseSource(model, 'XA', { client })!;
    await source.advise('1.2.3', ['1.2.3.10']);

    client.post.mockRejectedValue(new Error('503'));
    // Another exam, and another pop-up of the same model.
    const advice = await createRunPhaseSource(model, 'XA', { client })!.advise('1.2.4', [
      '1.2.4.10',
    ]);

    expect(advice.phases.map(item => item.phase)).toEqual(['diagnostic', 'post_pci']);
    expect(advice.suggestedPhase).toBeNull();
    expect(advice.reason).toBeNull();
    // Another model learns nothing from it.
    await expect(
      createRunPhaseSource({ containerId: 'container-2' } as never, 'XA', { client })!.advise(
        '1.2.4',
        ['1.2.4.10']
      )
    ).rejects.toThrow('503');
  });

  test('an answer that does not come is a failure after the time allowed', async () => {
    jest.useFakeTimers();
    setSwitch(true);
    const client = { post: jest.fn().mockReturnValue(new Promise(() => undefined)) };
    const source = createRunPhaseSource(model, 'XA', { client, timeoutMs: 500 })!;

    const waiting = source.advise('1.2.3', ['1.2.3.10']).catch(error => error);
    jest.advanceTimersByTime(500);

    expect(await waiting).toEqual(new Error('phase advice timed out'));
  });

  test('nothing is asked with the switch off, or without a model', () => {
    setSwitch(undefined);
    expect(createRunPhaseSource(model, 'XA')).toBeNull();
    setSwitch(false);
    expect(createRunPhaseSource(model, 'XA')).toBeNull();
    setSwitch(true);
    expect(createRunPhaseSource(null, 'XA')).toBeNull();
    expect(createRunPhaseSource({ containerId: ' ' } as never, 'XA')).toBeNull();
  });

  test('asks api-pacs for the phases and its suggestion for the picked series', async () => {
    setSwitch(true);
    const client = { post: jest.fn().mockResolvedValue({ data: answer }) };

    const advice = await createRunPhaseSource(model, 'XA', { client })!.advise('1.2.3', [
      '1.2.3.10',
      '1.2.3.11',
    ]);

    expect(client.post).toHaveBeenCalledWith(
      '/v1/inference/worklist/studies/1.2.3/models/container-1/phase-advice',
      { seriesInstanceUIDs: ['1.2.3.10', '1.2.3.11'], modality: 'XA' }
    );
    expect(advice).toEqual({
      phases: [
        { phase: 'diagnostic', label: { fr: 'Diagnostic', en: 'Diagnostic' } },
        { phase: 'post_pci', label: { fr: 'Post-ICP', en: 'Post-PCI' } },
      ],
      suggestedPhase: 'post_pci',
      reason: 'before_and_after_pci',
    });
  });

  test('no modality is sent for a model of one modality', async () => {
    setSwitch(true);
    const client = { post: jest.fn().mockResolvedValue({ data: answer }) };

    await createRunPhaseSource({ modelId: 'model/1' } as never, null, { client })!.advise('1.2.3', [
      '1.2.3.10',
    ]);

    expect(client.post).toHaveBeenCalledWith(
      '/v1/inference/worklist/studies/1.2.3/models/model%2F1/phase-advice',
      { seriesInstanceUIDs: ['1.2.3.10'] }
    );
  });

  test('a failed request is the caller’s to show', async () => {
    setSwitch(true);
    const client = { post: jest.fn().mockRejectedValue(new Error('503')) };

    await expect(
      createRunPhaseSource(model, null, { client })!.advise('1.2.3', ['1.2.3.10'])
    ).rejects.toThrow('503');
  });

  test.each([
    [null],
    ['text'],
    [{ data: null }],
    [{ data: { phases: 'post_pci' } }],
    [{ data: { phases: [], suggestedPhase: null } }],
  ])('an answer without phases reads as nothing to declare (%#)', body => {
    expect(mapRunPhaseAdvice(body)).toEqual({ phases: [], suggestedPhase: null, reason: null });
  });

  test('keeps each phase once, and a suggestion only among them', () => {
    expect(
      mapRunPhaseAdvice({
        phases: [
          { phase: ' post_pci ', label: { fr: 'Post-ICP' } },
          { phase: 'post_pci', label: { en: 'again' } },
          { phase: '' },
          'diagnostic',
          { phase: 'diagnostic' },
        ],
        suggestedPhase: 'staged',
        reason: 'unknown_order',
      })
    ).toEqual({
      phases: [
        { phase: 'post_pci', label: { fr: 'Post-ICP', en: null } },
        { phase: 'diagnostic', label: { fr: null, en: null } },
      ],
      suggestedPhase: null,
      reason: 'unknown_order',
    });
  });
});
