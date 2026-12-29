import { Node } from '@tiptap/core';
import type { AnyExtension, Editor, JSONContent } from '@tiptap/core';
import { Fragment, Slice } from '@tiptap/pm/model';
import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model';
import { Plugin, TextSelection } from '@tiptap/pm/state';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { CellSelection, TableMap, addColumnAfter, addRowAfter, deleteColumn, deleteRow, deleteTable, goToNextCell, isInTable, nextCell, selectedRect, selectionCell, tableEditing } from '@tiptap/pm/tables';
import StarterKit from '@tiptap/starter-kit';
import { VueNodeViewRenderer } from '@tiptap/vue-3';
import type { VueNodeViewRendererOptions } from '@tiptap/vue-3';
import type { Component } from 'vue';
import { ARTICLE_CALLOUT_KINDS, MAX_ARTICLE_TABLE_COLUMNS } from '@tasuke/sdk';
import type { ArticleCalloutKind } from '@tasuke/sdk';
import { ICON_PATHS } from '../components/ui/icons';
import { CALLOUT_ICON } from './article-marks';
import { ARTICLE_NODES } from './article-text';
import { AttachmentImage, EmojiShortcodes, TwoListLevels, starterOptions } from './rich-text-extensions';
import type { RichTextSchemaOptions } from './rich-text-extensions';
import { EDITOR_NODES } from './rich-text';

/**
 * The schema of the editor of an article (ADR-0170 §1): the one of a message without its files, with tables and callouts, both only at the top of the text. A cell holds one line of
 * inline text, as in the markdown, and the first row of a table is its header, whichever row that is. The tables are ProseMirror's own (`@tiptap/pm/tables`).
 */

export interface ArticleSchemaOptions {
  readonly calloutLabel: (kind: ArticleCalloutKind) => string;
  /** What draws an image in the field; without one, a plain image does. It never reaches what is written or copied. */
  readonly imageView?: Component;
}

const kindOf = (value: unknown): ArticleCalloutKind => ARTICLE_CALLOUT_KINDS.find((kind) => kind === value) ?? 'NOTE';

const ArticleDocument = Node.create({ name: 'doc', topNode: true, content: '(block | articleBlock)+' });

const Callout = Node.create<{ label: (kind: ArticleCalloutKind) => string }>({
  name: ARTICLE_NODES.callout,
  group: 'articleBlock',
  content: 'block+',
  defining: true,
  addOptions: () => ({ label: (kind) => kind }),
  addAttributes: () => ({ kind: { default: 'NOTE', parseHTML: (element: HTMLElement) => kindOf(element.getAttribute('data-callout')), renderHTML: () => ({}) } }),
  parseHTML: () => [{ tag: 'div[data-callout]', contentElement: '[data-callout-text]' }],
  renderHTML({ node }) {
    const kind = kindOf(node.attrs.kind);
    const svg = 'http://www.w3.org/2000/svg';
    return [
      'div',
      { 'data-callout': kind, class: `article-callout article-callout--${kind.toLowerCase()}` },
      ['p', { class: 'article-callout__mark', contenteditable: 'false' }, [`${svg} svg`, { viewBox: '0 0 24 24', width: '18', height: '18', 'aria-hidden': 'true' }, [`${svg} path`, { d: ICON_PATHS[CALLOUT_ICON[kind]] }]], ['span', this.options.label(kind)]],
      ['div', { 'data-callout-text': '', class: 'article-callout__text' }, 0],
    ];
  },
});

const ROLES: Readonly<Record<string, string>> = { [ARTICLE_NODES.table]: 'table', [ARTICLE_NODES.row]: 'row', [ARTICLE_NODES.cell]: 'cell' };
/** No merged cells: what a pasted table merges is read as separate cells, and the empty ones are filled. */
const one = { default: 1, parseHTML: () => 1, renderHTML: () => ({}) };

const Cell = Node.create({
  name: ARTICLE_NODES.cell,
  content: `(text | ${EDITOR_NODES.image})*`,
  isolating: true,
  addAttributes: () => ({ colspan: one, rowspan: one, colwidth: { default: null, parseHTML: () => null, renderHTML: () => ({}) } }),
  parseHTML: () => [{ tag: 'td' }, { tag: 'th' }],
  renderHTML: () => ['td', 0],
});
const Row = Node.create({ name: ARTICLE_NODES.row, content: `${ARTICLE_NODES.cell}+`, parseHTML: () => [{ tag: 'tr' }], renderHTML: () => ['tr', 0] });

/** The words of what is pasted, on one line, with the images among them. */
function inLine(slice: Slice, state: EditorState): Fragment {
  const nodes: ProseMirrorNode[] = [];
  const space = (): void => {
    if (nodes.length > 0) nodes.push(state.schema.text(' '));
  };
  slice.content.descendants((node) => {
    if (node.isText || node.type.name === EDITOR_NODES.image) nodes.push(node);
    else if (node.isTextblock || node.type.name === 'hardBreak') space();
  });
  return Fragment.fromArray(nodes);
}

const Table = Node.create({
  name: ARTICLE_NODES.table,
  group: 'articleBlock',
  content: `${ARTICLE_NODES.row}+`,
  isolating: true,
  priority: 1000,
  extendNodeSchema: (extension) => (ROLES[extension.name] === undefined ? {} : { tableRole: ROLES[extension.name] }),
  parseHTML: () => [{ tag: 'table' }],
  renderHTML: () => ['div', { class: 'article-table article-table--written' }, ['table', ['tbody', 0]]],
  addKeyboardShortcuts() {
    const { editor } = this;
    const inTable = (run: () => void) => (): boolean => {
      if (!isInTable(editor.state)) return false;
      run();
      return true;
    };
    const send = (tr: Transaction): void => editor.view.dispatch(tr);
    /** The cell below, or the line after the table. */
    const down = inTable(() => {
      const { tr } = editor.state;
      const cell = selectionCell(editor.state);
      const below = nextCell(cell, 'vert', 1);
      if (below !== null) return send(tr.setSelection(TextSelection.near(tr.doc.resolve(below.pos + 1))).scrollIntoView());
      const after = cell.after(-1);
      if (tr.doc.nodeAt(after)?.type.name !== 'paragraph') tr.insert(after, editor.schema.nodes.paragraph!.create());
      send(tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1))).scrollIntoView());
    });
    /** At the edge of a cell there is nothing to join: the cell never takes its neighbour in. */
    const atEdge = (edge: 'start' | 'end') => (): boolean => {
      const { selection } = editor.state;
      if (selection instanceof CellSelection || !selection.empty || !isInTable(editor.state)) return false;
      const { parentOffset, parent } = selection.$from;
      return parentOffset === (edge === 'start' ? 0 : parent.content.size);
    };
    return {
      Tab: inTable(() => {
        if (goToNextCell(1)(editor.state, send)) return;
        addRowAfter(editor.state, send);
        goToNextCell(1)(editor.state, send);
      }),
      'Shift-Tab': inTable(() => void goToNextCell(-1)(editor.state, send)),
      Enter: down,
      'Shift-Enter': down,
      'Mod-Enter': down,
      Backspace: atEdge('start'),
      Delete: atEdge('end'),
    };
  },
  addProseMirrorPlugins: () => [
    tableEditing(), // takes a pasted table inside another, cell by cell
    new Plugin({
      props: {
        handlePaste: (view, _event, slice) => {
          if (!isInTable(view.state)) return false;
          view.dispatch(view.state.tr.replaceSelection(new Slice(inLine(slice, view.state), 0, 0)).scrollIntoView());
          return true;
        },
      },
    }),
  ],
});

/** What is done on the button of an image is not done to the image: without this, a press on the icon of the button selected the image, and the next key took it away. */
const stopEvent: NonNullable<VueNodeViewRendererOptions['stopEvent']> = ({ event }) => event.target instanceof Element && event.target.closest('button') !== null;
const imageOf = (view: Component | undefined): typeof AttachmentImage => (view === undefined ? AttachmentImage : AttachmentImage.extend({ addNodeView: () => VueNodeViewRenderer(view, { stopEvent }) }));

export function articleExtensions(options: RichTextSchemaOptions, article: ArticleSchemaOptions): AnyExtension[] {
  return [
    StarterKit.configure({ ...starterOptions(options), document: false, trailingNode: {} }), // a line to write on after a table or a callout at the end
    ArticleDocument,
    imageOf(article.imageView).configure({ imageSource: options.imageSource, imageLabel: options.imageLabel }),
    Callout.configure({ label: article.calloutLabel }),
    Table,
    Row,
    Cell,
    EmojiShortcodes,
    TwoListLevels,
  ];
}

// What the tools of the bar do. Each one keeps the focus in the text without scrolling the page.

const run = (editor: Editor, change: (tr: Transaction, state: EditorState, dispatch: ((tr: Transaction) => void) | undefined) => boolean): void => {
  editor
    .chain()
    .focus(undefined, { scrollIntoView: false })
    .command(({ tr, state, dispatch }) => change(tr, state, dispatch as ((tr: Transaction) => void) | undefined))
    .run();
};

export const inArticleTable = (editor: Editor): boolean => isInTable(editor.state);

/** A table of three columns under its header, after the block the caret is in, or in place of an empty line. */
export function insertArticleTable(editor: Editor): void {
  const rowOf = (): JSONContent => ({ type: ARTICLE_NODES.row, content: Array.from({ length: 3 }, () => ({ type: ARTICLE_NODES.cell })) });
  const table = editor.schema.nodeFromJSON({ type: ARTICLE_NODES.table, content: [rowOf(), rowOf(), rowOf()] });
  run(editor, (tr) => {
    const { $from } = tr.selection;
    const top = $from.depth === 0 ? undefined : $from.node(1);
    const empty = top?.type.name === 'paragraph' && top.content.size === 0;
    const at = top === undefined ? tr.selection.to : empty ? $from.before(1) : $from.after(1);
    tr.replaceWith(at, empty ? $from.after(1) : at, table);
    tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1)));
    return true;
  });
}

export type ArticleTableAction = 'rowAfter' | 'columnAfter' | 'deleteRow' | 'deleteColumn' | 'deleteTable';
/** The last row, or the last column, takes the table with it. The caret stays in what is left of it, so the next change is made on the same table. */
export function changeArticleTable(editor: Editor, action: ArticleTableAction): void {
  const { map, bottom, top, left, right, tableStart } = selectedRect(editor.state);
  const command = {
    rowAfter: addRowAfter,
    columnAfter: addColumnAfter,
    deleteRow: bottom - top >= map.height ? deleteTable : deleteRow,
    deleteColumn: right - left >= map.width ? deleteTable : deleteColumn,
    deleteTable,
  }[action];
  run(editor, (tr, state, dispatch) => {
    if (!command(state, dispatch)) return false;
    const table = tr.doc.nodeAt(tableStart - 1);
    const inside = tr.selection.from > tableStart && tr.selection.to < tableStart + (table?.content.size ?? 0);
    if (command !== deleteTable && table !== null && !inside) tr.setSelection(TextSelection.near(tr.doc.resolve(tableStart + table.content.size), -1));
    return true;
  });
}
export const canWidenArticleTable = (editor: Editor): boolean => TableMap.get(selectionCell(editor.state).node(-1)).width < MAX_ARTICLE_TABLE_COLUMNS;

const calloutAround = ($pos: ResolvedPos): { readonly node: ProseMirrorNode; readonly at: number } | undefined => {
  const node = $pos.depth === 0 ? undefined : $pos.node(1);
  return node?.type.name === ARTICLE_NODES.callout ? { node, at: $pos.before(1) } : undefined;
};
/** The kind of the callout the caret is in. */
export const articleCallout = (editor: Editor): ArticleCalloutKind | undefined => {
  const around = calloutAround(editor.state.selection.$from);
  return around === undefined ? undefined : kindOf(around.node.attrs.kind);
};
const isPlainBlock = (node: ProseMirrorNode): boolean => (node.type.spec.group ?? '').split(' ').includes('block');
/** Turns the selected blocks into a callout, a callout into one of another kind, and one of the same kind back into plain text. */
export function toggleArticleCallout(editor: Editor, kind: ArticleCalloutKind): void {
  run(editor, (tr) => {
    const { $from, $to, from, to } = tr.selection;
    const around = calloutAround($from);
    if (around !== undefined && kindOf(around.node.attrs.kind) !== kind) {
      tr.setNodeMarkup(around.at, undefined, { kind });
      return true;
    }
    const start = around === undefined ? ($from.depth === 0 ? from : $from.before(1)) : around.at + 1;
    const end = around === undefined ? ($to.depth === 0 ? to : $to.after(1)) : around.at + around.node.nodeSize - 1;
    const range = tr.doc.resolve(start).blockRange(tr.doc.resolve(end));
    if (range === null) return false;
    if (around !== undefined) {
      tr.lift(range, 0);
      return true;
    }
    for (let index = range.startIndex; index < range.endIndex; index += 1) if (!isPlainBlock(tr.doc.child(index))) return false;
    tr.wrap(range, [{ type: editor.schema.nodes[ARTICLE_NODES.callout]!, attrs: { kind } }]);
    return true;
  });
}
