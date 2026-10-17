import { describe, expect, it } from 'vitest';
import { createLookup } from '../directory';
import { BLOCKING_CODES, refusalMessageKey, transitionsFrom } from '../transitions';
import type { WorkflowVersion } from '@tasuke/sdk';

const lookup = createLookup({
  defaultNewStatusId: 'new',
  statuses: [
    { id: 'new', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null },
    { id: 'prog', name: 'En progreso', category: 'OPEN', archived: false, syncRole: null },
    { id: 'wait', name: 'Esperando cliente', category: 'WAITING_CUSTOMER', archived: false, syncRole: null },
    { id: 'old', name: 'Revisión antigua', category: 'ON_HOLD', archived: true, syncRole: null },
    { id: 'done', name: 'Resuelto', category: 'SOLVED', archived: false, syncRole: null },
  ],
  topics: [],
  teams: [],
  agents: [],
  companies: [],
});
const edge = (fromStatusId: string, toStatusId: string): WorkflowVersion['transitions'][number] => ({ fromStatusId, toStatusId, conditions: { assigneeOnly: false, minimumRole: null, teamIds: [] }, validators: [] });
const workflow = (...transitions: WorkflowVersion['transitions']): WorkflowVersion => ({ id: 'w', number: 2, productId: 'p', publishedAt: '2026-10-01T00:00:00.000Z', transitions });

describe('the moves of a ticket', () => {
  it('are the edges of ITS workflow version that leave its current status, with the name and category of where they go', () => {
    const moves = transitionsFrom(workflow(edge('new', 'prog'), edge('prog', 'wait'), edge('prog', 'done')), 'prog', lookup);
    expect(moves).toEqual([
      { statusId: 'wait', name: 'Esperando cliente', category: 'WAITING_CUSTOMER' },
      { statusId: 'done', name: 'Resuelto', category: 'SOLVED' },
    ]);
  });

  it('leave out the statuses that are archived: a ticket cannot move to one', () => {
    expect(transitionsFrom(workflow(edge('new', 'old'), edge('new', 'prog')), 'new', lookup).map((move) => move.statusId)).toEqual(['prog']);
  });

  it('leave out a status the directory does not know, rather than show an id', () => {
    expect(transitionsFrom(workflow(edge('new', 'ghost')), 'new', lookup)).toEqual([]);
  });

  it('are none when the ticket has no way out, or the workflow is not there yet', () => {
    expect(transitionsFrom(workflow(edge('new', 'prog')), 'done', lookup)).toEqual([]);
    expect(transitionsFrom(undefined, 'new', lookup)).toEqual([]);
  });

  it('are listed once each even when the workflow has two edges to the same status', () => {
    expect(transitionsFrom(workflow(edge('new', 'prog'), edge('new', 'prog')), 'new', lookup)).toHaveLength(1);
  });

  it('follow the order of the categories and then the name, so they do not move around', () => {
    const moves = transitionsFrom(workflow(edge('new', 'done'), edge('new', 'wait'), edge('new', 'prog')), 'new', lookup);
    expect(moves.map((move) => move.statusId)).toEqual(['prog', 'wait', 'done']);
  });
});

describe('the refusals that block a move', () => {
  it('are the three codes the API gives when the workflow says no', () => {
    expect([...BLOCKING_CODES].sort()).toEqual(['INVALID_TRANSITION', 'TRANSITION_NOT_ALLOWED', 'TRANSITION_VALIDATION_FAILED']);
  });
});

describe('the words of a refused move', () => {
  const has = (key: string): boolean => ['errors.TRANSITION_VALIDATION_FAILED', 'errors.TRANSITION_NOT_ALLOWED', 'errors.UNKNOWN'].includes(key);

  it('say the open escalations when the validator that refused it is NO_OPEN_ESCALATIONS (golden rule 6, ADR-0064 §4)', () => {
    expect(refusalMessageKey({ code: 'TRANSITION_VALIDATION_FAILED', reason: 'NO_OPEN_ESCALATIONS' }, has)).toBe('escalations.panel.solvedBlocked');
  });

  it('keep the words of the code for any other refusal, the same reason under another code included', () => {
    expect(refusalMessageKey({ code: 'TRANSITION_VALIDATION_FAILED', reason: undefined }, has)).toBe('errors.TRANSITION_VALIDATION_FAILED');
    expect(refusalMessageKey({ code: 'TRANSITION_VALIDATION_FAILED', reason: 'SOMETHING_NEW' }, has)).toBe('errors.TRANSITION_VALIDATION_FAILED');
    expect(refusalMessageKey({ code: 'TRANSITION_NOT_ALLOWED', reason: 'NO_OPEN_ESCALATIONS' }, has)).toBe('errors.TRANSITION_NOT_ALLOWED');
    expect(refusalMessageKey({ code: 'SOMETHING_NEW', reason: undefined }, has)).toBe('errors.UNKNOWN');
  });
});
