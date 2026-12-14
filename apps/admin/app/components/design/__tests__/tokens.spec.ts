import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { declaredTokenNames, scaleOf } from '../tokens';

const app = fileURLToPath(new URL('../../../', import.meta.url));
const css = readFileSync(new URL('../../../assets/css/tokens.css', import.meta.url), 'utf8');

describe('the scales of the component catalog', () => {
  it('place every token of tokens.css in a scale, so a new family is placed on purpose (add its prefix to RULES in tokens.ts)', () => {
    const names = declaredTokenNames(css);
    expect(names.length).toBeGreaterThan(40);
    expect(names.filter((name) => scaleOf(name) === 'other')).toEqual([]);
  });

  it('draws no graph paper: the work area is a plain canvas, and sections and tables separate themselves with surfaces and lines', () => {
    expect(declaredTokenNames(css).filter((name) => name.startsWith('--paper'))).toEqual([]);
    expect(scaleOf('--paper-grid')).toBe('other');
  });

  it('keeps the type scale readable all day: 13px at the smallest, 14px for labels, a 15px body', () => {
    const size = (name: string): string => new RegExp(`${name}:\\s*([^;]+);`).exec(css)?.[1]?.trim() ?? '';
    expect(size('--text-xs')).toBe('0.8125rem');
    expect(size('--text-sm')).toBe('0.875rem');
    expect(size('--text-base')).toBe('0.9375rem');
  });

  it('sends a name of an unknown family to other', () => {
    expect(scaleOf('--chip-radius')).toBe('other');
  });

  it('reads the triage scale apart from the colors of the shell', () => {
    expect(scaleOf('--triage-urgent-ink')).toBe('triage');
    expect(scaleOf('--color-rail')).toBe('color');
    expect(scaleOf('--note-bg')).toBe('color');
    expect(scaleOf('--seal-solved')).toBe('triage');
    expect(scaleOf('--color-ground')).toBe('color');
    expect(scaleOf('--color-error-bg')).toBe('color');
  });
});

describe('the colours the panel paints with', () => {
  /** Painted with a name that was never declared, on screens this guard arrived after: fix the colour and take the line away, never add one. */
  const KNOWN = [
    'components/config/CustomerNoticeRulesRedirect.vue: --color-link',
    'components/config/SatisfactionSurveyPanel.vue: --color-surface-muted',
    'components/internal-requests/DependencyOriginNotice.vue: --color-link',
    'components/tickets/TicketDetail.vue: --color-link',
  ];

  // A `var()` of a name nobody declares paints nothing and says nothing: the border or the ground is simply not there.
  it('are all declared in tokens.css, or by the file that uses them', () => {
    const declared = new Set(declaredTokenNames(css));
    const missing = globSync('**/*.{vue,css}', { cwd: app }).flatMap((file) => {
      const source = readFileSync(`${app}/${file}`, 'utf8');
      const own = new Set(declaredTokenNames(source));
      return [...source.matchAll(/var\((--color-[\w-]+)\)/g)].map((match) => match[1]!).filter((name) => !declared.has(name) && !own.has(name)).map((name) => `${file}: ${name}`);
    });
    expect([...new Set(missing)].sort()).toEqual(KNOWN);
  });
});
