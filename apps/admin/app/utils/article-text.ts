import { parseArticleMarkdown, toArticleMarkdown, toPlainText, withoutPanelRedirects } from '@tasuke/sdk';
import type { ArticleBlock, ArticleCallout, ArticleCalloutKind, ArticleDocument, ArticleTable, ArticleTableCell, MarkdownBlock, MarkdownInline } from '@tasuke/sdk';
import type { JSONContent } from '@tiptap/core';
import { INLINE_FALLBACKS, blocksOf, contentOfBlocks, contentOfInlines, contentOfPlainText, inlinesOf, steady } from './rich-text';

/**
 * The editor's document and the markdown of an article (ADR-0170 §1): what `rich-text.ts` does for a message, with the blocks an article has more, a table, a callout and a video. They sit at
 * the top of the text, and a cell holds one line of inline text, in the editor as in the markdown.
 */

/** The node names of the article's own blocks in the editor (`article-extensions.ts`). */
export const ARTICLE_NODES = { table: 'table', row: 'tableRow', cell: 'tableCell', callout: 'callout', video: 'video' } as const;

// Editor → markdown

const tableOf = (node: JSONContent): ArticleTable | undefined => {
  const rows = (node.content ?? []).map((row) => (row.content ?? []).map((cell): ArticleTableCell => inlinesOf(cell.content ?? [])));
  const width = Math.max(0, ...rows.map((row) => row.length));
  const [header, ...rest] = rows.map((row) => [...row, ...Array.from({ length: width - row.length }, (): ArticleTableCell => [])]);
  return header === undefined || width === 0 ? undefined : { type: 'table', header, rows: rest };
};

const articleBlocksOf = (nodes: readonly JSONContent[]): ArticleBlock[] =>
  nodes.flatMap((node): ArticleBlock[] => {
    if (node.type === ARTICLE_NODES.table) {
      const table = tableOf(node);
      return table === undefined ? [] : [table];
    }
    if (node.type === ARTICLE_NODES.video) return [{ type: 'video', videoId: String(node.attrs?.videoId), title: String(node.attrs?.title) }];
    if (node.type !== ARTICLE_NODES.callout) return blocksOf([node], false);
    const children = blocksOf(node.content ?? [], true);
    return children.length === 0 ? [] : [{ type: 'callout', kind: node.attrs?.kind as ArticleCalloutKind, children }];
  });

const mapCells = (table: ArticleTable, map: (cell: ArticleTableCell) => ArticleTableCell): ArticleTable => ({ ...table, header: table.header.map(map), rows: table.rows.map((row) => row.map(map)) });

const readsBack = (block: ArticleBlock): boolean => {
  const markdown = toArticleMarkdown({ blocks: [block] });
  const parsed = parseArticleMarkdown(markdown);
  return parsed.ok && toArticleMarkdown(parsed.document) === markdown;
};

/** A cell whose formatting would not read back loses the least of it, never its words. */
const steadyCell = (cell: ArticleTableCell): ArticleTableCell => {
  const alone = (children: ArticleTableCell): ArticleTable => ({ type: 'table', header: [children], rows: [] });
  if (readsBack(alone(cell))) return cell;
  for (const fallback of INLINE_FALLBACKS) {
    const next = fallback(cell);
    if (readsBack(alone(next))) return next;
  }
  return [{ type: 'text', value: toPlainText({ blocks: [{ type: 'paragraph', children: cell }] }) }];
};

const steadyCallout = (callout: ArticleCallout): ArticleBlock[] => {
  const next: ArticleCallout = { ...callout, children: callout.children.map(steady) };
  return readsBack(next) ? [next] : [...next.children];
};

const steadyArticle = (block: ArticleBlock): ArticleBlock[] => {
  if (block.type === 'table') return [mapCells(block, steadyCell)];
  if (block.type === 'callout') return steadyCallout(block);
  return block.type === 'video' ? [block] : [steady(block)];
};

/** A link copied from the panel leads where its redirect page leads (ADR-0108 §8). */
const withoutRedirects = (block: ArticleBlock, panelOrigin: string): ArticleBlock => {
  const blocks = (children: readonly MarkdownBlock[]): readonly MarkdownBlock[] => withoutPanelRedirects({ blocks: children }, panelOrigin).blocks;
  if (block.type === 'table')
    return mapCells(block, (cell) => {
      const [line] = blocks([{ type: 'paragraph', children: cell }]);
      return line?.type === 'paragraph' ? line.children : cell;
    });
  if (block.type === 'callout') return { ...block, children: blocks(block.children) };
  return block.type === 'video' ? block : (blocks([block])[0] ?? block);
};

/**
 * The editor's document (`editor.getJSON()`) as the markdown of an article: what is counted, saved and published. A table wider than an article takes is written as it is: the API refuses
 * it and says why, instead of the panel changing what the author made.
 */
export function articleMarkdown(content: JSONContent, panelOrigin?: string): { readonly markdown: string; readonly document: ArticleDocument } {
  const written = articleBlocksOf(content.content ?? []);
  const blocks = (panelOrigin === undefined ? written : written.map((block) => withoutRedirects(block, panelOrigin))).flatMap(steadyArticle);
  const markdown = toArticleMarkdown({ blocks });
  const parsed = parseArticleMarkdown(markdown);
  return { markdown, document: parsed.ok ? parsed.document : { blocks } };
}

// Markdown → editor

const cellContent = (children: readonly MarkdownInline[]): JSONContent => {
  const content = contentOfInlines(children);
  return { type: ARTICLE_NODES.cell, ...(content.length === 0 ? {} : { content }) };
};

const contentOfBlock = (block: ArticleBlock): JSONContent[] => {
  if (block.type === 'table') return [{ type: ARTICLE_NODES.table, content: [block.header, ...block.rows].map((row) => ({ type: ARTICLE_NODES.row, content: row.map(cellContent) })) }];
  if (block.type === 'callout') return [{ type: ARTICLE_NODES.callout, attrs: { kind: block.kind }, content: contentOfBlocks(block.children, {}) }];
  if (block.type === 'video') return [{ type: ARTICLE_NODES.video, attrs: { videoId: block.videoId, title: block.title } }];
  return contentOfBlocks([block], {});
};

/** The markdown of an article as the editor's content; one that does not parse (it never should: the API refuses it) opens as the words it is. */
export function contentOfArticle(markdown: string): JSONContent {
  const parsed = parseArticleMarkdown(markdown);
  if (!parsed.ok) return contentOfPlainText(markdown);
  const content = parsed.document.blocks.flatMap(contentOfBlock);
  return { type: 'doc', content: content.length === 0 ? [{ type: 'paragraph' }] : content };
}

// Paste

const LINES = 'p, div, li, ul, ol, dl, dt, dd, h1, h2, h3, h4, h5, h6, blockquote, pre, section, article, figure, figcaption, table, thead, tbody, tfoot, tr, td, th, caption';

/** The merged cells of a table as separate ones: the words stay in the first, the rest are empty, and every row ends as long as the longest. */
function splitMergedCells(table: HTMLTableElement): void {
  const pending: number[] = []; // by column, how many of the rows to come a cell above still covers
  const rows = [...table.rows];
  const empty = (): HTMLElement => table.ownerDocument.createElement('td');
  for (const row of rows) {
    let column = 0;
    const covered = (before: Node | null): void => {
      for (; (pending[column] ?? 0) > 0; column += 1) {
        row.insertBefore(empty(), before);
        pending[column] = (pending[column] ?? 0) - 1;
      }
    };
    for (const cell of [...row.cells]) {
      covered(cell);
      const [width, height] = [Math.min(Math.max(cell.colSpan, 1), 50), Math.max(cell.rowSpan, 1)];
      for (let extra = 1; extra < width; extra += 1) cell.after(empty());
      for (let offset = 0; offset < width; offset += 1) pending[column + offset] = height - 1;
      column += width;
      cell.removeAttribute('colspan');
      cell.removeAttribute('rowspan');
    }
    covered(null);
  }
  const width = Math.max(0, ...rows.map((row) => row.cells.length));
  for (const row of rows) while (row.cells.length < width) row.append(empty());
}

/** Pasted HTML before the editor reads it: a cell holds one line, so its paragraphs, lists and inner tables become words with a space between them. Nothing of it runs or is fetched. */
export function pastedHtmlForArticle(html: string): string {
  if (!/<table[\s>]/i.test(html)) return html;
  const page = new DOMParser().parseFromString(html, 'text/html');
  for (const table of [...page.querySelectorAll('table')].filter((each) => each.parentElement?.closest('table') === null)) {
    for (const caption of [...table.querySelectorAll('caption')].filter((each) => each.closest('table') === table)) {
      const title = page.createElement('p');
      title.append(...caption.childNodes);
      table.before(title);
      caption.remove();
    }
    for (const cell of [...table.querySelectorAll('td, th')].filter((each) => each.closest('table') === table)) {
      for (const lineBreak of cell.querySelectorAll('br')) lineBreak.replaceWith(' ');
      for (const line of [...cell.querySelectorAll(LINES)].reverse()) line.replaceWith(' ', ...line.childNodes, ' ');
      cell.normalize();
      const [first, last] = [cell.firstChild, cell.lastChild];
      if (first?.nodeType === 3) first.textContent = (first.textContent ?? '').trimStart();
      if (last?.nodeType === 3) last.textContent = (last.textContent ?? '').trimEnd();
    }
    splitMergedCells(table);
  }
  return page.body.innerHTML;
}
