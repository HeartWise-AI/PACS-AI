/** Report templates as api-pacs answers them (docs/report-templates.md there). */

export type ReportLanguage = 'fr' | 'en';

export interface ReportText {
  fr: string;
  en: string;
}

export type TemplateItem =
  | { type: 'text'; text: ReportText }
  | { type: 'element'; element: string }
  | { type: 'question'; question: string }
  | { type: 'ai'; ai: TemplateAiField }
  | { type: 'break' };

/**
 * A line written by the chat model from results of the exam. `prompt` is the author's request;
 * `inputs` are the elements the model reads, or every element the template writes.
 */
export interface TemplateAiField {
  id: string;
  label: ReportText;
  prompt: string;
  inputs?: string[];
}

export type TemplateCondition =
  | { question: string; in: string[] }
  | { element: string; is: 'assessed' | 'not_assessed' };

export type IfNoResult = 'not_assessed' | 'omit' | 'ask';

export interface TemplateSection {
  id: string;
  title: ReportText;
  hidden: boolean;
  content: TemplateItem[];
  showIf?: TemplateCondition;
  ifNoResult: IfNoResult;
}

export interface TemplateOption {
  id: string;
  label: ReportText;
  /** Of a question with `multiple`: chosen alone ("no stent"). */
  exclusive?: boolean;
  /** What the report says for an exclusive option, in place of `before` and the label. */
  sentence?: ReportText;
}

export interface TemplateQuestion {
  id: string;
  label: ReportText;
  options: TemplateOption[];
  /** Several options may be chosen. Never sent by an api-pacs that takes one answer only. */
  multiple?: boolean;
  /** Written before the answer: "Stent implantation: ". */
  before?: ReportText;
  /** Written when the user skips the question. */
  ifSkipped?: ReportText;
  onlyIf?: TemplateCondition;
  /** French gender and number of the label, for "voie d'abord non précisée". */
  agreement?: 'f' | 'm' | 'fp' | 'mp';
}

export interface TemplateContent {
  sections: TemplateSection[];
  questions: TemplateQuestion[];
}

export type TemplateOrigin = 'mine' | 'workspace' | 'builtin';

export interface ReportTemplate {
  id: string;
  origin: TemplateOrigin;
  name: ReportText;
  dotPhrase: string;
  examType: string;
  shared: boolean;
  version: number;
  languages: ReportLanguage[];
  /** Absent in the list. */
  content?: TemplateContent;
  canEdit: boolean;
  canUnshare: boolean;
}

export interface TemplateDraft {
  name: ReportText;
  dotPhrase: string;
  examType: string;
  content: TemplateContent;
  /** The version that was edited; absent for a new template. */
  version?: number;
}

export type SourceKind = 'model' | 'measured' | 'rule' | 'question' | 'text' | 'ai';

export interface SentenceSource {
  kind: SourceKind;
  element?: string;
  modelName?: string;
  modelVersion?: string;
  jobId?: string;
  completedAt?: string;
  /** How the model got the value, when it says so. */
  provenance?: ReportText;
  /** A later run of the model that gave no result: the value is of the run before it. */
  newerRun?: {
    status: 'failed' | 'running' | 'not_finished';
    startedAt?: string;
    completedAt?: string;
    modelVersion?: string;
  };
  rule?: ReportText;
  derivedFrom?: string[];
  question?: string;
}

export interface ReportSentence {
  id: string;
  label?: ReportText;
  text: ReportText;
  /**
   * to_complete: a question without an answer. not_specified: only questions the user skipped.
   * ai_field: the place of an AI field, empty; its text is asked for apart.
   */
  state: 'written' | 'not_assessed' | 'to_complete' | 'not_specified' | 'ai_field';
  /** The id of the AI field of an `ai_field` line. */
  aiField?: string;
  /**
   * What a text of that field is written from in this report: the version of the template, the
   * results the field reads and their runs. A text written from another basis is out of date.
   */
  aiBasis?: string;
  /**
   * Set in this browser only: the line is no longer in the report that was filled again, and
   * stays for the words that the user wrote in it.
   */
  gone?: boolean;
  /** Physiology predicted by a model: always its own line. */
  predicted?: boolean;
  source: SentenceSource;
  sources: SentenceSource[];
  cautions?: ReportText[];
}

export interface FilledReport {
  template: { id: string; name: ReportText; dotPhrase: string; version: number };
  studyInstanceUID: string;
  renderedAt: string;
  sections: { id: string; title: ReportText; sentences: ReportSentence[] }[];
  pending: (TemplateQuestion & { reason?: ReportText | null })[];
  /** Left out for lack of a value or of a decision; element: of an element, a question or a section. */
  omitted: { element: string; label: ReportText; reason: ReportText }[];
}

/**
 * What api-pacs answers for one AI field. `text` is empty unless `state` is written; it is a
 * summary of results of the exam, checked against them by the service.
 */
export interface AiFieldResult {
  field: string;
  language: ReportLanguage;
  /**
   * limited: too many requests of this user or of this workspace. out_of_date: the report on
   * screen is no longer that of the exam; it is filled again before the field is asked for.
   */
  state: 'written' | 'refused' | 'missing_inputs' | 'unavailable' | 'limited' | 'out_of_date';
  text: string;
  /** 'rule': code wrote the text from the results, because no plan of the model could be used. */
  writtenBy?: 'ai' | 'rule';
  /** What the text is written from: that of the line it is shown in, or it is not shown. */
  basis?: string;
  /** The results the model read and left out of the text. */
  notIncluded?: { element: string; label: ReportText; reason: ReportText }[];
  reason?: ReportText | null;
  missing: { element: string; label: ReportText; reason: ReportText }[];
  sources: SentenceSource[];
  /** Of the results in the text: shown with it. */
  cautions?: ReportText[];
  /** One of the results in the text is a prediction of a measurement. */
  predicted?: boolean;
}

/** `options`: only for a question with `multiple`, alone or with the user's own words. */
export type ReportAnswer =
  | { option: string }
  | { options: string[]; text?: string }
  | { text: string }
  | { skipped: true };

/** The words of an element. shortText: a vessel line without the name its label says. */
export interface ElementWords {
  sentence: ReportText;
  shortText?: ReportText | null;
}

/** The registry of study-service: what a template can insert. */
export interface LibraryElement {
  id: string;
  concept?: string | null;
  label: ReportText;
  evidence: 'not stated' | { metric: string; value: string; testSet: string }[];
  deprecated?: unknown;
  sample?: ElementWords | null;
}

export interface LibraryModel {
  modelName: string;
  modalities: string[];
  origin: 'model' | 'measured';
  elements: LibraryElement[];
}

export interface ElementLibrary {
  models: LibraryModel[];
  concepts: (Pick<LibraryElement, 'id' | 'label' | 'sample'> & { sources: string[] })[];
  rules: (Pick<LibraryElement, 'id' | 'label' | 'sample'> & { rule?: ReportText })[];
}
