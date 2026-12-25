import type { ModelExecutionResult } from '@pacs-ai/extension-core/src/studyProcessing/types';
import {
  MED_GEMMA_MODEL_NAME,
  type MedGemmaResultPayload,
  parseMedGemmaResultPayload,
} from './medGemmaContract';
import {
  CARDIO_SYNTAX_MODEL_NAME,
  CARDIO_SYNTAX_SUPPORTED_MODEL_VERSIONS,
  type CardioSyntaxResultPayload,
  parseCardioSyntaxResultPayload,
} from './cardioSyntaxContract';
import {
  CATH_EF_CLIP_MODEL_NAME,
  CATH_EF_CLIP_SUPPORTED_MODEL_VERSIONS,
  type CathEfClipResultPayload,
  parseCathEfClipResultPayload,
} from './cathEfClipContract';
import {
  CATH_EF_MODEL_NAME,
  CATH_EF_SUPPORTED_MODEL_VERSIONS,
  type CathEfResultPayload,
  parseCathEfResultPayload,
} from './cathEfContract';
import {
  DEEP_CORO_CLIP_MODEL_NAMES,
  DEEP_CORO_CLIP_SUPPORTED_MODEL_VERSIONS,
  type DeepCoroClipResultPayload,
  parseDeepCoroClipResultPayload,
} from './deepCoroClipContract';
import {
  DEEP_CORO_CTO_MODEL_NAME,
  DEEP_CORO_CTO_SUPPORTED_MODEL_VERSIONS,
  type DeepCoroCtoResultPayload,
  parseDeepCoroCtoResultPayload,
} from './deepCoroCtoContract';
import {
  DEEP_CORO_MACE_MODEL_NAMES,
  DEEP_CORO_MACE_SUPPORTED_MODEL_VERSIONS,
  type DeepCoroMaceResultPayload,
  parseDeepCoroMaceResultPayload,
} from './deepCoroMaceContract';
import {
  DEEP_CORO_SYNTAX_MODEL_NAME,
  DEEP_CORO_SYNTAX_SUPPORTED_MODEL_VERSIONS,
  type DeepCoroSyntaxCallReading,
  type DeepCoroSyntaxResultPayload,
  isScaledDeepCoroSyntaxVersion,
  parseDeepCoroSyntaxResultPayload,
  readDeepCoroSyntaxCall,
} from './deepCoroSyntaxContract';
import {
  DEEP_RV_CLIP_MODEL_NAME,
  DEEP_RV_CLIP_SUPPORTED_MODEL_VERSIONS,
  type DeepRVClipResultPayload,
  parseDeepRVClipResultPayload,
} from './deepRVClipContract';
import {
  DEEP_RV_MODEL_NAME,
  DEEP_RV_SUPPORTED_MODEL_VERSIONS,
  type DeepRVResultPayload,
  parseDeepRVResultPayload,
} from './deepRVContract';
import {
  ECHO_PRIME_MODEL_NAME,
  ECHO_PRIME_SUPPORTED_MODEL_VERSIONS,
  type EchoPrimeResultPayload,
  parseEchoPrimeResultPayload,
} from './echoPrimeContract';
import {
  ECHO_SR_MODEL_NAME,
  isSupportedEchoSrVersion,
  type EchoSrResultPayload,
  parseEchoSrResultPayload,
} from './echoSrContract';
import {
  ECHO_ALIGN_MODEL_NAME,
  isEchoAlignModelName,
  isSupportedEchoAlignVersion,
  type EchoAlignResultPayload,
  parseEchoAlignResultPayload,
} from './echoAlignContract';
import {
  PAN_ECHO_MODEL_NAME,
  isSupportedPanEchoVersion,
  type PanEchoResultPayload,
  parsePanEchoResultPayload,
} from './panEchoContract';

interface ModelResultRendererContext {
  modelName: string;
  modelVersion: string | null;
  result: unknown;
}

export type ResolvedModelResultRenderer =
  | {
      kind: 'cardiosyntax';
      payload: CardioSyntaxResultPayload;
    }
  | {
      kind: 'cathef-clip';
      payload: CathEfClipResultPayload;
    }
  | {
      kind: 'cathef';
      payload: CathEfResultPayload;
    }
  | {
      kind: 'deepcoro-clip';
      payload: DeepCoroClipResultPayload;
    }
  | {
      kind: 'deepcoro-cto';
      payload: DeepCoroCtoResultPayload;
    }
  | {
      kind: 'deepcoro-mace';
      payload: DeepCoroMaceResultPayload;
    }
  | {
      kind: 'deepcoro-syntax';
      payload: DeepCoroSyntaxResultPayload;
    }
  | {
      kind: 'deepcoro-syntax-call';
      payload: DeepCoroSyntaxCallReading;
    }
  | {
      kind: 'deeprv-clip';
      payload: DeepRVClipResultPayload;
    }
  | {
      kind: 'deeprv';
      payload: DeepRVResultPayload;
    }
  | {
      kind: 'panecho';
      payload: PanEchoResultPayload;
    }
  | {
      kind: 'echoalign';
      payload: EchoAlignResultPayload;
    }
  | {
      kind: 'echoprime';
      payload: EchoPrimeResultPayload;
    }
  | {
      kind: 'medgemma';
      payload: MedGemmaResultPayload;
    }
  | {
      kind: 'echo-sr';
      payload: EchoSrResultPayload;
    }
  | {
      kind: 'unsupported';
      modelName: string;
      modelVersion: string | null;
      payload: unknown;
      reason: 'payload' | 'version';
    }
  | {
      kind: 'generic';
      payload: unknown;
    };

interface ModelResultRendererAdapter {
  matches(context: ModelResultRendererContext): boolean;
  resolve(context: ModelResultRendererContext): ResolvedModelResultRenderer | null;
}

const cardioSyntaxAdapter: ModelResultRendererAdapter = {
  matches: ({ modelName, modelVersion }) =>
    modelName === CARDIO_SYNTAX_MODEL_NAME &&
    CARDIO_SYNTAX_SUPPORTED_MODEL_VERSIONS.some(version => version === modelVersion),
  resolve: ({ result }) => {
    const payload = parseCardioSyntaxResultPayload(result);
    return payload ? { kind: 'cardiosyntax', payload } : null;
  },
};

const cathEfClipAdapter: ModelResultRendererAdapter = {
  matches: ({ modelName, modelVersion }) =>
    modelName === CATH_EF_CLIP_MODEL_NAME &&
    CATH_EF_CLIP_SUPPORTED_MODEL_VERSIONS.some(version => version === modelVersion),
  resolve: ({ result }) => {
    const payload = parseCathEfClipResultPayload(result);
    return payload ? { kind: 'cathef-clip', payload } : null;
  },
};

const cathEfAdapter: ModelResultRendererAdapter = {
  matches: ({ modelName, modelVersion }) =>
    modelName === CATH_EF_MODEL_NAME &&
    CATH_EF_SUPPORTED_MODEL_VERSIONS.some(version => version === modelVersion),
  resolve: ({ result }) => {
    const payload = parseCathEfResultPayload(result);
    return payload ? { kind: 'cathef', payload } : null;
  },
};

const deepCoroClipAdapter: ModelResultRendererAdapter = {
  matches: ({ modelName, modelVersion }) =>
    DEEP_CORO_CLIP_MODEL_NAMES.some(name => name === modelName) &&
    DEEP_CORO_CLIP_SUPPORTED_MODEL_VERSIONS.some(version => version === modelVersion),
  resolve: ({ result }) => {
    const payload = parseDeepCoroClipResultPayload(result);
    return payload ? { kind: 'deepcoro-clip', payload } : null;
  },
};

const deepCoroCtoAdapter: ModelResultRendererAdapter = {
  matches: ({ modelName, modelVersion }) =>
    modelName === DEEP_CORO_CTO_MODEL_NAME &&
    DEEP_CORO_CTO_SUPPORTED_MODEL_VERSIONS.some(version => version === modelVersion),
  resolve: ({ result }) => {
    const payload = parseDeepCoroCtoResultPayload(result);
    return payload ? { kind: 'deepcoro-cto', payload } : null;
  },
};

const deepCoroMaceAdapter: ModelResultRendererAdapter = {
  matches: ({ modelName, modelVersion }) =>
    DEEP_CORO_MACE_MODEL_NAMES.some(name => name === modelName) &&
    DEEP_CORO_MACE_SUPPORTED_MODEL_VERSIONS.some(version => version === modelVersion),
  resolve: ({ result }) => {
    const payload = parseDeepCoroMaceResultPayload(result);
    return payload ? { kind: 'deepcoro-mace', payload } : null;
  },
};

// Any version: 6.2.x by its own reader, and an earlier result whose number contradicts its call.
const deepCoroSyntaxCallAdapter: ModelResultRendererAdapter = {
  matches: ({ modelName, modelVersion, result }) => {
    if (modelName !== DEEP_CORO_SYNTAX_MODEL_NAME) {
      return false;
    }
    const reading = readDeepCoroSyntaxCall(result, modelVersion);
    return reading !== null && (!reading.scaled || isScaledDeepCoroSyntaxVersion(modelVersion));
  },
  resolve: ({ result, modelVersion }) => {
    const payload = readDeepCoroSyntaxCall(result, modelVersion);
    return payload ? { kind: 'deepcoro-syntax-call', payload } : null;
  },
};

const deepCoroSyntaxAdapter: ModelResultRendererAdapter = {
  matches: ({ modelName, modelVersion }) =>
    modelName === DEEP_CORO_SYNTAX_MODEL_NAME &&
    DEEP_CORO_SYNTAX_SUPPORTED_MODEL_VERSIONS.some(version => version === modelVersion),
  resolve: ({ result }) => {
    const payload = parseDeepCoroSyntaxResultPayload(result);
    return payload ? { kind: 'deepcoro-syntax', payload } : null;
  },
};

const deepRVClipAdapter: ModelResultRendererAdapter = {
  matches: ({ modelName, modelVersion }) =>
    modelName === DEEP_RV_CLIP_MODEL_NAME &&
    DEEP_RV_CLIP_SUPPORTED_MODEL_VERSIONS.some(version => version === modelVersion),
  resolve: ({ result }) => {
    const payload = parseDeepRVClipResultPayload(result);
    return payload ? { kind: 'deeprv-clip', payload } : null;
  },
};

const deepRVAdapter: ModelResultRendererAdapter = {
  matches: ({ modelName, modelVersion }) =>
    modelName === DEEP_RV_MODEL_NAME &&
    DEEP_RV_SUPPORTED_MODEL_VERSIONS.some(version => version === modelVersion),
  resolve: ({ result }) => {
    const payload = parseDeepRVResultPayload(result);
    return payload ? { kind: 'deeprv', payload } : null;
  },
};

const panEchoAdapter: ModelResultRendererAdapter = {
  matches: ({ modelName, modelVersion }) =>
    modelName === PAN_ECHO_MODEL_NAME && isSupportedPanEchoVersion(modelVersion),
  resolve: ({ result }) => {
    const payload = parsePanEchoResultPayload(result);
    return payload ? { kind: 'panecho', payload } : null;
  },
};

const echoAlignAdapter: ModelResultRendererAdapter = {
  matches: ({ modelName, modelVersion }) =>
    isEchoAlignModelName(modelName) && isSupportedEchoAlignVersion(modelVersion),
  resolve: ({ result }) => {
    const payload = parseEchoAlignResultPayload(result);
    return payload ? { kind: 'echoalign', payload } : null;
  },
};

const echoPrimeAdapter: ModelResultRendererAdapter = {
  matches: ({ modelName, modelVersion }) =>
    modelName === ECHO_PRIME_MODEL_NAME &&
    ECHO_PRIME_SUPPORTED_MODEL_VERSIONS.some(version => version === modelVersion),
  resolve: ({ result }) => {
    const payload = parseEchoPrimeResultPayload(result);
    return payload ? { kind: 'echoprime', payload } : null;
  },
};

const echoSrAdapter: ModelResultRendererAdapter = {
  matches: ({ modelName, modelVersion }) =>
    modelName === ECHO_SR_MODEL_NAME && isSupportedEchoSrVersion(modelVersion),
  resolve: ({ result }) => {
    const payload = parseEchoSrResultPayload(result);
    return payload ? { kind: 'echo-sr', payload } : null;
  },
};

// Any MedGemma 1.5.x: the text format is the same across versions.
const medGemmaAdapter: ModelResultRendererAdapter = {
  matches: ({ modelName }) => modelName === MED_GEMMA_MODEL_NAME,
  resolve: ({ result }) => {
    const payload = parseMedGemmaResultPayload(result);
    return payload ? { kind: 'medgemma', payload } : null;
  },
};

const modelResultRendererAdapters: readonly ModelResultRendererAdapter[] = [
  cardioSyntaxAdapter,
  cathEfClipAdapter,
  cathEfAdapter,
  deepCoroClipAdapter,
  deepCoroCtoAdapter,
  deepCoroMaceAdapter,
  deepCoroSyntaxCallAdapter,
  deepCoroSyntaxAdapter,
  deepRVClipAdapter,
  deepRVAdapter,
  panEchoAdapter,
  echoAlignAdapter,
  echoPrimeAdapter,
  echoSrAdapter,
  medGemmaAdapter,
];

export function resolveModelResultRenderer(
  result: Pick<ModelExecutionResult, 'modelName' | 'modelVersion' | 'result'>
): ResolvedModelResultRenderer {
  const context: ModelResultRendererContext = {
    modelName: result.modelName,
    modelVersion: result.modelVersion,
    result: result.result,
  };

  const adapter = modelResultRendererAdapters.find(candidate => candidate.matches(context));
  if (adapter) {
    try {
      const resolved = adapter.resolve(context);
      if (resolved) {
        return resolved;
      }
    } catch {
      // Model adapters are optional presentation enhancements. Their failures must not hide data.
    }
  }

  const knownEchoModel =
    context.modelName === PAN_ECHO_MODEL_NAME ||
    context.modelName === ECHO_PRIME_MODEL_NAME ||
    isEchoAlignModelName(context.modelName);
  if (knownEchoModel) {
    return {
      kind: 'unsupported',
      modelName: context.modelName,
      modelVersion: context.modelVersion,
      payload: context.result,
      reason: adapter ? 'payload' : 'version',
    };
  }

  return { kind: 'generic', payload: result.result };
}
