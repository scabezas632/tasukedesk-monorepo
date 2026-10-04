import { productsStatusEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { isStatusCategory, STATUS_CATEGORIES, StatusCategory } from '../status-category.js';

describe('StatusCategory (ADR-0002, golden rule 5: SLA, analytics and automations work on categories, never on status names)', () => {
  it('is the fixed set of six, in the order a ticket lives through them', () => {
    expect([...STATUS_CATEGORIES]).toEqual(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']);
    expect(Object.values(StatusCategory).sort()).toEqual([...STATUS_CATEGORIES].sort());
  });

  it('is the very set the status events declare in @tasuke/contracts (the two lists cannot drift apart)', () => {
    expect([...productsStatusEventSchemas['products.status-added'].shape.statusCategory.options]).toEqual([...STATUS_CATEGORIES]);
  });

  it('cannot be widened at runtime', () => {
    expect(Object.isFrozen(STATUS_CATEGORIES)).toBe(true);
  });

  it.each([...STATUS_CATEGORIES])('recognizes %s', (category) => {
    expect(isStatusCategory(category)).toBe(true);
  });

  it.each(['', 'new', 'PENDING_TRIAGE', 'DISCARDED', 'ARCHIVED'])('does not recognize %j: triage and discard are system states outside any category', (value) => {
    expect(isStatusCategory(value)).toBe(false);
  });
});
