/**
 * The guard of the design system: a color is a token (`var(--color-…)`), written once in `app/assets/css/tokens.css`. A literal in a component is a second source of truth that a
 * contrast fix, a new surface or a dark theme never reaches. `findColorLiterals` reads the style of a file and answers every hex color and every color function it finds, with its line.
 * For a single-file component only the `<style>` blocks are read (an id in the template or a string in the script is not a color); for a stylesheet, the whole file. It looks at the values
 * of declarations, so an id selector such as `#add` is not mistaken for a hex color, and comments are ignored.
 */
export interface ColorLiteral {
  readonly line: number;
  readonly literal: string;
}

const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g;
const FUNCTION = /\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\(/g;
const DECLARATION = /([\w-]+)\s*:\s*([^;{}]*)/g;

/** The same text with its comments blanked and, for a component, everything outside `<style>` blanked: newlines stay, so a position is still the line of the original. */
function styleOf(source: string, file: string): string {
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
  for (const declaration of css.matchAll(DECLARATION)) {
    const value = declaration[2] ?? '';
    const start = (declaration.index ?? 0) + declaration[0].length - value.length;
    for (const pattern of [HEX, FUNCTION]) {
      for (const match of value.matchAll(pattern)) found.push({ line: lineAt(start + (match.index ?? 0)), literal: match[0] });
    }
  }
  return found.sort((a, b) => a.line - b.line);
}
