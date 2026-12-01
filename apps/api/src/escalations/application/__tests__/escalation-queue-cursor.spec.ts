import { describe, expect, it } from 'vitest';
import { encodeIdCursor } from '../../../shared/application/page-query.js';
import { NO_LEVEL_SLA_DUE } from '../../domain/level-sla.js';
import { decodeClosedCursor, decodeClosedTeamQueueCursor, decodeHelpDeskCursor, decodeTeamQueueCursor, encodeClosedCursor, encodeClosedTeamQueueCursor, encodeHelpDeskCursor, encodeTeamQueueCursor } from '../escalation-queue-cursor.js';
import type { HelpDeskView } from '../escalation-queue-cursor.js';

const ID = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';
const DUE = new Date('2036-06-02T18:00:00.000Z');
const raw = (keys: unknown[]): string => Buffer.from(JSON.stringify(keys)).toString('base64url');

// Product decision of 2026-10-16: the cursors of the queues carry the due key of their last row, so a page goes on exactly where the previous one ended.
describe('the cursors of the escalation queues', () => {
  it.each([
    ['a due instant', DUE],
    ['no running clock', NO_LEVEL_SLA_DUE],
  ])('reads back the position of the queue of a team, with %s', (_, dueKey) => {
    expect(decodeTeamQueueCursor(encodeTeamQueueCursor({ dueKey, id: ID })).unwrap()).toEqual({ dueKey, id: ID });
  });

  it.each<[HelpDeskView, boolean]>([
    ['all', true],
    ['all', false],
    ['assigned', true],
    ['assigned', false],
    ['opened', true],
    ['opened', false],
  ])('reads back the position of the view %s of «Mis derivaciones» in either group (waiting: %s)', (view, awaiting) => {
    expect(decodeHelpDeskCursor(view, encodeHelpDeskCursor(view, { awaiting, dueKey: DUE, id: ID })).unwrap()).toEqual({ awaiting, dueKey: DUE, id: ID });
  });

  it.each<HelpDeskView>(['all', 'assigned', 'opened'])('reads back the position of the closed escalations of the view %s (ADR-0062 §2, ADR-0129 §6)', (view) => {
    expect(decodeClosedCursor(view, encodeClosedCursor(view, { closedAt: DUE, id: ID })).unwrap()).toEqual({ closedAt: DUE, id: ID });
  });

  it('reads back the position of the closed escalations of the queue of a team (ADR-0129 §6)', () => {
    expect(decodeClosedTeamQueueCursor(encodeClosedTeamQueueCursor({ closedAt: DUE, id: ID })).unwrap()).toEqual({ closedAt: DUE, id: ID });
  });

  it('keeps the cursor of the closed escalations an agent opened as it was before ADR-0129 (a page in flight goes on)', () => {
    expect(decodeClosedCursor('opened', raw(['oc', DUE.getTime(), ID])).unwrap()).toEqual({ closedAt: DUE, id: ID });
  });

  it('refuses the cursor of the closed escalations of another view or queue, and of the open ones', () => {
    const closed = (view: HelpDeskView) => encodeClosedCursor(view, { closedAt: DUE, id: ID });
    expect(decodeClosedCursor('all', closed('assigned')).isNone()).toBe(true);
    expect(decodeClosedCursor('opened', closed('all')).isNone()).toBe(true);
    expect(decodeClosedCursor('all', encodeClosedTeamQueueCursor({ closedAt: DUE, id: ID })).isNone()).toBe(true);
    expect(decodeClosedTeamQueueCursor(closed('opened')).isNone()).toBe(true);
    expect(decodeClosedTeamQueueCursor(encodeTeamQueueCursor({ dueKey: DUE, id: ID })).isNone()).toBe(true);
    expect(decodeTeamQueueCursor(encodeClosedTeamQueueCursor({ closedAt: DUE, id: ID })).isNone()).toBe(true);
  });

  // ADR-0062 §3: a cursor of another view or state is a 422 `cursor`.
  it.each<[string, HelpDeskView, HelpDeskView]>([
    ['«Todas»', 'all', 'assigned'],
    ['«Asignadas a mí»', 'assigned', 'opened'],
    ['«Derivé yo»', 'opened', 'all'],
  ])('refuses a cursor of %s in another view', (_, from, to) => {
    expect(decodeHelpDeskCursor(to, encodeHelpDeskCursor(from, { awaiting: false, dueKey: DUE, id: ID })).isNone()).toBe(true);
    expect(decodeHelpDeskCursor(to, encodeHelpDeskCursor(from, { awaiting: true, dueKey: DUE, id: ID })).isNone()).toBe(true);
  });

  it('refuses a cursor of the open escalations for the closed ones, and the other way round', () => {
    expect(decodeClosedCursor('opened', encodeHelpDeskCursor('opened', { awaiting: false, dueKey: DUE, id: ID })).isNone()).toBe(true);
    expect(decodeHelpDeskCursor('opened', encodeClosedCursor('opened', { closedAt: DUE, id: ID })).isNone()).toBe(true);
    expect(decodeClosedCursor('opened', encodeTeamQueueCursor({ dueKey: DUE, id: ID })).isNone()).toBe(true);
  });

  it('canonicalizes the id it reads', () => {
    expect(decodeTeamQueueCursor(raw(['q', DUE.getTime(), ID.toUpperCase()])).unwrap().id).toBe(ID);
  });

  it.each([
    ['a cursor of before the due key (the id alone)', encodeIdCursor(ID)],
    ['a cursor of «Mis derivaciones»', encodeHelpDeskCursor('all', { awaiting: false, dueKey: DUE, id: ID })],
    ['a cursor of the closed escalations an agent opened', encodeClosedCursor('opened', { closedAt: DUE, id: ID })],
    ['an instant that is not one', raw(['q', 'soon', ID])],
    ['an instant past the last one a date holds', raw(['q', 8.64e15 + 1, ID])],
    ['a negative instant', raw(['q', -1, ID])],
    ['an id that is not one', raw(['q', DUE.getTime(), 'nope'])],
    ['one key too many', raw(['q', DUE.getTime(), ID, 1])],
    ['text that is no cursor', 'not a cursor!'],
    ['an empty text', ''],
    ['a text too long', 'a'.repeat(201)],
  ])('refuses %s for the queue of a team', (_, text) => {
    expect(decodeTeamQueueCursor(text).isNone()).toBe(true);
  });

  it.each([
    ['a cursor of before the due key (the group and the id)', `w${encodeIdCursor(ID)}`],
    ['the other one of before (the second group)', `o${encodeIdCursor(ID)}`],
    ['a cursor of the queue of a team', encodeTeamQueueCursor({ dueKey: DUE, id: ID })],
    ['a group that is not one', raw(['x', DUE.getTime(), ID])],
    ['a missing instant', raw(['tw', ID])],
    ['a group without its view (made before ADR-0062)', raw(['w', DUE.getTime(), ID])],
  ])('refuses %s for «Mis derivaciones»', (_, text) => {
    expect(decodeHelpDeskCursor('all', text).isNone()).toBe(true);
  });
});
