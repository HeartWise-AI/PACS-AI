import type { ReportTemplateError } from '@pacs-ai/extension-core/src/api/reportTemplatesRepository';
import { inLanguage } from '@pacs-ai/extension-core/src/reportTemplates/reportText';
import type { ReportLanguage } from '@pacs-ai/extension-core/src/reportTemplates/types';

export type Words = (key: string, values?: Record<string, string>) => string;

const REASONS: Record<string, string> = {
  required: 'ErrorRequired',
  too_long: 'ErrorTooLong',
  too_many: 'ErrorTooLong',
  identifier: 'ErrorIdentifier',
};

/** What to tell the user, and whether it is about the dot phrase. */
export function describeError(
  error: ReportTemplateError,
  phrase: string,
  language: ReportLanguage,
  words: Words
): { message: string; field?: 'dotPhrase' } {
  const { status, errorCode, data } = error ?? {};
  if (errorCode === 'REPORT_DOT_PHRASE_TAKEN') {
    const name = inLanguage(data?.usedBy, language);
    return {
      message: name ? words('UsedBy', { phrase, name }) : words('UsedByAnother', { phrase }),
      field: 'dotPhrase',
    };
  }
  if (errorCode === 'REPORT_TEMPLATE_INVALID') {
    if (data?.field === 'dotPhrase') {
      return { message: words('ErrorPhrase'), field: 'dotPhrase' };
    }
    if (data?.reason === 'name') {
      return {
        message: data.word ? words('ErrorAiName', { word: data.word }) : words('ErrorAiIdentifier'),
      };
    }
    if (data?.reason === 'identifier' && /\.ai\./.test(data.field ?? '')) {
      return { message: words('ErrorAiIdentifier') };
    }
    return { message: words(REASONS[data?.reason ?? ''] ?? 'ErrorInvalid') };
  }
  if (errorCode === 'REPORT_ELEMENT_UNKNOWN') {
    return { message: words('ErrorElement', { element: data?.element ?? '' }) };
  }
  if (errorCode === 'REPORT_TEMPLATE_LIMIT') {
    return { message: words('ErrorLimit', { limit: String(data?.limit ?? '') }) };
  }
  if (errorCode === 'REPORT_TEMPLATE_AI_SHARE') {
    return { message: words('ErrorAiShare') };
  }
  if (errorCode === 'REPORT_TEMPLATE_CHANGED') {
    return { message: words('ErrorChanged') };
  }
  const byStatus: Record<number, string> = {
    400: 'ErrorInvalid',
    403: 'ErrorForbidden',
    404: 'ErrorNotFound',
    503: 'ErrorUnavailable',
  };
  return { message: words(byStatus[status ?? 0] ?? 'ErrorNetwork') };
}
