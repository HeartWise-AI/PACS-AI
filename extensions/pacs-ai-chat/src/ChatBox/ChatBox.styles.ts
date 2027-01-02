export const chatBoxStyles = `
  /* While the chat is open, the tutorial card (z-index 999) stays under it: it covered the buttons of the chat. */
  .tutorial-overlay-container {
    z-index: 40 !important;
  }
  @keyframes thinking-dots {
    0%, 20% {
      opacity: 0.2;
    }
    40% {
      opacity: 1;
    }
    60%, 100% {
      opacity: 0.2;
    }
  }
  .thinking-dot:nth-child(1) {
    animation-delay: 0s;
  }
  .thinking-dot:nth-child(2) {
    animation-delay: 0.2s;
  }
  .thinking-dot:nth-child(3) {
    animation-delay: 0.4s;
  }

  /* Resize handle styles */
  .resize-handle {
    cursor: nwse-resize !important;
  }
  .resize-handle:hover svg path {
    stroke: #C8F469;
    stroke-width: 2;
  }
  .resize-handle:hover > div {
    opacity: 1 !important;
  }

  /* Series carousel styling */
  .series-carousel {
    background-color: rgba(0, 0, 0, 0.2);
    border-bottom: 1px solid rgba(255, 255, 255, 0.1);
    padding: 10px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .series-carousel-title {
    font-size: 0.875rem;
    font-weight: 500;
    margin-bottom: 8px;
    color: rgba(255, 255, 255, 0.9);
  }
  .series-carousel-container {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .series-carousel-button {
    background-color: rgba(255, 255, 255, 0.1);
    border-radius: 50%;
    width: 28px;
    height: 28px;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }
  .series-carousel-button:hover {
    background-color: rgba(255, 255, 255, 0.2);
  }
  .series-carousel-button:disabled {
    opacity: 0.3;
    cursor: not-allowed;
  }
  .series-thumbnails {
    display: flex;
    flex: 1;
    overflow-x: hidden;
    padding: 0 8px;
    gap: 8px;
  }
  .series-thumbnail {
    position: relative;
    border-radius: 4px;
    overflow: hidden;
    width: calc(33% - 6px);
    border: 1px solid rgba(255, 255, 255, 0.2);
    flex-shrink: 0;
  }
  .series-thumbnail:hover {
    border-color: rgba(200, 244, 105, 0.7);
  }
  .series-thumbnail img {
    width: 100%;
    height: 80px;
    object-fit: cover;
    background-color: rgba(0, 0, 0, 0.3);
  }
  .series-thumbnail-info {
    padding: 4px;
    font-size: 0.75rem;
    background-color: rgba(0, 0, 0, 0.5);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .series-thumbnail-remove {
    position: absolute;
    top: 2px;
    right: 2px;
    background-color: rgba(0, 0, 0, 0.6);
    border-radius: 50%;
    width: 20px;
    height: 20px;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.2s;
  }
  .series-thumbnail:hover .series-thumbnail-remove {
    opacity: 1;
  }
  .series-thumbnail-remove:hover {
    background-color: rgba(255, 0, 0, 0.6);
  }
  .series-thumbnail-badge {
    position: absolute;
    top: 2px;
    left: 2px;
    background-color: rgba(0, 0, 0, 0.6);
    border-radius: 4px;
    padding: 2px 4px;
    font-size: 0.7rem;
    font-weight: bold;
    color: #C8F469;
  }
  .series-placeholder {
    display: flex;
    justify-content: center;
    align-items: center;
    height: 100px;
    width: 100%;
    background-color: rgba(0, 0, 0, 0.2);
    border-radius: 4px;
    font-size: 0.75rem;
    color: rgba(255, 255, 255, 0.7);
    text-align: center;
    padding: 8px;
  }

  /* Markdown styling */
  .markdown-content {
    font-size: 0.875rem;
    line-height: 1.5;
    /* A DOI or an address written in the text has no place to break: it
       wraps instead of widening the answer on a narrow panel. Table cells
       keep their own rule (whole words). */
    overflow-wrap: anywhere;
  }
  /* A plain bubble keeps the line breaks of its text; the breaks between
     Markdown blocks are not text and would show as empty lines. */
  .whitespace-pre-wrap > .markdown-content {
    white-space: normal;
  }
  .whitespace-pre-wrap > .markdown-content p {
    white-space: pre-wrap;
  }
  .markdown-content > :last-child {
    margin-bottom: 0;
  }
  .markdown-content h1,
  .markdown-content h2,
  .markdown-content h3,
  .markdown-content h4,
  .markdown-content h5,
  .markdown-content h6 {
    margin-top: 0.5rem;
    margin-bottom: 0.5rem;
    font-weight: 600;
  }
  .markdown-content h1 {
    font-size: 1.25rem;
  }
  .markdown-content h2 {
    font-size: 1.15rem;
  }
  .markdown-content h3 {
    font-size: 1.05rem;
  }
  .markdown-content p {
    margin-bottom: 0.5rem;
  }
  .markdown-content ul,
  .markdown-content ol {
    margin-left: 1.5rem;
    margin-bottom: 0.5rem;
  }
  .markdown-content ul {
    list-style-type: disc;
  }
  .markdown-content ol {
    list-style-type: decimal;
  }
  .markdown-content li {
    margin-bottom: 0.25rem;
  }
  .markdown-content strong {
    font-weight: 700;
  }
  .markdown-content em {
    font-style: italic;
  }
  .markdown-content code {
    font-family: monospace;
    background-color: rgba(0, 0, 0, 0.2);
    padding: 0.1rem 0.2rem;
    border-radius: 0.25rem;
  }
  .markdown-content pre {
    background-color: rgba(0, 0, 0, 0.2);
    padding: 0.5rem;
    border-radius: 0.25rem;
    overflow-x: auto;
    margin-bottom: 0.5rem;
  }
  .markdown-content blockquote {
    border-left: 3px solid rgba(255, 255, 255, 0.3);
    padding-left: 0.5rem;
    margin-left: 0.5rem;
    margin-bottom: 0.5rem;
    color: rgba(255, 255, 255, 0.8);
  }
  .markdown-content a {
    color: #C8F469;
    text-decoration: underline;
  }
  .markdown-content hr {
    border: 0;
    border-top: 1px solid rgba(255, 255, 255, 0.2);
    margin: 0.5rem 0;
  }
  .markdown-table-wrapper {
    max-width: 100%;
    overflow-x: auto;
    margin-bottom: 0.5rem;
  }
  .markdown-content table {
    border-collapse: collapse;
    /* A little smaller than the text: three columns fit the narrowest panel. */
    font-size: 0.8125rem;
    /* As wide as the answer: the columns share that room and long cells wrap. It scrolls
       sideways only when the columns cannot be narrower (min-width of a cell). */
    width: 100%;
  }
  .markdown-content th,
  .markdown-content td {
    border: 1px solid rgba(255, 255, 255, 0.2);
    padding: 0.2rem;
    text-align: left;
    vertical-align: top;
  }
  .markdown-content td {
    white-space: normal;
    /* Words stay whole (a word cut without a hyphen reads badly); only a word longer than
       its cell breaks. In the narrowest panel a table may scroll sideways a little. */
    min-width: 6ch;
    overflow-wrap: break-word;
  }
  .markdown-content th {
    background-color: rgba(0, 0, 0, 0.2);
    white-space: normal;
    overflow-wrap: break-word;
  }

  /* Structured clinical summary & evidence cards */
  .chat-structured-answer {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
    white-space: normal;
  }
  .chat-answer-eyebrow {
    font-size: 0.72rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: rgba(255, 255, 255, 0.65);
    margin-bottom: 0.1rem;
  }
  .chat-summary-card {
    background: linear-gradient(145deg, rgba(200, 244, 105, 0.14) 0%, rgba(32, 43, 30, 0.96) 100%);
    border: 1px solid rgba(200, 244, 105, 0.45);
    border-left: 3px solid #C8F469;
    border-radius: 0.625rem;
    padding: 0.75rem 0.875rem;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
  }
  .chat-summary-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin-bottom: 0.45rem;
  }
  .chat-summary-badge {
    display: inline-flex;
    align-items: center;
    background-color: rgba(200, 244, 105, 0.2);
    color: #C8F469;
    border: 1px solid rgba(200, 244, 105, 0.45);
    border-radius: 9999px;
    padding: 0.125rem 0.55rem;
    font-size: 0.7rem;
    font-weight: 700;
    letter-spacing: 0.05em;
    text-transform: uppercase;
  }
  .chat-summary-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    margin-bottom: 0.55rem;
  }
  .chat-summary-pill {
    background-color: rgba(0, 0, 0, 0.35);
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 0.375rem;
    padding: 0.15rem 0.45rem;
    font-size: 0.72rem;
    line-height: 1.3;
    color: rgba(255, 255, 255, 0.92);
  }
  /* Management recommendation and dictation cards */
  .chat-clinical-card {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .chat-clinical-list {
    list-style: disc;
    padding-left: 1.1rem;
    margin: 0;
  }
  .chat-clinical-list li {
    margin: 0.15rem 0;
  }
  .chat-clinical-inline p {
    margin: 0;
    display: inline;
  }
  .chat-clinical-medications {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .chat-clinical-medication {
    background-color: rgba(0, 0, 0, 0.25);
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 0.375rem;
    padding: 0.35rem 0.5rem;
  }
  .chat-clinical-drug {
    font-weight: 700;
    margin-bottom: 0.15rem;
  }
  .chat-clinical-doses {
    display: grid;
    grid-template-columns: max-content 1fr;
    column-gap: 0.5rem;
    row-gap: 0.1rem;
    margin: 0;
    font-size: 0.78rem;
  }
  .chat-clinical-doses dt {
    color: rgba(255, 255, 255, 0.6);
  }
  .chat-clinical-doses dd {
    margin: 0;
  }
  .chat-clinical-details {
    border-top: 1px solid rgba(255, 255, 255, 0.1);
    padding-top: 0.35rem;
  }
  .chat-clinical-details > summary {
    cursor: pointer;
    font-size: 0.75rem;
    font-weight: 600;
    color: rgba(255, 255, 255, 0.8);
    margin-bottom: 0.25rem;
  }
  .chat-clinical-copy {
    font-size: 0.72rem;
    border: 1px solid rgba(255, 255, 255, 0.25);
    border-radius: 0.375rem;
    padding: 0.1rem 0.5rem;
  }
  .chat-clinical-copy:hover {
    border-color: #C8F469;
    color: #C8F469;
  }
  /* Questions of the chat to the clinician */
  .chat-question {
    min-width: 0;
  }
  .chat-question legend {
    font-weight: 600;
    margin-bottom: 0.3rem;
  }
  .chat-question-options {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }
  .chat-question-options[data-layout] {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  .chat-question-options[data-layout='columns'] {
    grid-template-columns: repeat(auto-fill, minmax(8.5rem, 1fr));
  }
  .chat-question-option {
    background-color: rgba(0, 0, 0, 0.35);
    border: 1px solid rgba(255, 255, 255, 0.25);
    border-radius: 0.5rem;
    padding: 0.2rem 0.6rem;
    font-size: 0.8rem;
    text-align: start;
  }
  .chat-question-option small {
    display: block;
    color: rgba(255, 255, 255, 0.65);
  }
  .chat-question-option:hover:enabled {
    border-color: #C8F469;
  }
  .chat-question-option[aria-pressed='true'] {
    background-color: rgba(200, 244, 105, 0.2);
    border-color: #C8F469;
    color: #C8F469;
  }
  .chat-question-text {
    width: 100%;
    margin-top: 0.35rem;
    background-color: rgba(0, 0, 0, 0.35);
    border: 1px solid rgba(255, 255, 255, 0.25);
    border-radius: 0.5rem;
    padding: 0.25rem 0.6rem;
    font-size: 0.8rem;
  }
  .chat-question-actions {
    display: flex;
    gap: 0.5rem;
  }
  .chat-question-send {
    background-color: #C8F469;
    color: #1E211F;
    border-radius: 0.375rem;
    padding: 0.2rem 0.75rem;
    font-size: 0.78rem;
    font-weight: 700;
  }
  .chat-question-card button:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }
  .chat-dictation-label {
    font-size: 0.72rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: rgba(255, 255, 255, 0.7);
  }
  .chat-dictation-section .chat-clinical-inline p {
    display: block;
    white-space: pre-wrap;
  }
  .chat-dictation-footer {
    font-size: 0.72rem;
    font-style: italic;
    opacity: 0.7;
  }
  .chat-section-card {
    background-color: rgba(20, 23, 21, 0.68);
    border: 1px solid rgba(255, 255, 255, 0.13);
    border-radius: 0.5rem;
    padding: 0.65rem 0.8rem;
  }
  .chat-caveats-card {
    background-color: rgba(120, 83, 20, 0.16);
    border: 1px solid rgba(251, 191, 36, 0.28);
    border-radius: 0.5rem;
    padding: 0.65rem 0.8rem;
  }
  /* Citation chips by kind. Colours are theme tokens (pacs-ai-theme):
     a model result is lime (primary) on 20% lime over the page background
     (contrast 8.2:1), a published source is neutral-light on neutral-dark
     (7.5:1). Both backgrounds are opaque, so the number keeps its contrast
     on any card. */
  .chat-citation-chip-model {
    color: hsl(var(--primary, 79 86.3% 68.4%));
    background-color: color-mix(in srgb, hsl(var(--primary, 79 86.3% 68.4%)) 20%, hsl(var(--background, 120 6.7% 8.8%)));
    border-color: hsl(var(--primary, 79 86.3% 68.4%) / 0.55);
  }
  .chat-citation-chip-source {
    color: hsl(var(--neutral-light, 214 69% 81%));
    background-color: hsl(var(--neutral-dark, 214 16% 21%));
    border-color: hsl(var(--neutral, 213 22% 59%) / 0.6);
  }
  .chat-citation-chip-model:hover,
  .chat-citation-chip-model[aria-expanded='true'] {
    border-color: hsl(var(--primary, 79 86.3% 68.4%));
  }
  .chat-citation-chip-source:hover,
  .chat-citation-chip-source[aria-expanded='true'] {
    border-color: hsl(var(--neutral-light, 214 69% 81%));
  }
  .chat-citation-key {
    display: flex;
    gap: 0.75rem;
    margin-bottom: 0.35rem;
    font-size: 0.7rem;
    color: rgba(255, 255, 255, 0.7);
  }
  .chat-citation-key-model::before,
  .chat-citation-key-source::before {
    content: '●';
    margin-right: 0.25rem;
  }
  .chat-citation-key-model::before {
    color: hsl(var(--primary, 79 86.3% 68.4%));
  }
  .chat-citation-key-source::before {
    color: hsl(var(--neutral-light, 214 69% 81%));
  }
  .chat-sources-card {
    background-color: rgba(0, 0, 0, 0.22);
    border: 1px solid rgba(255, 255, 255, 0.09);
    border-radius: 0.5rem;
    padding: 0.55rem 0.75rem;
    font-size: 0.8rem;
  }
  .chat-section-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 0.5rem;
    padding-bottom: 0.35rem;
    margin-bottom: 0.4rem;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  }
  .chat-section-title {
    font-size: 0.82rem;
    font-weight: 700;
    color: #ffffff;
  }
  .chat-section-subtitle {
    font-size: 0.74rem;
    line-height: 1.35;
    color: rgba(255, 255, 255, 0.72);
    margin-top: 0.125rem;
  }
  .chat-card-provenance {
    font-size: 0.68rem;
    color: rgba(255, 255, 255, 0.55);
    font-style: italic;
  }
  .chat-card-markdown p:last-child,
  .chat-card-markdown ul:last-child,
  .chat-card-markdown ol:last-child {
    margin-bottom: 0;
  }
  .chat-card-markdown ul,
  .chat-card-markdown ol {
    margin-left: 1.15rem;
  }
  .chat-answer-footer {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    padding-top: 0.15rem;
    font-size: 0.8rem;
    color: rgba(255, 255, 255, 0.82);
  }
  /* A report made from a dot phrase */
  .chat-report-card {
    background-color: #2B2E2C;
    border-radius: 0.5rem;
    padding: 1.1rem 1.25rem 1.25rem;
    font-size: 0.875rem;
    line-height: 1.35;
  }
  .chat-report-header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.75rem;
  }
  .chat-report-header h3 {
    flex: 1;
    font-size: 1rem;
    font-weight: 600;
  }
  .chat-report-header span,
  .chat-report-source,
  .chat-report-left-out {
    font-size: 0.75rem;
    color: rgba(255, 255, 255, 0.65);
  }
  .chat-report-section {
    margin-top: 0.9rem;
  }
  .chat-report-section[data-joined] {
    margin-top: 0;
  }
  .chat-report-section h4 {
    font-weight: 600;
    margin-bottom: 0.15rem;
  }
  .chat-report-line {
    display: grid;
    grid-template-columns: 0.375rem minmax(0, 1fr);
    column-gap: 0.625rem;
    margin: 0 -0.5rem;
    padding: 0.2rem 0.5rem;
    border-radius: 0.25rem;
  }
  .chat-report-line:hover,
  .chat-report-line:focus {
    background-color: #373A38;
    outline: none;
  }
  .chat-report-line:focus-visible {
    outline: 1px solid #C8F469;
  }
  /* The label above its text: two columns wrap every line at the width of the chat. */
  .chat-report-pair > span {
    display: block;
  }
  .chat-report-pair > span:first-child {
    font-size: 0.75rem;
    line-height: 1.2;
    color: rgba(255, 255, 255, 0.7);
  }
  /* A line that stands without a title: "Tronc commun : ...". */
  .chat-report-section[data-untitled] .chat-report-pair > span {
    display: inline;
    font-size: inherit;
    line-height: inherit;
  }
  .chat-report-line[data-kind='predicted'] .chat-report-pair > span:first-child {
    color: inherit;
  }
  /* A conclusion can have several lines. */
  .chat-report-text {
    white-space: pre-line;
    overflow-wrap: anywhere;
  }
  .chat-report-dot {
    width: 0.375rem;
    height: 0.375rem;
    margin-top: 0.4rem;
    border-radius: 9999px;
    background-color: #FFFFFF;
  }
  .chat-report-line[data-kind='model'] .chat-report-dot,
  .chat-report-line[data-kind='measured'] .chat-report-dot {
    background-color: #5CC8E8;
  }
  .chat-report-line[data-kind='rule'] .chat-report-dot {
    background-color: transparent;
    border: 1.5px solid rgba(255, 255, 255, 0.75);
  }
  .chat-report-line[data-kind='predicted'] {
    color: #FBBF24;
  }
  .chat-report-line[data-kind='predicted'] .chat-report-dot {
    background-color: #FBBF24;
  }
  .chat-report-line:not([data-state='written']) {
    color: rgba(255, 255, 255, 0.65);
  }
  /* A line written by the chat model: marked until the user edits or accepts it. */
  .chat-report-line[data-kind='ai'] .chat-report-dot {
    background-color: #C4A7FF;
  }
  .chat-report-ai {
    grid-column: 2;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.75rem;
    font-size: 0.75rem;
    color: rgba(255, 255, 255, 0.8);
  }
  .chat-report-ai-caution {
    color: #FFC857;
  }
  .chat-report-ai-mark {
    border: 1px solid #C4A7FF;
    border-radius: 0.25rem;
    padding: 0 0.3rem;
    color: #C4A7FF;
  }
  /* Read by a screen reader at any time, seen on the line pointed at. */
  .chat-report-source {
    grid-column: 2;
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .chat-report-line:hover .chat-report-source,
  .chat-report-line:focus-within .chat-report-source {
    position: static;
    width: auto;
    height: auto;
    clip-path: none;
  }
  /* In sight at any time: the values of this model are not of its last run. */
  .chat-report-newer-run {
    margin-top: 0.5rem;
    font-size: 0.75rem;
    color: #FBBF24;
  }
  /* In a line: under its text, not in the column of the dot. */
  .chat-report-line > .chat-report-newer-run {
    grid-column: 2;
    margin-top: 0.15rem;
  }
  .chat-report-edit span {
    display: block;
    font-size: 0.75rem;
    color: rgba(255, 255, 255, 0.65);
  }
  .chat-report-edit textarea {
    width: 100%;
    resize: vertical;
    background-color: #1E211F;
    border: 1px solid rgba(255, 255, 255, 0.25);
    border-radius: 0.25rem;
    padding: 0.25rem 0.5rem;
  }
  .chat-report-edit textarea:focus {
    border-color: #C8F469;
    outline: none;
  }
  .chat-report-length {
    grid-column: 2;
    font-size: 0.75rem;
    color: rgba(255, 255, 255, 0.65);
  }
  .chat-report-length[data-over='true'] {
    color: #FBBF24;
  }
  .chat-report-left-out {
    margin-top: 0.9rem;
  }
  .chat-report-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-top: 1.1rem;
  }
  /* In sight with the findings, whatever the length of the report. */
  .chat-report-sticky {
    position: sticky;
    /* Over the padding of the list of messages: no text shows below. */
    bottom: -1rem;
    margin: 0.9rem -1.25rem -1.25rem;
    padding: 0.65rem 1.25rem 0.85rem;
    gap: 0.375rem;
    background-color: #2B2E2C;
    border-top: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 0 0 0.5rem 0.5rem;
  }
  /* Equal buttons, whatever the language or the state: a button is wider than the others only when
     its label needs it. A label is never cut: without room, a button goes to the next row. */
  .chat-report-buttons {
    display: flex;
    flex: 1 1 100%;
    flex-wrap: wrap;
    min-width: 0;
    gap: 0.375rem;
  }
  .chat-report-buttons .chat-report-button {
    flex: 1 0 5rem;
    min-width: max-content;
    max-width: 9.5rem;
    padding: 0 0.5rem;
    font-size: 0.8125rem;
  }
  .chat-report-open {
    width: 100%;
    font-size: 0.75rem;
    color: #FFFFFF;
  }
  .chat-report-link {
    font-size: 0.75rem;
    color: #C8F469;
    text-decoration: underline;
  }
  .chat-report-link:focus-visible {
    outline: 2px solid #C8F469;
  }
  .chat-report-button:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }
  .chat-report-button {
    border: 1px solid rgba(255, 255, 255, 0.25);
    border-radius: 0.375rem;
    height: 2rem;
    padding: 0 0.9rem;
    white-space: nowrap;
  }
  .chat-report-button:hover {
    border-color: rgba(255, 255, 255, 0.6);
  }
  .chat-report-button:focus-visible {
    outline: 2px solid #C8F469;
    outline-offset: 2px;
  }
  .chat-report-button[aria-disabled='true'] {
    cursor: not-allowed;
    opacity: 0.7;
  }
  .chat-report-primary {
    background-color: #C8F469;
    border-color: #C8F469;
    color: #1E211F;
  }
  .chat-report-primary[aria-disabled='true'],
  .chat-report-primary[aria-disabled='true']:hover {
    background-color: #3A3D3A;
    border-color: #4A4E4A;
    color: #A5ABA5;
    opacity: 1;
  }
  .chat-phrase-list {
    position: absolute;
    bottom: calc(100% + 0.5rem);
    left: 0;
    right: 0;
    z-index: 10;
    max-height: 14rem;
    overflow-y: auto;
    background-color: #2B2E2C;
    border: 1px solid rgba(255, 255, 255, 0.2);
    border-radius: 0.5rem;
    padding: 0.25rem;
    font-size: 0.875rem;
  }
  .chat-phrase-list li {
    display: flex;
    gap: 0.75rem;
    padding: 0.4rem 0.6rem;
    border-radius: 0.25rem;
    cursor: pointer;
  }
  .chat-phrase-list li span:last-child {
    color: rgba(255, 255, 255, 0.65);
  }
  .chat-phrase-list li[aria-selected='true'],
  .chat-phrase-list li:hover {
    background-color: #3C403D;
  }
`;
