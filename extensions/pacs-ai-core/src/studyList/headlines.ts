import Api from '../pacsAPIAxios';

/**
 * The main result of each study and one line per model result, as written by api-pacs. The
 * viewer shows these texts and never writes one of its own. A study with a part that is not
 * understood here counts as not read: "no result" is said only where the server says it.
 */
export const MAX_HEADLINE_STUDIES = 50;

export type HeadlineLevel = 'abnormal' | 'normal' | 'none';

export interface HeadlineText {
  fr: string;
  en: string;
}

export interface HeadlineLine {
  topic: HeadlineText;
  text: HeadlineText;
  level: HeadlineLevel;
  modelName: string;
  modelVersion: string | null;
  runId: string;
  executionId: string;
}

export interface StudyHeadline {
  headline: HeadlineText | null;
  level: HeadlineLevel;
  provisional: boolean;
  modelName: string;
  lines: HeadlineLine[];
}

/** Null for a study without a result. */
export type StudyHeadlines = Record<string, StudyHeadline | null>;

export interface StudyHeadlinesAnswer {
  studies: StudyHeadlines;
  /**
   * Empty when the server read all. Otherwise every study asked for that has no answer, also
   * one that has no result: the server does not say which of the two.
   */
  notRead: string[];
}

type Fields = Record<string, unknown>;

const fields = (value: unknown): Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {};

const string = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** Both languages; the other one's text where one is missing. Null when there is none. */
function mapText(value: unknown): HeadlineText | null {
  const { fr, en } = fields(value);
  const [french, english] = [string(fr), string(en)];
  return french || english ? { fr: french || english, en: english || french } : null;
}

const mapLevel = (value: unknown): HeadlineLevel =>
  value === 'abnormal' || value === 'normal' ? value : 'none';

function mapLine(value: unknown): HeadlineLine | null {
  const line = fields(value);
  const topic = mapText(line.topic);
  const text = mapText(line.text);
  return topic && text
    ? {
        topic,
        text,
        level: mapLevel(line.level),
        modelName: string(line.modelName),
        modelVersion: string(line.modelVersion) || null,
        runId: string(line.runId),
        executionId: string(line.executionId),
      }
    : null;
}

/**
 * Null for a study without a result; undefined when it is not understood. The server names only
 * studies with a result: one without a headline or a line has some all the same.
 */
function mapStudy(value: unknown): StudyHeadline | null | undefined {
  if (value === null || value === undefined) {
    return null;
  }
  const study = fields(value);
  const headline = mapText(study.headline);
  const sent = study.lines ?? [];
  const lines = Array.isArray(sent) ? sent.map(mapLine) : [null];
  if (study !== value || (study.headline && !headline) || lines.includes(null)) {
    return undefined;
  }
  return {
    headline,
    level: mapLevel(study.level),
    provisional: study.provisional === true,
    modelName: string(study.modelName),
    lines,
  };
}

/** An answer for `studyInstanceUIDs`: each of them is in one of its two parts, and no other. */
export function mapStudyHeadlines(
  studyInstanceUIDs: readonly string[],
  answer: unknown
): StudyHeadlinesAnswer {
  const body = fields(answer);
  // With or without the { success, data } around it that most routes of api-pacs have.
  const data = 'studies' in fields(body.data) ? fields(body.data) : body;
  const { studies } = data;
  if (typeof studies !== 'object' || studies === null || Array.isArray(studies)) {
    throw new Error('Not an answer of the headlines route.');
  }
  const left = new Set(Array.isArray(data.notRead) ? data.notRead : []);
  const read = studyInstanceUIDs.flatMap(uid => {
    const study = mapStudy((studies as Fields)[uid]);
    const isRead = study !== undefined && (uid in studies || !left.has(uid));
    return isRead ? [[uid, study] as const] : [];
  });
  const answered = Object.fromEntries(read);
  return {
    studies: answered,
    notRead: studyInstanceUIDs.filter(uid => !(uid in answered)),
  };
}

export type LoadStudyHeadlines = (
  studyInstanceUIDs: readonly string[],
  signal: AbortSignal
) => Promise<StudyHeadlinesAnswer>;

export const loadStudyHeadlines: LoadStudyHeadlines = async (studyInstanceUIDs, signal) => {
  const asked = studyInstanceUIDs.slice(0, MAX_HEADLINE_STUDIES);
  const response = await Api().post(
    '/v1/inference/worklist/headlines',
    { studyInstanceUIDs: asked },
    { signal }
  );
  return mapStudyHeadlines(asked, response.data);
};

/** The server is older than the route, or the user may not read results: do not ask again. */
export function isHeadlinesRefusal(error: unknown): boolean {
  const status = fields(fields(error).response).status;
  return status === 403 || status === 404 || status === 405;
}
