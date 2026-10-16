import { describe, expect, it } from 'vitest';
import { encodeIdCursor } from '../../../shared/application/page-query.js';
import { NO_LEVEL_SLA_DUE } from '../../domain/level-sla.js';
import { decodeHelpDeskCursor, decodeTeamQueueCursor, encodeHelpDeskCursor, encodeTeamQueueCursor } from '../escalation-queue-cursor.js';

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

  it.each([true, false])('reads back the position of «Mis derivaciones» in either group (waiting: %s)', (awaiting) => {
    expect(decodeHelpDeskCursor(encodeHelpDeskCursor({ awaiting, dueKey: DUE, id: ID })).unwrap()).toEqual({ awaiting, dueKey: DUE, id: ID });
  });

  it('canonicalizes the id it reads', () => {
    expect(decodeTeamQueueCursor(raw(['q', DUE.getTime(), ID.toUpperCase()])).unwrap().id).toBe(ID);
  });

  it.each([
    ['a cursor of before the due key (the id alone)', encodeIdCursor(ID)],
    ['a cursor of «Mis derivaciones»', encodeHelpDeskCursor({ awaiting: false, dueKey: DUE, id: ID })],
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
    ['a missing instant', raw(['w', ID])],
  ])('refuses %s for «Mis derivaciones»', (_, text) => {
    expect(decodeHelpDeskCursor(text).isNone()).toBe(true);
  });
});
