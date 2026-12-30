import React from 'react';
import { act, fireEvent, render, type RenderResult } from '@testing-library/react';
import ViewerModelResultFeedback from './ViewerModelResultFeedback';
import type { ViewerModelResult } from './types';

jest.mock('react-router', () => ({ useNavigate: () => jest.fn() }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en-US' },
  }),
}));
jest.mock('@pacs-ai/ui', () => ({
  Button: ({ children, ...props }: { children?: React.ReactNode }) => (
    <button {...props}>{children}</button>
  ),
}));
jest.mock('@pacs-ai/extension-core/src/api/dto', () => ({
  Error: { UNAUTHORIZED_ACCESS: 'UNAUTHORIZED_ACCESS' },
}));
jest.mock('@pacs-ai/extension-core/src/service/userService', () => ({ logoutUser: jest.fn() }));
jest.mock('@pacs-ai/extension-core/src/providers/AlertProvider', () => ({
  AlertContext: jest.requireActual('react').createContext(jest.fn()),
}));
jest.mock('@pacs-ai/extension-core/src/api/inferenceRepository', () => ({
  __esModule: true,
  default: {
    GetModelFeedbackByModelID: jest.fn(),
    UpdateModelFeedback: jest.fn(),
    RemoveModelFeedback: jest.fn(),
  },
}));
const mockAvailableModels = {
  inferenceAvailableModels: [] as unknown[],
  retiredModels: [] as unknown[],
};
jest.mock('@pacs-ai/extension-core/src/hooks/useAvailableModels', () => ({
  __esModule: true,
  default: () => mockAvailableModels,
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const inferenceRepository = require('@pacs-ai/extension-core/src/api/inferenceRepository').default;

function result(overrides: Partial<ViewerModelResult> = {}): ViewerModelResult {
  return {
    studyInstanceUID: '1.2.3',
    modelName: 'DeepCORO-JEPA',
    modelVersion: '1.3.0',
    modality: 'angiogram',
    modelId: 'firestore-registration-id',
    artifactModelId: 'deepcoro-info',
    containerId: null,
    runId: 'run-1',
    executionId: 'execution-1',
    studyServiceJobId: 'job-1',
    completedAt: '2026-11-10T10:00:00Z',
    trigger: 'VIEWER_REQUEST',
    selectedViews: null,
    reportAvailable: true,
    ...overrides,
  };
}

describe('ViewerModelResultFeedback', () => {
  let renderer: RenderResult | null = null;

  beforeEach(() => {
    mockAvailableModels.inferenceAvailableModels = [];
    inferenceRepository.GetModelFeedbackByModelID.mockReset().mockResolvedValue({ data: null });
    inferenceRepository.UpdateModelFeedback.mockReset().mockResolvedValue({});
    inferenceRepository.RemoveModelFeedback.mockReset().mockResolvedValue({});
  });

  afterEach(() => {
    renderer?.unmount();
    renderer = null;
  });

  async function mount(viewerResult: ViewerModelResult) {
    await act(async () => {
      renderer = render(<ViewerModelResultFeedback result={viewerResult} />);
    });
  }

  test('takes no feedback on a provisional result, and asks for none', async () => {
    await mount(
      result({
        examCoverage: { kind: 'partial', seriesRead: 4, seriesAnnounced: 6, reason: 'early' },
      })
    );
    expect(renderer!.container.innerHTML).toBe('');
    expect(inferenceRepository.GetModelFeedbackByModelID).not.toHaveBeenCalled();
    renderer!.unmount();

    // A coverage that is not "whole" is provisional, whatever else it says.
    await mount(
      result({
        examCoverage: { kind: null, seriesRead: null, seriesAnnounced: null, reason: null },
      })
    );
    expect(renderer!.container.innerHTML).toBe('');
    renderer!.unmount();

    await mount(
      result({
        examCoverage: { kind: 'whole', seriesRead: 6, seriesAnnounced: 6, reason: 'complete_exam' },
      })
    );
    expect(renderer!.container.innerHTML).not.toBe('');
  });

  test('a thumbs-up records the vote on the model version with the report run', async () => {
    await mount(result());

    expect(inferenceRepository.GetModelFeedbackByModelID).toHaveBeenCalledWith({
      modelId: 'deepcoro-info-1.3.0',
      executionId: 'execution-1',
    });

    await act(async () => {
      fireEvent.click(renderer!.getByAltText('Thumbs up icon').closest('button')!);
    });

    expect(inferenceRepository.UpdateModelFeedback).toHaveBeenCalledWith({
      id: null,
      inferenceModelId: 'deepcoro-info',
      modelId: 'deepcoro-info-1.3.0',
      feedbackType: 'APPROVE',
      modelFeedbackAnswers: null,
      runId: 'run-1',
      executionId: 'execution-1',
      studyServiceJobId: 'job-1',
    });
  });

  test.each([
    ['a job without an execution', { runId: null, executionId: null }],
    [
      'a job that names its run and no execution',
      { runId: null, executionId: null, phaseRunId: 'run-9' },
    ],
    // Even if a backend gave it one: the report of another phase takes no vote.
    ['an execution', {}],
  ])('a post-PCI tab has no thumbs and sends no feedback request (%s)', async (_name, ids) => {
    await mount(result({ studyServiceJobId: 'job-post', runPhase: 'post_pci', ...ids }));

    expect(renderer!.queryByTestId('viewer-model-result-feedback')).toBeNull();
    expect(renderer!.container.querySelector('button')).toBeNull();
    expect(inferenceRepository.GetModelFeedbackByModelID).not.toHaveBeenCalled();
    expect(inferenceRepository.UpdateModelFeedback).not.toHaveBeenCalled();
    expect(inferenceRepository.RemoveModelFeedback).not.toHaveBeenCalled();
  });

  // A vote is kept per execution. The diagnostic run study-service planned for a phase has
  // none: no thumbs, no empty slot and no request, which would read a vote on the whole model.
  test('a diagnostic run planned for a phase, without an execution, takes no vote', async () => {
    await mount(
      result({
        runId: null,
        executionId: null,
        trigger: null,
        studyServiceJobId: 'job-planned',
        runPhase: 'diagnostic',
      })
    );

    expect(renderer!.container.innerHTML).toBe('');
    expect(inferenceRepository.GetModelFeedbackByModelID).not.toHaveBeenCalled();
  });

  test('the diagnostic tab of a model with two phases votes as before the phases', async () => {
    const postPci = result({
      runId: null,
      executionId: null,
      studyServiceJobId: 'job-post',
      runPhase: 'post_pci',
    });
    await mount(result({ runPhase: 'diagnostic', phaseResults: [postPci] }));

    expect(inferenceRepository.GetModelFeedbackByModelID.mock.calls).toEqual([
      [{ modelId: 'deepcoro-info-1.3.0', executionId: 'execution-1' }],
    ]);
    inferenceRepository.GetModelFeedbackByModelID.mockResolvedValue({
      data: { id: 'vote-1', feedbackType: 'APPROVE' },
    });
    await act(async () => {
      fireEvent.click(renderer!.getByAltText('Thumbs up icon').closest('button')!);
    });
    expect(inferenceRepository.UpdateModelFeedback.mock.calls).toEqual([
      [
        {
          id: null,
          inferenceModelId: 'deepcoro-info',
          modelId: 'deepcoro-info-1.3.0',
          feedbackType: 'APPROVE',
          modelFeedbackAnswers: null,
          runId: 'run-1',
          executionId: 'execution-1',
          studyServiceJobId: 'job-1',
        },
      ],
    ]);
    await act(async () => {
      fireEvent.click(renderer!.getByAltText('Thumbs up icon').closest('button')!);
    });
    expect(inferenceRepository.RemoveModelFeedback.mock.calls).toEqual([
      [{ modelId: 'deepcoro-info-1.3.0', executionId: 'execution-1' }],
    ]);
  });

  test('a diagnostic job without an execution has no thumbs, as before', async () => {
    await mount(result({ runId: null, executionId: null }));

    expect(renderer!.queryByTestId('viewer-model-result-feedback')).toBeNull();
    expect(inferenceRepository.GetModelFeedbackByModelID).not.toHaveBeenCalled();
  });

  test('uses the matching available model when the result has no artifact model id', async () => {
    mockAvailableModels.inferenceAvailableModels = [
      {
        modelId: 'deepcoro-info',
        containerId: 'container-1',
        modelName: 'DeepCORO-JEPA',
        version: '1.3.0',
        approveFeedbackQuestionnaires: [],
        rejectFeedbackQuestionnaires: [],
      },
    ];
    await mount(result({ artifactModelId: null }));

    expect(renderer!.getByTestId('viewer-model-result-feedback')).toBeTruthy();
    expect(inferenceRepository.GetModelFeedbackByModelID).toHaveBeenCalledWith({
      modelId: 'deepcoro-info-1.3.0',
      executionId: 'execution-1',
    });
  });

  const submitButton = () => renderer!.getByText('Submit').closest('button')!;
  const reasonOptions = () => renderer!.getAllByRole('radio');

  test('thumbs down with no configured questionnaire asks for one of the six reasons', async () => {
    await mount(result());

    await act(async () => {
      fireEvent.click(renderer!.getByAltText('Thumbs down icon').closest('button')!);
    });

    expect(renderer!.getByText('Why did you reject this output?')).toBeTruthy();
    expect(reasonOptions().map(option => option.textContent)).toEqual([
      'Missed a clinically relevant finding',
      'Measurement disagrees with my read',
      'Report text unclear or verbose',
      'Wrong series or laterality',
      'Took too long to return',
      'Other',
    ]);
    expect(submitButton().disabled).toBe(true);
    expect(inferenceRepository.UpdateModelFeedback).not.toHaveBeenCalled();

    // Submitting without a reason casts no vote.
    await act(async () => {
      fireEvent.submit(submitButton().closest('form')!);
    });
    expect(inferenceRepository.UpdateModelFeedback).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(renderer!.getByText('Wrong series or laterality'));
    });
    expect(submitButton().disabled).toBe(false);

    await act(async () => {
      fireEvent.click(submitButton());
    });

    expect(inferenceRepository.UpdateModelFeedback).toHaveBeenCalledWith({
      id: null,
      inferenceModelId: 'deepcoro-info',
      modelId: 'deepcoro-info-1.3.0',
      feedbackType: 'REJECT',
      runId: 'run-1',
      executionId: 'execution-1',
      studyServiceJobId: 'job-1',
      modelFeedbackAnswers: [
        {
          questionnaireId: 'default-reject-reason',
          questionnaireQuestion: 'Why did you reject this output?',
          questionnaireAnswerIds: ['wrong-series-laterality'],
          questionnaireAnswers: ['Wrong series or laterality'],
        },
      ],
    });
  });

  test('the model questions follow the default reason', async () => {
    mockAvailableModels.inferenceAvailableModels = [
      {
        modelId: 'deepcoro-info',
        modelName: 'DeepCORO-JEPA',
        version: '1.3.0',
        approveFeedbackQuestionnaires: [],
        rejectFeedbackQuestionnaires: [
          {
            id: 'vessel',
            type: 'TEXT',
            questionEn: 'Which vessel?',
            questionFr: 'Quel vaisseau?',
            answerOptionsEn: null,
            answerOptionsFr: null,
          },
        ],
      },
    ];
    await mount(result({ artifactModelId: null }));

    await act(async () => {
      fireEvent.click(renderer!.getByAltText('Thumbs down icon').closest('button')!);
    });

    const text = renderer!.container.ownerDocument.body.textContent ?? '';
    expect(text.indexOf('Why did you reject this output?')).toBeLessThan(
      text.indexOf('Which vessel?')
    );
    expect(reasonOptions()).toHaveLength(6);
  });

  test('closing the reason modal casts no vote', async () => {
    await mount(result());

    await act(async () => {
      fireEvent.click(renderer!.getByAltText('Thumbs down icon').closest('button')!);
    });
    await act(async () => {
      fireEvent.click(renderer!.getByAltText('Close icon').closest('button')!);
    });

    expect(renderer!.queryByText('Why did you reject this output?')).toBeNull();
    expect(inferenceRepository.UpdateModelFeedback).not.toHaveBeenCalled();
  });

  test('a failed vote preserves the reason so the reader can retry', async () => {
    inferenceRepository.UpdateModelFeedback.mockRejectedValueOnce(new Error('offline'));
    await mount(result());
    fireEvent.click(renderer!.getByAltText('Thumbs down icon').closest('button')!);
    fireEvent.click(renderer!.getByText('Other'));
    await act(async () => {
      fireEvent.click(submitButton());
    });
    expect(renderer!.getByRole('alert').textContent).toBe('FeedbackSaveFailed');
    expect(renderer!.getByText('Other').closest('button')!.getAttribute('aria-checked')).toBe(
      'true'
    );
    await act(async () => {
      fireEvent.click(submitButton());
    });
    expect(inferenceRepository.UpdateModelFeedback).toHaveBeenCalledTimes(2);
  });

  test('a failed removal keeps the current vote for retry', async () => {
    inferenceRepository.GetModelFeedbackByModelID.mockResolvedValue({
      data: { id: 'vote', feedbackType: 'APPROVE' },
    });
    inferenceRepository.RemoveModelFeedback.mockRejectedValueOnce(new Error('offline'));
    await mount(result());
    const button = renderer!.getByAltText('Thumbs up icon').closest('button')!;
    await act(async () => {
      fireEvent.click(button);
    });
    await act(async () => {
      fireEvent.click(button);
    });
    expect(inferenceRepository.RemoveModelFeedback).toHaveBeenCalledTimes(2);
    expect(inferenceRepository.UpdateModelFeedback).not.toHaveBeenCalled();
  });

  test('removing a vote is scoped to the report', async () => {
    inferenceRepository.GetModelFeedbackByModelID.mockResolvedValue({
      data: { id: 'vote-1', feedbackType: 'APPROVE' },
    });
    await mount(result());

    await act(async () => {
      fireEvent.click(renderer!.getByAltText('Thumbs up icon').closest('button')!);
    });

    expect(inferenceRepository.RemoveModelFeedback).toHaveBeenCalledWith({
      modelId: 'deepcoro-info-1.3.0',
      executionId: 'execution-1',
    });
  });

  test('does not read a model-wide vote for an unlinked stored report', async () => {
    await mount(result({ executionId: null }));
    expect(renderer!.container.innerHTML).toBe('');
    expect(inferenceRepository.GetModelFeedbackByModelID).not.toHaveBeenCalled();
  });

  test('renders nothing when the model cannot be resolved', async () => {
    await mount(result({ artifactModelId: null }));

    expect(renderer!.container.innerHTML).toBe('');
    expect(inferenceRepository.GetModelFeedbackByModelID).not.toHaveBeenCalled();
  });
});
