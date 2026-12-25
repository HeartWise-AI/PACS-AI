import { act, renderHook, waitFor } from '@testing-library/react';
import type { ModelExecutionResultClient } from '@pacs-ai/extension-inference/src/studyProcessing/executionResultClient';
import { model, translate, translateFrench } from './testSupport';
import { useExecutionResults } from './useExecutionResults';

test('a key result already loaded follows the language of the interface', async () => {
  const loadExecutionResult = jest.fn().mockResolvedValue({
    result: {
      predictions: { syntax: { value: 16.2 }, screening: { call: 'intermediate_or_higher' } },
    },
  });
  const client = { loadExecutionResult } as unknown as ModelExecutionResultClient;
  const execution = model({ modelName: 'DeepCORO-SYNTAX', modelVersion: '6.1.0' });
  const { result, rerender } = renderHook(({ t }) => useExecutionResults(t, client), {
    initialProps: { t: translate },
  });
  act(() => result.current.requestKeyResult(execution));
  await waitFor(() =>
    expect(result.current.keyResult(execution)).toEqual({
      status: 'ready',
      text: 'SYNTAX 16.2 · flagged for SYNTAX ≥ 23, to verify',
    })
  );

  rerender({ t: translateFrench });
  expect(result.current.keyResult(execution)).toEqual({
    status: 'ready',
    text: 'SYNTAX 16,2 · signalé pour SYNTAX ≥ 23, à vérifier',
  });
  expect(loadExecutionResult).toHaveBeenCalledTimes(1);
});
