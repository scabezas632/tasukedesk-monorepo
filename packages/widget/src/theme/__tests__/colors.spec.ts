// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = fileURLToPath(new URL('../../', import.meta.url));
const THEME = 'theme/theme.ts';
const COLOR_LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(/i;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sources(path);
    return path.endsWith('.ts') ? [path] : [];
  });
}

describe('colours', () => {
  it('are written only in the theme, as tokens the host can override', () => {
    const offenders = sources(src)
      .map((path) => relative(src, path))
      .filter((path) => path !== THEME && COLOR_LITERAL.test(readFileSync(join(src, path), 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('give every colour and the radius a Tasuke default', () => {
    const theme = readFileSync(join(src, THEME), 'utf8');
    for (const variable of ['--tasuke-accent', '--tasuke-radius', '--tasuke-ink', '--tasuke-surface']) {
      expect(theme, variable).toMatch(new RegExp(`var\\(${variable},\\s*[^)\\s]`));
    }
  });

  // The widget loads no interface font, so it names none: unset, the fonts are inherited from the page (test/layout.spec.ts proves it in a browser).
  it('name no default font face', () => {
    const theme = readFileSync(join(src, THEME), 'utf8');
    expect(theme).toMatch(/--_font: var\(--tasuke-font\);/);
    expect(theme).toMatch(/--_font-heading: var\(--tasuke-font-heading, var\(--tasuke-font\)\);/);
  });
});
