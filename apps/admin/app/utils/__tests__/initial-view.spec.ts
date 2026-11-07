import { describe, expect, it } from 'vitest';
import { initialViewPath } from '../initial-view';

describe('the initial view (ADR-0102 §5.2)', () => {
  it('lands on the view the agent chose', () => {
    expect(initialViewPath('assigned')).toBe('/assigned');
    expect(initialViewPath('discarded')).toBe('/discarded');
  });

  it('falls back to the inbox, without an error, for none or a view that is not one any more', () => {
    expect(initialViewPath(null)).toBe('/inbox');
    expect(initialViewPath(undefined)).toBe('/inbox');
    expect(initialViewPath('triage')).toBe('/inbox');
    expect(initialViewPath('a-removed-view')).toBe('/inbox');
  });
});
