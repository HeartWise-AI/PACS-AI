import { act, renderHook, waitFor } from '@testing-library/react';
import type { ModelExecutionResultClient } from '@pacs-ai/extension-inference/src/studyProcessing/executionResultClient';
import { storedDeepCoroSyntaxV620 } from '@pacs-ai/extension-inference/src/studyProcessing/modelResults/deepCoroSyntaxFixtures';
import { model, translate, translateFrench } from './testSupport';
import { useExecutionResults } from './useExecutionResults';

test('a key result already loaded follows the language of the interface', async () => {
  const loadExecutionResult = jest.fn().mockResolvedValue({
    result: storedDeepCoroSyntaxV620['16.18'],
  });
  const client = { loadExecutionResult } as unknown as ModelExecutionResultClient;
  const execution = model({ modelName: 'DeepCORO-SYNTAX', modelVersion: '6.2.0' });
  const { result, rerender } = renderHook(({ t }) => useExecutionResults(t, client), {
    initialProps: { t: translate },
  });
  act(() => result.current.requestKeyResult(execution));
  await waitFor(() =>
    expect(result.current.keyResult(execution)).toEqual({
      status: 'ready',
      text: 'SYNTAX 23 or more (flagged by the model, to verify) · estimated score 23.0',
    })
  );

  rerender({ t: translateFrench });
  expect(result.current.keyResult(execution)).toEqual({
    status: 'ready',
    text: 'SYNTAX de 23 ou plus (signalé par le modèle, à vérifier) · score estimé 23,0',
  });
  expect(loadExecutionResult).toHaveBeenCalledTimes(1);
});

test('a key result is read by the version of its run', async () => {
  const loadExecutionResult = jest.fn().mockResolvedValue({
    result: { predictions: { syntax: { value: 17.1, band: 'Low (1-22)', bandIndex: 1 } } },
  });
  const client = { loadExecutionResult } as unknown as ModelExecutionResultClient;
  const execution = model({ modelName: 'DeepCORO-SYNTAX', modelVersion: '6.2.0' });
  const { result } = renderHook(() => useExecutionResults(translate, client));
  act(() => result.current.requestKeyResult(execution));
  await waitFor(() =>
    expect(result.current.keyResult(execution)).toEqual({
      status: 'ready',
      text: 'SYNTAX · screening: call not given',
    })
  );
  expect(result.current.keyResult({ ...execution, modelVersion: '6.3.0' })).toEqual({
    status: 'ready',
    text: 'SYNTAX · version not supported by this viewer',
  });
});
