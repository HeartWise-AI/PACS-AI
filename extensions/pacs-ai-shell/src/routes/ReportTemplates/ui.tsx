import React from 'react';
import i18n from 'i18next';
import { useTranslation } from 'react-i18next';
import { chatLanguageFor } from '@pacs-ai/extension-core/src/service/appLanguage';
import type { ReportLanguage } from '@pacs-ai/extension-core/src/reportTemplates/types';
import type { Words } from './templateErrors';

/** Small pieces shared by the library and the builder. */

export const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C8F469]';
export const BUTTON = `rounded-md border border-white/25 px-4 py-1.5 text-sm text-white hover:border-white/60 disabled:opacity-50 ${FOCUS}`;
export const PRIMARY = `rounded-md bg-[#C8F469] px-4 py-1.5 text-sm text-[#1E211F] hover:bg-[#D6F98A] disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`;
export const FIELD =
  'w-full rounded-md border border-white/25 bg-transparent px-3 py-1.5 text-sm text-white placeholder:text-white/50 focus:border-[#C8F469] focus:outline-none';
export const MENU = 'border-white/20 bg-[#2B2E2C] text-white';

export function useWords(): { words: Words; language: ReportLanguage } {
  const { t } = useTranslation('ReportTemplates');
  return {
    words: (key, values) => t(key, { ...values, interpolation: { escapeValue: false } }) as string,
    language: chatLanguageFor(i18n.language),
  };
}

/** Typing, or using a control, on these pages never triggers a viewer hotkey. */
export const keepKeys = {
  onKeyDown: (event: React.KeyboardEvent) => event.stopPropagation(),
  onKeyUp: (event: React.KeyboardEvent) => event.stopPropagation(),
  onKeyPress: (event: React.KeyboardEvent) => event.stopPropagation(),
};

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex rounded-md bg-[#141615] p-0.5"
    >
      {options.map(option => (
        <button
          key={option.id}
          type="button"
          aria-pressed={option.id === value}
          className={`rounded px-3 py-1 text-sm ${FOCUS} ${
            option.id === value ? 'bg-[#3C403D] text-white' : 'text-white/65 hover:text-white'
          }`}
          onClick={() => onChange(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
