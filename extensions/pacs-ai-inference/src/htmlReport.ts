import { withoutModelFlag } from '@pacs-ai/extension-core/src/utils/modelFlag';

// Shared by every frame that shows model output (the predict HTML output modal,
// the stored-result viewer and the WEB_APP output modal) so all of them decode
// and sandbox model-generated content the same way.
// Never add allow-same-origin: combined with allow-scripts it gives the model's
// document the viewer's origin, and with it the session token and the viewer's DOM.
export const HTML_REPORT_IFRAME_SANDBOX = 'allow-scripts';

// A model web app is a whole page served from the model container through the
// API's docker-inference proxy, which is on the viewer's origin. It keeps the
// report sandbox (opaque origin) and may also submit forms, show dialogs and
// save downloads. No popups: a popup would show model-served pages in a full
// window under the viewer's own URL. Never add allow-same-origin,
// allow-popups-to-escape-sandbox or allow-top-navigation.
export const WEBAPP_IFRAME_SANDBOX = [
  HTML_REPORT_IFRAME_SANDBOX,
  'allow-forms',
  'allow-modals',
  'allow-downloads',
].join(' ');

export function decodeReportBytes(encoded: string) {
  return Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
}

export function pdfBlob(bytes: Uint8Array): Blob {
  return new Blob([bytes], { type: 'application/pdf' });
}

/** The page of a model as it is shown, also one stored by an earlier version. */
export function decodeReportHTML(bytes: Uint8Array): string {
  return withoutModelFlag(new TextDecoder().decode(bytes));
}

export function decodeBase64HTML(htmlBase64: string): string {
  return decodeReportHTML(decodeReportBytes(htmlBase64));
}
