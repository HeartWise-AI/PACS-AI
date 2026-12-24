import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@ohif/ui-next';
import repository, {
  type ReportTemplateError,
} from '@pacs-ai/extension-core/src/api/reportTemplatesRepository';
import { inLanguage } from '@pacs-ai/extension-core/src/reportTemplates/reportText';
import type {
  ReportTemplate,
  TemplateOrigin,
} from '@pacs-ai/extension-core/src/reportTemplates/types';
import TopNavigation from '../../components/TopNavigation';
import { NewTemplatePanel } from './NewTemplatePanel';
import { describeError } from './templateErrors';
import { BUTTON, FOCUS, keepKeys, MENU, Segmented, useWords } from './ui';

const EMPTY: Record<TemplateOrigin, string> = {
  mine: 'EmptyMine',
  workspace: 'EmptyWorkspace',
  builtin: 'EmptyBuiltIn',
};

export default function ReportTemplatesPage() {
  const { words, language } = useWords();
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const [templates, setTemplates] = useState<ReportTemplate[] | null>(null);
  const [origin, setOrigin] = useState<TemplateOrigin>('mine');
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState('');
  const duplicated = templates?.find(template => template.id === search.get('duplicate'));

  const explain = useCallback(
    (failure: ReportTemplateError, phrase = '') =>
      setError(describeError(failure, phrase, language, words).message),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [language]
  );
  const load = useCallback(() => {
    setError('');
    repository.List().then(setTemplates, explain);
  }, [explain]);
  useEffect(() => {
    document.title = 'Report templates - PACS AI';
    load();
  }, [load]);

  const open = (template: ReportTemplate) =>
    navigate(`/report-templates/${encodeURIComponent(template.id)}`);
  const act = (request: Promise<unknown>, template: ReportTemplate) =>
    request.then(load, failure => explain(failure, template.dotPhrase));
  const close = () => {
    setCreating(false);
    setSearch({}, { replace: true });
  };

  const rows = (templates ?? []).filter(template => template.origin === origin);
  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden bg-[#1F2220] text-white"
      {...keepKeys}
    >
      <TopNavigation title="Report Templates" />
      <div className="flex min-h-0 grow flex-col-reverse md:flex-row">
        <main className="ohif-scrollbar min-w-0 grow overflow-y-auto p-6 md:p-10">
          <div className="flex items-center justify-between gap-4">
            <h1 className="text-xl font-semibold">{words('ReportTemplates')}</h1>
            <button
              type="button"
              className={BUTTON}
              onClick={() => {
                setSearch({}, { replace: true });
                setCreating(true);
              }}
            >
              {words('NewTemplate')}
            </button>
          </div>
          <div className="mt-6">
            <Segmented<TemplateOrigin>
              label={words('ReportTemplates')}
              value={origin}
              options={[
                { id: 'mine', label: words('Mine') },
                { id: 'workspace', label: words('Workspace') },
                { id: 'builtin', label: words('BuiltIn') },
              ]}
              onChange={setOrigin}
            />
          </div>
          {error && (
            <p
              role="alert"
              className="mt-6 text-sm text-[#FF8A80]"
            >
              {error}
            </p>
          )}
          {!templates && !error && (
            <p
              role="status"
              className="text-white/65 mt-8 text-sm"
            >
              {words('Loading')}
            </p>
          )}
          {templates && rows.length === 0 && (
            <p className="mt-8 text-sm text-white/75">{words(EMPTY[origin])}</p>
          )}
          {rows.length > 0 && (
            <table className="mt-6 w-full text-left text-sm">
              <thead className="text-white/65">
                <tr className="border-b border-white/25">
                  <th className="py-3 font-normal">{words('Name')}</th>
                  <th className="w-36 py-3 font-normal">{words('DotPhrase')}</th>
                  <th className="w-24 py-3 font-normal">{words('Language')}</th>
                  <th className="w-28 py-3 font-normal">{words('Visibility')}</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {rows.map(template => {
                  const name = inLanguage(template.name, language);
                  return (
                    <tr
                      key={template.id}
                      className="border-b border-white/25"
                      data-cy="template-row"
                    >
                      <td className="py-4">
                        <button
                          type="button"
                          className={`rounded text-left hover:underline ${FOCUS}`}
                          onClick={() => open(template)}
                        >
                          {name}
                        </button>
                        {deleting === template.id && (
                          <div className="mt-2 flex items-center gap-2">
                            {words('DeleteAsk', { name })}
                            <button
                              type="button"
                              className={BUTTON}
                              autoFocus
                              onClick={() => {
                                setDeleting(null);
                                void act(repository.Delete(template.id), template);
                              }}
                            >
                              {words('Delete')}
                            </button>
                            <button
                              type="button"
                              className={BUTTON}
                              onClick={() => setDeleting(null)}
                            >
                              {words('Cancel')}
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="py-4 text-white/75">{template.dotPhrase}</td>
                      <td className="py-4 text-white/75">
                        {template.languages.map(code => code.toUpperCase()).join(', ')}
                      </td>
                      <td className="py-4 text-white/75">
                        {words(template.shared ? 'Shared' : 'Private')}
                      </td>
                      <td className="text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button"
                              className={`rounded px-2 py-1 ${FOCUS}`}
                              aria-label={words('ActionsFor', { name })}
                            >
                              ⋯
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent
                            align="end"
                            className={MENU}
                          >
                            <DropdownMenuItem onSelect={() => open(template)}>
                              {words(template.canEdit ? 'Edit' : 'Open')}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onSelect={() => {
                                setCreating(false);
                                setSearch({ duplicate: template.id }, { replace: true });
                              }}
                            >
                              {words('Duplicate')}
                            </DropdownMenuItem>
                            {(template.shared ? template.canUnshare : template.canEdit) && (
                              <DropdownMenuItem
                                onSelect={() =>
                                  void act(
                                    repository.Share(template.id, !template.shared),
                                    template
                                  )
                                }
                              >
                                {words(template.shared ? 'StopSharing' : 'Share')}
                              </DropdownMenuItem>
                            )}
                            {template.canEdit && (
                              <DropdownMenuItem onSelect={() => setDeleting(template.id)}>
                                {words('Delete')}
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </main>
        {templates && (creating || duplicated) && (
          <NewTemplatePanel
            key={duplicated?.id ?? 'new'}
            templates={templates}
            duplicated={duplicated}
            language={language}
            words={words}
            onCreated={open}
            onClose={close}
          />
        )}
      </div>
    </div>
  );
}
