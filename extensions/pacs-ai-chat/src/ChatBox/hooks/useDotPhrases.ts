import { useCallback, useEffect, useRef, useState } from 'react';
import i18n from 'i18next';
import reportTemplatesRepository from '@pacs-ai/extension-core/src/api/reportTemplatesRepository';
import { chatLanguageFor } from '@pacs-ai/extension-core/src/service/appLanguage';
import { inLanguage } from '@pacs-ai/extension-core/src/reportTemplates/reportText';
import type { ReportTemplate } from '@pacs-ai/extension-core/src/reportTemplates/types';

// A phrase being typed: a dot, then what a phrase may hold (api-pacs), nothing else.
const PHRASE = /^\.[a-z0-9-]*$/i;
// A message that can only be a phrase: it is never sent while the templates are not known.
const WHOLE_PHRASE = /^\.[a-z][a-z0-9-]*$/i;

/**
 * The user's templates whose dot phrase starts with the text typed. The list is read when
 * the chat opens, and again when a dot is typed: a template made in another tab is there.
 * While it cannot be read, a phrase is held: it is not a message for the language model.
 */
export function useDotPhrases(value: string, enabled: boolean) {
  const [templates, setTemplates] = useState<ReportTemplate[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const [closed, setClosed] = useState(false);
  const [failed, setFailed] = useState(false);
  const typing = enabled && PHRASE.test(value);
  const phrase = enabled && WHOLE_PHRASE.test(value.trim());
  const latest = useRef(0);

  const load = useCallback(() => {
    const request = ++latest.current;
    setLoading(true);
    reportTemplatesRepository
      .List()
      .then(list => {
        if (request === latest.current) {
          setTemplates(list);
          setFailed(false);
        }
      })
      // The templates read before stay: only a phrase that is not among them is held.
      .catch(() => request === latest.current && setFailed(true))
      .finally(() => request === latest.current && setLoading(false));
  }, []);
  useEffect(() => {
    // Once, then for each phrase; not each time an answer of the chat starts or ends.
    if (enabled && (typing || latest.current === 0)) {
      load();
    }
  }, [enabled, typing, load]);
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
  const exact =
    closed || !enabled
      ? undefined
      : templates.find(template => template.dotPhrase === prefix.trim());
  const language = () => chatLanguageFor(i18n.language);
  return {
    matches,
    /** The list is not there yet: a phrase must not go to the chat as a message. */
    waiting: phrase && loading && !exact,
    /** The list cannot be read: a phrase is held, and Enter reads the list again. */
    unreadable: phrase && failed && !exact,
    retry: load,
    /** The template whose phrase is typed in full. */
    exact,
    active: Math.min(active, Math.max(0, matches.length - 1)),
    move: (step: number) =>
      setActive(index => (index + step + matches.length) % Math.max(1, matches.length)),
    close: () => setClosed(true),
    name: (template: ReportTemplate) => inLanguage(template.name, language()),
    words: (key: string) =>
      i18n.getFixedT(language() === 'fr' ? 'fr' : 'en-US', 'ReportTemplates')(key) as string,
  };
}
