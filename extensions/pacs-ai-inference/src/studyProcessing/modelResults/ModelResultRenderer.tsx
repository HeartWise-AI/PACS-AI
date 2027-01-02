import React, { useMemo } from 'react';
import type { ModelExecutionResult } from '@pacs-ai/extension-core/src/studyProcessing/types';
import { withoutModelFlagIn } from '@pacs-ai/extension-core/src/utils/modelFlag';
import { ReadableOrGenericModelResult } from '../ReadableModelResult';
import { CardioSyntaxResult } from './CardioSyntaxResult';
import { CathEfClipResult } from './CathEfClipResult';
import { CathEfResult } from './CathEfResult';
import { DeepCoroClipResult } from './DeepCoroClipResult';
import { DeepCoroCtoResult } from './DeepCoroCtoResult';
import { DeepCoroMaceResult } from './DeepCoroMaceResult';
import { withDeepCoroSyntaxCategory } from './deepCoroSyntaxContract';
import { DeepCoroSyntaxCallResult } from './DeepCoroSyntaxCallResult';
import { DeepCoroSyntaxResult } from './DeepCoroSyntaxResult';
import { DeepRVClipResult } from './DeepRVClipResult';
import { DeepRVResult } from './DeepRVResult';
import { EchoAlignResult } from './EchoAlignResult';
import { EchoNotAssessedResult, EchoResultFailed } from './EchoNotAssessedResult';
import { EchoMeasuredNotReadNotice, EchoPrimeResult, isMeasuredUnread } from './EchoPrimeResult';
import { ECHO_PRIME_MODEL_NAME } from './echoPrimeContract';
import { MedGemmaResult } from './MedGemmaResult';
import { EchoSrResult } from './EchoSrResult';
import type { EchoSrNotRead, EchoSrResultPayload } from './echoSrContract';
import { isEchoAlignModelName } from './echoAlignContract';
import { PAN_ECHO_MODEL_NAME } from './panEchoContract';
import { PanEchoResult } from './PanEchoResult';
import { UnsupportedModelResult } from './UnsupportedModelResult';
import { resolveModelResultRenderer } from './modelResultRendererRegistry';

interface ModelResultRendererBoundaryProps {
  children: React.ReactNode;
  fallback: React.ReactNode;
  resetKey: string;
}

interface ModelResultRendererBoundaryState {
  failed: boolean;
}

export class ModelResultRendererBoundary extends React.Component<
  ModelResultRendererBoundaryProps,
  ModelResultRendererBoundaryState
> {
  state: ModelResultRendererBoundaryState = { failed: false };

  static getDerivedStateFromError(): ModelResultRendererBoundaryState {
    return { failed: true };
  }

  componentDidUpdate(previousProps: ModelResultRendererBoundaryProps) {
    if (this.state.failed && previousProps.resetKey !== this.props.resetKey) {
      this.setState({ failed: false });
    }
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export interface ModelResultRendererProps {
  result: ModelExecutionResult;
  // Echo AI results (PanEcho, EchoAlign, EchoPrime): the study's measured SR values, shown first in each
  // section of the structured report, and the DICOM PatientSex for sex-specific cut-offs.
  measured?: EchoSrResultPayload | EchoSrNotRead | null;
  patientSex?: string | null;
}

export function ModelResultRenderer({
  result: stored,
  measured = null,
  patientSex = null,
}: ModelResultRendererProps) {
  // The raw data too, in the shapes that withoutModelFlag knows; any other text is as stored.
  const result = useMemo(
    () => ({ ...stored, result: withoutModelFlagIn(stored.result) }),
    [stored]
  );
  const resolved = resolveModelResultRenderer(result);
  // Flat data is shown as readable tables; the generic tree stays available.
  const genericFallback = (
    <ReadableOrGenericModelResult
      value={result.result}
      readableValue={withDeepCoroSyntaxCategory(result.modelName, result.result)}
    />
  );

  if (resolved.kind === 'generic') {
    return genericFallback;
  }

  const resetKey = JSON.stringify([result.runId, result.executionId]);
  const echoFamily =
    result.modelName === PAN_ECHO_MODEL_NAME
      ? 'PanEcho'
      : isEchoAlignModelName(result.modelName)
        ? 'EchoAlign'
        : null;
  const echoFailed = (
    <EchoResultFailed
      modelName={result.modelName}
      modelVersion={result.modelVersion}
    />
  );

  if (
    resolved.kind === 'unsupported' &&
    result.modelName === ECHO_PRIME_MODEL_NAME &&
    (resolved.reason === 'payload' || isMeasuredUnread(measured))
  ) {
    return (
      <>
        <EchoMeasuredNotReadNotice measured={measured} />
        {echoFailed}
        {!isMeasuredUnread(measured) && (
          <div className="mt-4">
            <UnsupportedModelResult
              modelName={resolved.modelName}
              modelVersion={resolved.modelVersion}
              payload={resolved.payload}
              reason={resolved.reason}
            />
          </div>
        )}
      </>
    );
  }

  if (resolved.kind === 'unsupported') {
    return echoFamily ? (
      <ModelResultRendererBoundary
        fallback={echoFailed}
        resetKey={resetKey}
      >
        <EchoNotAssessedResult
          family={echoFamily}
          modelName={result.modelName}
          modelVersion={result.modelVersion}
          status={result.status}
          payload={result.result}
          reason={resolved.reason}
          measured={measured}
          patientSex={patientSex}
        />
      </ModelResultRendererBoundary>
    ) : (
      <UnsupportedModelResult
        modelName={resolved.modelName}
        modelVersion={resolved.modelVersion}
        payload={resolved.payload}
        reason={resolved.reason}
      />
    );
  }

  let customResult: React.ReactNode = genericFallback;
  switch (resolved.kind) {
    case 'cardiosyntax':
      customResult = <CardioSyntaxResult payload={resolved.payload} />;
      break;
    case 'cathef-clip':
      customResult = <CathEfClipResult payload={resolved.payload} />;
      break;
    case 'cathef':
      customResult = <CathEfResult payload={resolved.payload} />;
      break;
    case 'deepcoro-clip':
      customResult = <DeepCoroClipResult payload={resolved.payload} />;
      break;
    case 'deepcoro-cto':
      customResult = <DeepCoroCtoResult payload={resolved.payload} />;
      break;
    case 'deepcoro-mace':
      customResult = <DeepCoroMaceResult payload={resolved.payload} />;
      break;
    case 'deepcoro-syntax':
      customResult = <DeepCoroSyntaxResult payload={resolved.payload} />;
      break;
    case 'deepcoro-syntax-call':
      customResult = (
        <DeepCoroSyntaxCallResult
          reading={resolved.payload}
          result={result.result}
        />
      );
      break;
    case 'deeprv-clip':
      customResult = <DeepRVClipResult payload={resolved.payload} />;
      break;
    case 'deeprv':
      customResult = <DeepRVResult payload={resolved.payload} />;
      break;
    case 'panecho':
      customResult = (
        <PanEchoResult
          payload={resolved.payload}
          modelName={result.modelName}
          modelVersion={result.modelVersion}
          status={result.status}
          measured={measured}
          patientSex={patientSex}
        />
      );
      break;
    case 'echoalign':
      customResult = (
        <EchoAlignResult
          payload={resolved.payload}
          modelName={result.modelName}
          modelVersion={result.modelVersion}
          status={result.status}
          measured={measured}
          patientSex={patientSex}
        />
      );
      break;
    case 'echo-sr':
      customResult = (
        <EchoSrResult
          payload={resolved.payload}
          modelVersion={result.modelVersion}
        />
      );
      break;
    case 'medgemma':
      customResult = (
        <MedGemmaResult
          payload={resolved.payload}
          modelVersion={result.modelVersion}
        />
      );
      break;
    case 'echoprime':
      customResult = (
        <EchoPrimeResult
          payload={resolved.payload}
          modelName={result.modelName}
          modelVersion={result.modelVersion}
          status={result.status}
          measured={measured}
        />
      );
      break;
  }

  const boundaryFallback =
    resolved.kind === 'panecho' || resolved.kind === 'echoalign' ? (
      echoFailed
    ) : resolved.kind === 'echoprime' ? (
      <UnsupportedModelResult
        modelName={result.modelName}
        modelVersion={result.modelVersion}
        payload={result.result}
        reason="renderer"
      />
    ) : resolved.kind === 'deepcoro-syntax-call' ? (
      // Not the readable tables: they print the stored category that the card replaces.
      <DeepCoroSyntaxCallResult
        reading={{ kind: 'not-shown', reason: 'unreadable' }}
        result={result.result}
      />
    ) : (
      genericFallback
    );

  return (
    <ModelResultRendererBoundary
      fallback={boundaryFallback}
      resetKey={resetKey}
    >
      {customResult}
    </ModelResultRendererBoundary>
  );
}

export default ModelResultRenderer;
