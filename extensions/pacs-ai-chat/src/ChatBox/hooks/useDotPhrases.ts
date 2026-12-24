import { useEffect, useRef, useState } from 'react';
import i18n from 'i18next';
import reportTemplatesRepository from '@pacs-ai/extension-core/src/api/reportTemplatesRepository';
import { chatLanguageFor } from '@pacs-ai/extension-core/src/service/appLanguage';
import { inLanguage } from '@pacs-ai/extension-core/src/reportTemplates/reportText';
import type { ReportTemplate } from '@pacs-ai/extension-core/src/reportTemplates/types';

// A phrase being typed: a dot, then what a phrase may hold (api-pacs), nothing else.
const PHRASE = /^\.[a-z0-9-]*$/i;

/**
 * The user's templates whose dot phrase starts with the text typed. The list is read when
 * the chat opens, and again when a dot is typed: a template made in another tab is there. A gateway without
 * the feature, or out of reach, offers nothing: the text is then an ordinary message.
 */
export function useDotPhrases(value: string, enabled: boolean) {
  const [templates, setTemplates] = useState<ReportTemplate[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const [closed, setClosed] = useState(false);
  const typing = enabled && PHRASE.test(value);
  const latest = useRef(0);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const request = ++latest.current;
    setLoading(true);
    reportTemplatesRepository
      .List()
      .then(list => request === latest.current && setTemplates(list))
      .catch(() => request === latest.current && setTemplates([]))
      .finally(() => request === latest.current && setLoading(false));
  }, [enabled, typing]);
  useEffect(() => {
    setActive(0);
    setClosed(false);
  }, [value]);

  const prefix = value.toLowerCase();
  const matches =
    typing && !closed
      ? templates
          .filter(template => template.dotPhrase.startsWith(prefix))
          .sort((a, b) => a.dotPhrase.localeCompare(b.dotPhrase))
      : [];
  const language = () => chatLanguageFor(i18n.language);
  return {
    matches,
    /** The list is not there yet: a phrase must not go to the chat as a message. */
    waiting: typing && loading && templates.length === 0 && value.length > 1,
    /** The template whose phrase is typed in full. */
    exact: closed
      ? undefined
      : enabled && templates.find(template => template.dotPhrase === prefix.trim()),
    active: Math.min(active, Math.max(0, matches.length - 1)),
    move: (step: number) =>
      setActive(index => (index + step + matches.length) % Math.max(1, matches.length)),
    close: () => setClosed(true),
    name: (template: ReportTemplate) => inLanguage(template.name, language()),
    title: () =>
      i18n.getFixedT(
        language() === 'fr' ? 'fr' : 'en-US',
        'ReportTemplates'
      )('DotPhrases') as string,
  };
}
