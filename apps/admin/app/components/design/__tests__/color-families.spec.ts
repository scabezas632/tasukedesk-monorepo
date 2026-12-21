import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { distance, paletteOf, THEMES } from './theme-palette';

const APP = fileURLToPath(new URL('../../../', import.meta.url));

/**
 * ADR-0160: colours that mean different things look different. The contrast specs hold a colour against its ground and never against its neighbour, so «Resuelto» and an urgent ticket shared a
 * red, and an internal note and a warning a yellow, with every one of them passing AA.
 */
describe('the distance between two colours', () => {
  it('is zero for one colour and grows with the difference, for a colour blind eye too', () => {
    expect(distance('#c8391f', '#c8391f')).toBe(0);
    expect(distance('#000000', '#ffffff')).toBeCloseTo(100, 0);
    expect(distance('#c8391f', '#17602d', 'protanopia')).toBeLessThan(distance('#c8391f', '#17602d'));
  });
});

describe.each(THEMES)('the colours of different meanings, in the %s theme', (theme) => {
  const { hex } = paletteOf(theme);
  const apart = (a: string, b: string, vision?: Parameters<typeof distance>[2]): number => {
    expect(hex(a), a).not.toBe('');
    expect(hex(b), b).not.toBe('');
    return distance(hex(a), hex(b), vision);
  };

  it.each([
    ['a solved ticket from an urgent one', '--seal-solved', '--triage-urgent', 15],
    ['a solved ticket from an error', '--seal-solved', '--color-error-line', 15],
    ['a reply that left from one that did not', '--color-success-ink', '--color-error-line', 15],
    ['a new ticket from one in progress', '--seal-new', '--seal-open', 10],
    ['an internal note from a warning', '--note-bg', '--color-warning-bg', 4.5],
    ['the tape of a note from the edge of a warning', '--note-tape', '--color-warning-line', 8],
  ])('tells %s', (_, a, b, least) => {
    expect(apart(a, b)).toBeGreaterThanOrEqual(least);
  });

  it('tells the four priorities apart, for a colour blind eye too', () => {
    const tapes = ['urgent', 'high', 'normal', 'low'].map((tape) => `--triage-${tape}`);
    for (const [index, a] of tapes.entries()) {
      for (const b of tapes.slice(index + 1)) {
        expect(apart(a, b), `${a} and ${b}`).toBeGreaterThanOrEqual(9);
        for (const vision of ['protanopia', 'deuteranopia'] as const) expect(apart(a, b, vision), `${a} and ${b}, ${vision}`).toBeGreaterThanOrEqual(7);
      }
    }
  });

  // DESIGN.md, «The SLA badge's own colours»: the badge lies beside the tape and is never read as one.
  it.each(['urgent', 'high', 'normal', 'low'])('tells the ground of a ticket at risk from the %s tape', (tape) => {
    expect(apart('--color-warning-bg', `--triage-${tape}`)).toBeGreaterThanOrEqual(6);
  });
});

describe('the open ticket in dark', () => {
  it('is a layer the eye can tell from the list beside it', () => {
    const { hex } = paletteOf('dark');
    expect(distance(hex('--color-surface-pane'), hex('--color-surface'))).toBeGreaterThanOrEqual(3.5);
  });
});

describe('the colours with one use', () => {
  const users = (token: string): string[] =>
    globSync('**/*.{vue,css}', { cwd: APP })
      .filter((file) => file !== 'assets/css/tokens.css' && readFileSync(`${APP}/${file}`, 'utf8').includes(`var(${token})`))
      .sort();

  it('draws the solved green in the solved seal, and in its node of the workflow, alone', () => {
    expect(users('--seal-solved')).toEqual(['components/tickets/StatusSeal.vue', 'components/workflow/WorkflowCanvas.vue']);
  });

  it('never says how a reply was delivered in the colour of a priority', () => {
    expect(users('--triage-urgent')).not.toContain('components/tickets/TicketMessages.vue');
  });
});
