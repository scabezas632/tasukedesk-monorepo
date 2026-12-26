import type { AnyExtension, Editor, JSONContent } from '@tiptap/core';
import type { IconName } from '../components/ui/icons';
import type { RichTextSchemaOptions } from './rich-text-extensions';

/** A tool of the editor's bar: a fixed square with a picture and a name, or a line of a menu. */
export interface RichTextTool {
  readonly key: string;
  readonly label: string;
  readonly icon: IconName;
  /** A format: whether it applies where the caret is. */
  readonly pressed?: boolean;
  /** A tool that opens a panel: whether it is open. */
  readonly expanded?: boolean;
  readonly disabled: boolean;
  /** Why a disabled tool cannot be used, as its title and its accessible description. */
  readonly note?: string;
  readonly run: () => void;
  /** What the tool opens in place of running: a menu over the text. */
  readonly menu?: readonly RichTextTool[];
}

/** The tools of one mode of the bar: `primary` in the bar while they fit, `extra` always in ⋯. */
export interface RichTextToolGroup {
  readonly primary: readonly RichTextTool[];
  readonly extra: readonly RichTextTool[];
}

/**
 * What a surface writes beyond a message (an article of Dojo, ADR-0170 §1): its own schema, its own markdown and its own tools. The editor knows nothing of them, so the composers of the
 * tickets never load them; without a dialect it is the editor of the messages.
 */
export interface RichTextDialect {
  readonly extensions: (options: RichTextSchemaOptions) => AnyExtension[];
  readonly write: (content: JSONContent, panelOrigin: string) => { readonly markdown: string; readonly document: { readonly blocks: readonly unknown[] } };
  readonly pastedHtml: (html: string) => string;
  /** The tools it adds to the insert ones; `undefined` before the editor exists: the bar is the same from the first paint. */
  readonly tools: (editor: Editor | undefined) => RichTextToolGroup;
  /** Those it adds to the bar of a sheet, which groups its own (a menu in place of several). */
  readonly sheetTools: (editor: Editor | undefined) => readonly RichTextTool[];
  /** The images it takes, by type, each described as it goes in. */
  readonly imageTypes: readonly string[];
  /** A file that is no image and the surface takes its own way (a video), chosen, pasted or dropped at a position: `true` when it is one. */
  readonly takeFile: (file: File, at: number | undefined) => boolean;
  readonly overLimit: (max: string) => string;
  readonly remoteImagesDropped: (count: number) => string;
}
