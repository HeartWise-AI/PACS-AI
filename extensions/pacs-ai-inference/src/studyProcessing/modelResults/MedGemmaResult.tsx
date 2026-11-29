import React from 'react';
import { useTranslation } from 'react-i18next';
import type { MedGemmaResultPayload } from './medGemmaContract';

export interface MedGemmaResultProps {
  payload: MedGemmaResultPayload;
  modelVersion: string | null;
}

/** MedGemma's chest radiograph description, formatted (labelled findings, the model's note). */
export function MedGemmaResult({ payload, modelVersion }: MedGemmaResultProps) {
  const { t } = useTranslation('StudyList');
  return (
    <section
      aria-labelledby="medgemma-result-title"
      data-testid="medgemma-result"
      className="flex flex-col gap-4"
    >
      <header>
        <h3
          id="medgemma-result-title"
          className="text-sm font-bold uppercase tracking-wide text-[#c5cbc5]"
        >
          {t('ProcessingMedGemmaTitle', {
            defaultValue: 'Chest radiograph description (MedGemma {{version}})',
            version: modelVersion ?? '',
          })}
        </h3>
        <p
          className="mt-2 rounded-md border border-[#6b5a2a] bg-[#2b2615] px-3 py-2 text-xs text-[#f1d98a]"
          data-testid="medgemma-banner"
        >
          {t('ProcessingMedGemmaBanner', {
            defaultValue:
              'Generative AI description, not a diagnosis: it must be read by a radiologist.',
          })}
        </p>
      </header>
      {payload.intro.length > 0 && (
        <div className="flex flex-col gap-1 text-sm text-[#dfe4de]">
          {payload.intro.map((line, index) => (
            <p key={`intro-${index}`}>{line}</p>
          ))}
        </div>
      )}
      {payload.findings.length > 0 && (
        <div>
          <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#a9b0a8]">
            {t('ProcessingMedGemmaFindings', { defaultValue: 'Findings' })}
          </h4>
          <ul
            className="flex flex-col gap-2"
            data-testid="medgemma-findings"
          >
            {payload.findings.map((finding, index) => (
              <li
                key={`finding-${index}`}
                className="rounded-md bg-[#262b2d] px-3 py-2 text-sm text-[#dfe4de]"
              >
                {finding.label && (
                  <span className="mr-1 font-semibold text-white">{finding.label} :</span>
                )}
                {finding.text}
              </li>
            ))}
          </ul>
        </div>
      )}
      {payload.note && (
        <p
          className="text-xs italic text-[#a9b0a8]"
          data-testid="medgemma-note"
        >
          {payload.note}
        </p>
      )}
    </section>
  );
}

export default MedGemmaResult;
