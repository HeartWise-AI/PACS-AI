/** A text to put in a regular expression, where each of its characters is only itself. */
export const escapeRegExp = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
