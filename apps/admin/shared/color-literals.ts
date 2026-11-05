/**
 * The guard of the design system: a color is a token (`var(--color-…)`), written once in `app/assets/css/tokens.css`. A literal in a component is a second source of truth that a
 * contrast fix, a new surface or a dark theme never reaches. `findColorLiterals` reads the style of a file and answers every hex color and every color function it finds, with its line.
 * For a single-file component only the `<style>` blocks are read (an id in the template or a string in the script is not a color); for a stylesheet, the whole file. It looks at the values
 * of declarations only (what comes before a `;` or a `}`, never what comes before a `{`), so the ids of a selector list such as `#fade, #add:focus` are not mistaken for hex
 * colors, and comments are ignored.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

export interface ColorLiteral {
  readonly line: number;
  readonly literal: string;
}

const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g;
const FUNCTION = /\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\(/g;

/** The same text with its comments blanked and, for a component, everything outside `<style>` blanked: newlines stay, so a position is still the line of the original. */
export function styleOf(source: string, file: string): string {
  const blank = (text: string): string => text.replace(/[^\n]/g, ' ');
  let kept = source;
  if (file.endsWith('.vue')) {
    kept = source.replace(/<style[^>]*>([\s\S]*?)<\/style>|[\s\S]+?(?=<style|$)/g, (whole: string, css: string | undefined) => (css === undefined ? blank(whole) : blank(whole.slice(0, whole.indexOf(css))) + css + blank(whole.slice(whole.indexOf(css) + css.length))));
  }
  return kept.replace(/\/\*[\s\S]*?\*\//g, blank);
}

export function findColorLiterals(source: string, file: string): ColorLiteral[] {
  const css = styleOf(source, file);
  const found: ColorLiteral[] = [];
  const lineAt = (index: number): number => css.slice(0, index).split('\n').length;
  // Chunks of text between braces and semicolons: one that ends in `{` is a selector (or the prelude of an at-rule), the others are declarations.
  for (const chunk of css.matchAll(/([^{};]*)([{};]|$)/g)) {
    if (chunk[2] === '{') continue;
    const text = chunk[1] ?? '';
    const colon = text.indexOf(':');
    if (colon === -1) continue;
    const start = (chunk.index ?? 0) + colon + 1;
    const value = text.slice(colon + 1);
    for (const pattern of [HEX, FUNCTION]) {
      for (const match of value.matchAll(pattern)) found.push({ line: lineAt(start + (match.index ?? 0)), literal: match[0] });
    }
  }
  return found.sort((a, b) => a.line - b.line);
}

export interface ColorLiteralInFile extends ColorLiteral {
  readonly file: string;
}

/**
 * Every literal in the components and stylesheets under `appRoot`, however deep, with the path relative to it. The palette (`assets/css/tokens.css`) is where colors are written and is not
 * read; neither are the tests (`__tests__`) and `node_modules`.
 */
export function findColorLiteralsIn(appRoot: string): ColorLiteralInFile[] {
  const palette = join(appRoot, 'assets', 'css', 'tokens.css');
  const found: ColorLiteralInFile[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== '__tests__' && entry.name !== 'node_modules') walk(path);
      } else if (/\.(vue|css)$/.test(entry.name) && path !== palette) {
        const file = relative(appRoot, path).split(sep).join('/');
        for (const literal of findColorLiterals(readFileSync(path, 'utf8'), file)) found.push({ file, ...literal });
      }
    }
  };
  walk(appRoot);
  return found;
}
