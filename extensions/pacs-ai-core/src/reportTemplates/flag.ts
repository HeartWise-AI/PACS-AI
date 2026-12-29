import { parseBooleanFeatureFlag } from '../studyProcessing/featureFlags';

/**
 * Report templates and dot phrases. Off unless the deployed app-config.js sets
 * `reportTemplates: { enabled: true }`; read on each call, no rebuild needed.
 */
export function reportTemplatesEnabled(): boolean {
  const config = (typeof window === 'undefined' ? undefined : (window as any).config) as
    | { reportTemplates?: { enabled?: boolean | string } }
    | undefined;
  return parseBooleanFeatureFlag(config?.reportTemplates?.enabled, false);
}

/**
 * AI fields of report templates: a line written by the chat model from the results of the exam.
 * Off unless the deployed app-config.js sets `reportTemplates: { enabled: true, aiFields: true }`;
 * needs REPORT_TEMPLATE_AI_FIELDS_ENABLED in api-pacs and TEMPLATE_AI_FIELDS in the chat backend.
 */
export function reportTemplateAiFieldsEnabled(): boolean {
  const config = (typeof window === 'undefined' ? undefined : (window as any).config) as
    | { reportTemplates?: { aiFields?: boolean | string } }
    | undefined;
  return (
    reportTemplatesEnabled() && parseBooleanFeatureFlag(config?.reportTemplates?.aiFields, false)
  );
}
