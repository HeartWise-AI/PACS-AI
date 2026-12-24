import Api from '../pacsAPIAxios';
import type {
  ElementLibrary,
  FilledReport,
  ReportAnswer,
  ReportText,
  ReportTemplate,
  TemplateDraft,
} from '../reportTemplates/types';

/** What the gateway said about a refused request. */
export interface ReportTemplateError {
  status?: number;
  errorCode?: string;
  data?: { field?: string; reason?: string; usedBy?: ReportText; element?: string; limit?: number };
}

function call<T>(request: Promise<{ data?: { data?: T } }>): Promise<T> {
  return request.then(
    response => response.data?.data as T,
    (error: { response?: { status?: number; data?: any } } | null) => {
      const response = error?.response;
      throw {
        status: response?.status,
        errorCode: response?.data?.errorCode,
        data: response?.data?.data,
      } as ReportTemplateError;
    }
  );
}

const path = (id: string, action = '') =>
  `/v1/report-templates/${encodeURIComponent(id)}${action && `/${action}`}`;

/** Every method rejects with a ReportTemplateError. */
const reportTemplatesRepository = {
  /** The user's templates, the workspace's and the built-in ones, without content. */
  List: () =>
    call<ReportTemplate[]>(Api().get('/v1/report-templates')).then(templates => templates ?? []),
  Get: (id: string) => call<ReportTemplate>(Api().get(path(id))),
  Create: (draft: TemplateDraft) => call<ReportTemplate>(Api().post('/v1/report-templates', draft)),
  Save: (id: string, draft: TemplateDraft) => call<ReportTemplate>(Api().put(path(id), draft)),
  Delete: (id: string) => call<unknown>(Api().delete(path(id))),
  Share: (id: string, shared: boolean) =>
    call<ReportTemplate>(Api().put(path(id, 'sharing'), { shared })),
  Duplicate: (id: string, name: ReportText, dotPhrase: string) =>
    call<ReportTemplate>(Api().post(path(id, 'duplicate'), { name, dotPhrase })),
  /** Fills a template from the stored results. Runs no model and stores nothing. */
  Render: (id: string, studyInstanceUID: string, answers: Record<string, ReportAnswer>) =>
    call<FilledReport>(Api().post(path(id, 'render'), { studyInstanceUID, answers })),
  Library: () => call<ElementLibrary>(Api().get('/v1/report-elements')),
};

export default reportTemplatesRepository;
