import React from 'react';
import { useTranslation } from 'react-i18next';
import { GenericModelResult } from '../GenericModelResult';
import type { DeepCoroSyntaxCall, DeepCoroSyntaxCallReading } from './deepCoroSyntaxContract';

export interface DeepCoroSyntaxCallResultProps {
  reading: DeepCoroSyntaxCallReading;
  /** The stored result, one click away as raw data. */
  result: unknown;
}

// The colours of the model's own page: they follow the call, never the number.
const CALL_CLASSES: Record<DeepCoroSyntaxCall, string> = {
  negative: 'border-l-[#27ae60]',
  intermediate_or_higher: 'border-l-[#e67e22]',
  high: 'border-l-[#c0392b]',
};

const SUMMARY_CLASS =
  'cursor-pointer select-none text-sm font-bold text-[#78b7f5] focus:outline-none focus:ring-2 focus:ring-[#78b7f5]';

/** The class the model screened for, then the score. */
export function DeepCoroSyntaxCallResult({ reading, result }: DeepCoroSyntaxCallResultProps) {
  const { t, i18n } = useTranslation('StudyList');
  const format = new Intl.NumberFormat(i18n?.language, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format;

  const lead = () => {
    switch (reading.call) {
      case null:
        return t('ProcessingDeepCoroSyntaxCallMissing', {
          defaultValue: 'SYNTAX screening: call not given',
        });
      case 'negative':
        return t('ProcessingDeepCoroSyntaxCallUnder23', { defaultValue: 'SYNTAX score under 23' });
      case 'high':
        return t('ProcessingDeepCoroSyntaxCallAtLeast33', {
          defaultValue: 'SYNTAX score 33 or more (flagged by the model, to verify)',
        });
      default:
        return t('ProcessingDeepCoroSyntaxCallAtLeast23', {
          defaultValue: 'SYNTAX score 23 or more (flagged by the model, to verify)',
        });
    }
  };

  const estimate = () => {
    if (reading.scaled === false) {
      return t('ProcessingDeepCoroSyntaxEstimateAtLeast23', {
        estimate: format(reading.estimate),
        defaultValue: "Estimated score: at least 23 (model's estimate {{estimate}})",
      });
    }
    if (reading.score === null) {
      return null;
    }
    // 0 has no sides to tell apart; it says nothing about lesions, so neither does the card.
    const score = reading.score === 0 ? '0' : format(reading.score);
    return reading.sides && reading.score > 0
      ? t('ProcessingDeepCoroSyntaxEstimateSides', {
          score,
          left: format(reading.sides.left),
          right: format(reading.sides.right),
          defaultValue: 'Estimated score: {{score}} (left {{left}} + right {{right}})',
        })
      : t('ProcessingDeepCoroSyntaxEstimate', {
          score,
          defaultValue: 'Estimated score: {{score}}',
        });
  };

  const estimateText = estimate();
  // Before 6.2.0, what the model's own page says of such a result, in the words of its version.
  const earlier = reading.scaled === false ? reading : null;
  const limits = earlier?.sumOfSides
    ? t('ProcessingDeepCoroSyntaxLimitsSum', {
        defaultValue:
          'Triage aid: modest positive predictive value, biased downward in occlusive and multivessel disease. This sum has not been evaluated against the reference score. The model does not check that both coronary arteries were filmed. If one was not, its score is not based on images of it, and the total is not reliable.',
      })
    : t('ProcessingDeepCoroSyntaxLimitsEarlier', {
        defaultValue:
          'This estimate is a triage aid: its positive predictive value is modest, and it is biased downward in occlusive and multivessel disease.',
      });

  const advice = reading.scaled
    ? reading.advice[i18n?.language?.toLowerCase().startsWith('fr') ? 'fr' : 'en']
    : t('ProcessingDeepCoroSyntaxCallConfirm', {
        defaultValue:
          'Confirm against the images before any decision; if confirmed, refer to the Heart Team.',
      });

  return (
    <section aria-labelledby="deepcoro-syntax-call-title">
      <h3
        id="deepcoro-syntax-call-title"
        className="mb-3 text-sm font-bold uppercase tracking-wide text-[#c5cbc5]"
      >
        {t('ProcessingDeepCoroSyntaxTitle', { defaultValue: 'DeepCORO-SYNTAX estimates' })}
      </h3>
      <div
        className={`rounded-lg border border-l-8 border-white/10 bg-white/[0.03] px-4 py-4 ${reading.call ? CALL_CLASSES[reading.call] : 'border-l-white/40'}`}
        data-testid="deepcoro-syntax-call"
        data-call={reading.call ?? 'missing'}
      >
        <p className="text-lg font-bold text-white">{lead()}</p>
        {estimateText && <p className="mt-2 text-base text-white">{estimateText}</p>}
        {earlier?.sides && (
          <p className="mt-1 text-sm text-white">
            {t('ProcessingDeepCoroSyntaxEarlierSides', {
              left: format(earlier.sides.left),
              right: format(earlier.sides.right),
              defaultValue: "Model's estimate: left {{left}}, right {{right}}",
            })}
          </p>
        )}
        {earlier && earlier.separateTotal !== null && (
          <p className="mt-1 text-sm text-white">
            {t('ProcessingDeepCoroSyntaxSeparateTotal', {
              total: format(earlier.separateTotal),
              defaultValue: "Model's separate total: {{total}}",
            })}
          </p>
        )}
        {advice && <p className="mt-3 text-sm leading-5 text-[#c5cbc5]">{advice}</p>}
        {earlier && (
          <p
            className="mt-2 text-sm leading-5 text-[#c5cbc5]"
            data-testid="deepcoro-syntax-call-limits"
          >
            {limits}
          </p>
        )}
      </div>
      {reading.scaled && reading.modelSum !== null && (
        <details
          className="mt-4"
          data-testid="deepcoro-syntax-call-method"
        >
          <summary className={SUMMARY_CLASS}>
            {t('ProcessingDeepCoroSyntaxMethod', { defaultValue: 'Method' })}
          </summary>
          <p className="mt-2 text-xs leading-5 text-[#c5cbc5]">
            {t('ProcessingDeepCoroSyntaxMethodScaled', {
              sum: format(reading.modelSum),
              defaultValue:
                "The score is scaled so that the model's screening cut-offs fall at 23 and 33. The model's own sum: {{sum}}.",
            })}
          </p>
        </details>
      )}
      <p
        className="mt-4 text-xs leading-5 text-[#9fa89f]"
        role="note"
      >
        {t('ProcessingDeepCoroSyntaxCallNote', {
          defaultValue:
            'Research use only. This modified SYNTAX estimate must be confirmed by image review before use.',
        })}
      </p>
      <details
        className="mt-4"
        data-testid="deepcoro-syntax-call-raw"
      >
        <summary className={SUMMARY_CLASS}>
          {t('ProcessingReadableResultRaw', { defaultValue: 'Raw data' })}
        </summary>
        <div className="mt-3">
          <GenericModelResult value={result} />
        </div>
      </details>
    </section>
  );
}

export default DeepCoroSyntaxCallResult;
