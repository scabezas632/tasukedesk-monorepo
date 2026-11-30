/** The marks of Linear's markdown that change what text means (a link, emphasis, code, a heading, a table, HTML), so what a person wrote stays text. */
const MARKDOWN_MARK = /[\\`*_{}[\]()#<>|~]/g;
export const escaped = (text: string): string => text.replace(MARKDOWN_MARK, (mark) => `\\${mark}`);
/** One line of a field: a line break in a subject or a name would end the field's line and start markdown of its own. */
export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
export const linked = (text: string, url: string | undefined): string => (url === undefined ? text : `[${text}](${url})`);
/** A text a person wrote as a markdown quote: escaped, each of its lines quoted, an ellipsis where the source cut it. */
export const quoted = (text: string, truncated: boolean): string =>
  `${escaped(text)}${truncated ? '…' : ''}`
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join('\n');
