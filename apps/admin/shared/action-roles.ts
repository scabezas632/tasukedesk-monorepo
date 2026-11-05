/**
 * The split of the action colour (ADR-0100). `--color-action` fills what can be pressed; `--color-action-text` is the same indigo as text or a thin line. In dark the fill reads 3.0:1 on the
 * surface, too low for a word or a line, so a declaration that draws text or a line with `var(--color-action)` is a defect: `findActionAsLine` answers each one with its line and selector,
 * and `ACTION_LINE_ALLOWED` names the deliberate exceptions, each with its reason. For the proof that no focus ring lands on an action fill, `findFilledActionFocus` answers every rule that
 * fills an element with the action, with the focus rules of the same component that could draw its ring inset.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { styleOf } from './color-literals.ts';

/** The properties that draw text, a line or a ring: a colour here is read as a word, a stroke or an edge, never as a filled area of a control. `fill` is an SVG shape's colour, most often a mark or a
    line's end; `box-shadow` draws rings (an inset ring is a line). */
const LINE_PROPERTY = /^(?:color|caret-color|text-decoration(?:-color)?|outline(?:-color)?|stroke|fill|box-shadow|border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?(?:-color)?|column-rule(?:-color)?)$/;
/** `var(--color-action)` itself, with or without a fallback, not one of its siblings (`-text`, `-ink`, `-hover`). */
const ACTION = /var\(--color-action\s*[,)]/;
const FILL_PROPERTY = /^background(?:-color)?$/;

export interface ActionAllowance {
  readonly file: string;
  readonly selector: string;
  readonly property: string;
  readonly reason: string;
}

/** The deliberate uses of the fill as a line: each is the edge of an element filled with the same action, so the edge is part of the fill, not a line on a surface. */
export const ACTION_LINE_ALLOWED: readonly ActionAllowance[] = [
  {
    file: 'components/inbox/InboxFilters.vue',
    selector: '.filters__go',
    property: 'border',
    reason: 'the edge of the search button, filled with the action itself: it keeps the fill the same size as the field it closes',
  },
  {
    file: 'components/workflow/WorkflowCanvas.vue',
    selector: '.endpoint__dot',
    property: 'fill',
    reason: 'the dot at an end of a selected arrow, a filled handle to drag (3.0:1 on the surface as a graphic), not a line',
  },
];

export interface Declaration {
  readonly line: number;
  readonly selector: string;
  readonly property: string;
  readonly value: string;
}

/** Every declaration of a style with the selector of the rule it sits in (the innermost one, for nested rules) and its line. */
export function declarationsOf(source: string, file: string): Declaration[] {
  const css = styleOf(source, file);
  const lineAt = (index: number): number => css.slice(0, index).split('\n').length;
  const selectors: string[] = [];
  const found: Declaration[] = [];
  for (const chunk of css.matchAll(/([^{};]*)([{};]|$)/g)) {
    const text = chunk[1] ?? '';
    if (chunk[2] === '{') {
      selectors.push(text.trim().replace(/\s+/g, ' '));
      continue;
    }
    const colon = text.indexOf(':');
    if (colon !== -1 && selectors.length > 0) {
      const property = text.slice(0, colon).trim();
      if (/^-?-?[a-z][\w-]*$/.test(property)) {
        found.push({ line: lineAt((chunk.index ?? 0) + text.search(/\S/)), selector: selectors.at(-1)!, property, value: text.slice(colon + 1).trim() });
      }
    }
    if (chunk[2] === '}') selectors.pop();
  }
  return found;
}

export interface ActionAsLine {
  readonly file: string;
  readonly line: number;
  readonly selector: string;
  readonly property: string;
}

/** The declarations of a file that draw text or a line with the action fill, minus the allowed ones. */
export function findActionAsLine(source: string, file: string, allowed: readonly ActionAllowance[] = ACTION_LINE_ALLOWED): ActionAsLine[] {
  return declarationsOf(source, file)
    .filter(({ property, value }) => LINE_PROPERTY.test(property) && ACTION.test(value))
    .filter(({ selector, property }) => !allowed.some((entry) => entry.file === file && entry.selector === selector && entry.property === property))
    .map(({ line, selector, property }) => ({ file, line, selector, property }));
}

/** Every component and stylesheet under `appRoot` but the palette and the tests, with its path relative to it. */
export function stylesOf(appRoot: string): { readonly file: string; readonly source: string }[] {
  const palette = join(appRoot, 'assets', 'css', 'tokens.css');
  const files: { file: string; source: string }[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== '__tests__' && entry.name !== 'node_modules') walk(path);
      } else if (/\.(vue|css)$/.test(entry.name) && path !== palette) {
        files.push({ file: relative(appRoot, path).split(sep).join('/'), source: readFileSync(path, 'utf8') });
      }
    }
  };
  walk(appRoot);
  return files;
}

export const findActionAsLineIn = (appRoot: string, allowed: readonly ActionAllowance[] = ACTION_LINE_ALLOWED): ActionAsLine[] =>
  stylesOf(appRoot).flatMap(({ file, source }) => findActionAsLine(source, file, allowed));

/** An allowance that matches nothing any more: the exception went away, so its entry must go too. */
export const staleAllowancesIn = (appRoot: string, allowed: readonly ActionAllowance[] = ACTION_LINE_ALLOWED): ActionAllowance[] =>
  allowed.filter((entry) => findActionAsLineIn(appRoot, allowed.filter((other) => other !== entry)).every((hit) => hit.file !== entry.file || hit.selector !== entry.selector || hit.property !== entry.property));

export interface FilledActionFocus {
  readonly file: string;
  /** The rule that fills an element with the action. */
  readonly filled: string;
  /** The focus rules of the same component (its BEM block) that set where the ring goes, with what they set. */
  readonly rings: readonly { readonly selector: string; readonly offset?: string; readonly insetShadow: boolean }[];
}

/** The BEM block of a selector's first class: `.btn--action:hover` and `.btn:focus-visible` are both `btn`. */
const blockOf = (selector: string): string | undefined => /\.([a-z][a-z0-9-]*?)(?:__|--|[^a-z0-9-]|$)/i.exec(selector)?.[1];

/**
 * Every rule that fills an element with the action (or its hover), with the focus rules of its component. A ring is inset when its `outline-offset` is zero or negative, or when it is an inset
 * box-shadow; with no focus rule of its own the element takes the panel's (`base.css`: `outline-offset: var(--focus-offset)`).
 */
export function findFilledActionFocus(appRoot: string): FilledActionFocus[] {
  const found: FilledActionFocus[] = [];
  for (const { file, source } of stylesOf(appRoot)) {
    const declarations = declarationsOf(source, file);
    const fills = [...new Set(declarations.filter(({ property, value }) => FILL_PROPERTY.test(property) && /var\(--color-action(?:-hover)?\)/.test(value)).map(({ selector }) => selector))];
    for (const filled of fills) {
      const block = blockOf(filled);
      const focusSelectors = [...new Set(declarations.filter(({ selector }) => /:focus/.test(selector) && block !== undefined && blockOf(selector) === block).map(({ selector }) => selector))];
      const rings = focusSelectors.map((selector) => {
        const own = declarations.filter((declaration) => declaration.selector === selector);
        const offset = own.findLast(({ property }) => property === 'outline-offset')?.value;
        const insetShadow = own.some(({ property, value }) => property === 'box-shadow' && /\binset\b/.test(value) && /--color-focus/.test(value));
        return offset === undefined ? { selector, insetShadow } : { selector, offset, insetShadow };
      });
      found.push({ file, filled, rings });
    }
  }
  return found;
}

/** Whether an `outline-offset` value keeps the ring off the control: a positive length or the panel's `--focus-offset`. */
export const keepsRingOff = (offset: string): boolean => offset === 'var(--focus-offset)' || /^[1-9]\d*(?:\.\d+)?(?:px|rem|em)$/.test(offset) || /^0\.\d*[1-9]\d*(?:px|rem|em)$/.test(offset);
