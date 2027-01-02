import React from 'react';
import ReactMarkdown from 'react-markdown';
import { useTranslation } from 'react-i18next';
import {
  dictationText,
  type DictationCardData,
  type ManagementCardData,
} from '../utils/clinicalCards';

type MarkdownProps = {
  markdownComponents: React.ComponentProps<typeof ReactMarkdown>['components'];
  remarkPlugins: React.ComponentProps<typeof ReactMarkdown>['remarkPlugins'];
};

function Inline({ text, markdownComponents, remarkPlugins }: MarkdownProps & { text: string }) {
  return (
    <ReactMarkdown
      className="markdown-content chat-card-markdown chat-clinical-inline"
      components={markdownComponents}
      remarkPlugins={remarkPlugins}
    >
      {text}
    </ReactMarkdown>
  );
}

function Bullets({ items, ...markdown }: MarkdownProps & { items: string[] }) {
  return (
    <ul className="chat-clinical-list">
      {items.map((item, idx) => (
        <li key={`${idx}-${item.slice(0, 16)}`}>
          <Inline
            text={item}
            {...markdown}
          />
        </li>
      ))}
    </ul>
  );
}

function Notice({ text }: { text?: string | null }) {
  return text ? (
    <p
      className="my-1 text-sm font-semibold text-[#ffd98a]"
      data-cy="chat-card-notice"
    >
      {text}
    </p>
  ) : null;
}

export function RecommendationCard({
  card,
  ...markdown
}: MarkdownProps & { card: ManagementCardData }) {
  const { t } = useTranslation('ChatBox');
  const medications = card.medications ?? [];
  const details: [string, string, string[]][] = [
    ['strategy', t('ClinicalStrategy', { defaultValue: 'Strategy' }), card.strategy ?? []],
    [
      'alternatives',
      t('ClinicalAlternatives', { defaultValue: 'Alternatives' }),
      card.alternatives ?? [],
    ],
    ['checks', t('ClinicalChecks', { defaultValue: 'Check before acting' }), card.checks ?? []],
    ['follow_up', t('ClinicalFollowUp', { defaultValue: 'Follow-up' }), card.follow_up ?? []],
  ];
  const cell = (value?: string | null) =>
    value ? (
      <Inline
        text={value}
        {...markdown}
      />
    ) : (
      <span className="opacity-50">—</span>
    );
  return (
    <section
      className="chat-summary-card chat-clinical-card"
      data-cy="chat-recommendation-card"
      aria-label={t('ClinicalRecommendation', { defaultValue: 'Recommendation' })}
    >
      <div className="chat-summary-header">
        <span className="chat-summary-badge">
          {t('ClinicalRecommendation', { defaultValue: 'Recommendation' })}
        </span>
      </div>
      <Notice text={card.notice} />
      <div data-cy="chat-recommendation-summary">
        <Bullets
          items={card.summary}
          {...markdown}
        />
      </div>
      {medications.length > 0 && (
        <div
          className="chat-clinical-medications"
          data-cy="chat-medications"
          role="list"
          aria-label={t('ClinicalMedications', { defaultValue: 'Medications' })}
        >
          {medications.map((item, idx) => (
            <div
              key={`${idx}-${item.drug}`}
              className="chat-clinical-medication"
              data-cy="chat-medication-row"
              role="listitem"
            >
              <div className="chat-clinical-drug">{cell(item.drug)}</div>
              <dl className="chat-clinical-doses">
                {(
                  [
                    [
                      'loading',
                      t('ClinicalLoadingDose', { defaultValue: 'Loading dose' }),
                      item.loading_dose,
                    ],
                    [
                      'maintenance',
                      t('ClinicalMaintenance', { defaultValue: 'Maintenance' }),
                      item.maintenance,
                    ],
                    [
                      'duration',
                      t('ClinicalDuration', { defaultValue: 'Duration' }),
                      item.duration,
                    ],
                    ['notes', t('ClinicalNotes', { defaultValue: 'Notes' }), item.notes],
                  ] as [string, string, string | null | undefined][]
                )
                  .filter(([, , value]) => !!value)
                  .map(([key, label, value]) => (
                    <React.Fragment key={key}>
                      <dt>{label}</dt>
                      <dd>{cell(value)}</dd>
                    </React.Fragment>
                  ))}
              </dl>
            </div>
          ))}
        </div>
      )}
      {details
        .filter(([, , items]) => items.length > 0)
        .map(([key, title, items]) => (
          <details
            key={key}
            className="chat-clinical-details"
            data-cy={`chat-recommendation-${key}`}
            open={key === 'strategy'}
          >
            <summary>{title}</summary>
            <Bullets
              items={items}
              {...markdown}
            />
          </details>
        ))}
    </section>
  );
}

export function DictationCard({ card, ...markdown }: MarkdownProps & { card: DictationCardData }) {
  const { t } = useTranslation('ChatBox');
  const [copied, setCopied] = React.useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(dictationText(card));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch (_error) {
      setCopied(false);
    }
  };
  return (
    <section
      className="chat-section-card chat-clinical-card"
      data-cy="chat-dictation-card"
      aria-label={card.title}
    >
      <div className="chat-section-header">
        <span className="chat-section-title">{card.title}</span>
        <button
          type="button"
          className="chat-clinical-copy"
          data-cy="chat-dictation-copy"
          onClick={copy}
        >
          {copied
            ? t('ClinicalCopied', { defaultValue: 'Copied' })
            : t('ClinicalCopyDictation', { defaultValue: 'Copy' })}
        </button>
      </div>
      <Notice text={card.notice} />
      {card.sections.map((section, idx) => (
        <div
          key={`${idx}-${section.label}`}
          className="chat-dictation-section"
        >
          <div className="chat-dictation-label">{section.label}</div>
          <Inline
            text={section.body}
            {...markdown}
          />
        </div>
      ))}
      {card.footer && <div className="chat-dictation-footer">{card.footer}</div>}
    </section>
  );
}
