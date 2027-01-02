import { describe, expect, it, vi } from 'vitest';
import { createEscalationMoves, escalationMoveTargets } from '../escalation-moves';

const item = (id: string, state: string) => ({ id, state, ticketIds: ['t1'], number: 'UNO-1' }) as never;
const refusal = (code: string) => Object.assign(new Error(code), { data: { statusCode: 403, data: { code } } });

function setup(api: (url: string, options?: { method?: string; body?: unknown }) => Promise<unknown> = () => Promise.resolve(undefined)) {
  const call = vi.fn(api);
  const refresh = vi.fn(() => Promise.resolve());
  const moves = createEscalationMoves({ api: call, refresh });
  return { moves, call, refresh };
}

// ADR-0129 §5: the table of moves, exactly as the ADR gives it.
describe('the destinations of an escalation card', () => {
  it('are the ones of the table of moves', () => {
    expect(escalationMoveTargets('PENDING').map((move) => [move.to, move.kind])).toEqual([
      ['IN_PROGRESS', 'take'],
      ['RETURNED', 'return'],
    ]);
    expect(escalationMoveTargets('IN_PROGRESS').map((move) => [move.to, move.kind])).toEqual([
      ['PENDING', 'release'],
      ['AWAITING_INFORMATION', 'request-information'],
      ['RESOLVED', 'resolve'],
      ['RETURNED', 'return'],
    ]);
    expect(escalationMoveTargets('AWAITING_INFORMATION').map((move) => [move.to, move.kind])).toEqual([['IN_PROGRESS', 'provide-information']]);
  });

  it('are none for a closed escalation', () => {
    expect(escalationMoveTargets('RESOLVED')).toEqual([]);
    expect(escalationMoveTargets('RETURNED')).toEqual([]);
  });

  it('are none for one whose customer has their data frozen (ADR-0191 §5), and some when another of its tickets does', () => {
    const { moves } = setup();
    const frozen = (id: string) => ({ id, frozenAt: '2026-10-08T07:00:00.000Z' });
    const of = (tickets: readonly object[]) => ({ id: 'e1', state: 'PENDING', ticketIds: ['t1', 't2'], tickets }) as never;
    expect([moves.targets(of([{ id: 't2' }, frozen('t1')])), moves.movable(of([frozen('t1')]))]).toEqual([[], false]);
    expect(moves.movable(of([{ id: 't1' }, frozen('t2')]))).toBe(true);
  });

  it('ask for words in the steps that need them: the question, the answer, the resolution and the reason', () => {
    expect(escalationMoveTargets('IN_PROGRESS').map((move) => move.text)).toEqual([false, true, true, true]);
    expect(escalationMoveTargets('PENDING').map((move) => move.text)).toEqual([false, true]);
  });
});

describe('moving an escalation card', () => {
  it('takes it with the route of the detail, waits for the API and reads the two columns again', async () => {
    let answer: () => void = () => undefined;
    const { moves, call, refresh } = setup(() => new Promise((resolve) => (answer = () => resolve(undefined))));
    const done = moves.move(item('e1', 'PENDING'), 'IN_PROGRESS');
    expect(call).toHaveBeenCalledWith('/api/escalations/e1/take', { method: 'POST' });
    expect(moves.state.moving).toEqual({ e1: 'IN_PROGRESS' });
    expect(refresh).not.toHaveBeenCalled();
    answer();
    expect(await done).toBe(true);
    expect(refresh).toHaveBeenCalledWith(['PENDING', 'IN_PROGRESS']);
    expect(moves.state.moving).toEqual({});
    expect(moves.state.announcement).toMatchObject({ kind: 'moved', number: 'UNO-1', state: 'IN_PROGRESS' });
  });

  it('releases an escalation back to PENDING without asking for words', async () => {
    const { moves, call } = setup();
    expect(await moves.move(item('e1', 'IN_PROGRESS'), 'PENDING')).toBe(true);
    expect(call).toHaveBeenCalledWith('/api/escalations/e1/release', { method: 'POST' });
    expect(moves.state.asking).toBeUndefined();
  });

  it.each([
    ['IN_PROGRESS', 'AWAITING_INFORMATION', '/api/escalations/e1/request-information', { question: 'Which build?' }],
    ['AWAITING_INFORMATION', 'IN_PROGRESS', '/api/escalations/e1/provide-information', { answer: 'Build 12' }],
    ['IN_PROGRESS', 'RESOLVED', '/api/escalations/e1/resolve', { resolution: 'Fixed' }],
    ['IN_PROGRESS', 'RETURNED', '/api/escalations/e1/return', { reason: 'Not ours' }],
    ['PENDING', 'RETURNED', '/api/escalations/e1/return', { reason: 'Not ours' }],
  ])('asks for the words of %s to %s first and sends them to the route of the detail', async (from, to, url, body) => {
    const { moves, call } = setup();
    expect(await moves.move(item('e1', from), to)).toBe(false);
    expect(call).not.toHaveBeenCalled();
    expect(moves.state.asking?.move.to).toBe(to);
    expect(moves.state.moving).toEqual({});
    const text = Object.values(body)[0] as string;
    expect(await moves.submit(text)).toBe(true);
    expect(call).toHaveBeenCalledWith(url, { method: 'POST', body });
    expect(moves.state.asking).toBeUndefined();
  });

  it('puts the card back, with no API call, when the words are cancelled', async () => {
    const { moves, call } = setup();
    await moves.move(item('e1', 'IN_PROGRESS'), 'RESOLVED');
    moves.cancel();
    expect(moves.state.asking).toBeUndefined();
    expect(moves.state.moving).toEqual({});
    expect(call).not.toHaveBeenCalled();
  });

  it('is not optimistic: a refusal leaves the card where it was with the code, announced, and reads nothing', async () => {
    const { moves, refresh } = setup(() => Promise.reject(refusal('ESCALATION_ACTION_NOT_ALLOWED_FOR_ROLE')));
    expect(await moves.move(item('e1', 'PENDING'), 'IN_PROGRESS')).toBe(false);
    expect(moves.state.moving).toEqual({});
    expect(moves.state.failures.e1).toEqual({ to: 'IN_PROGRESS', code: 'ESCALATION_ACTION_NOT_ALLOWED_FOR_ROLE' });
    expect(moves.state.announcement).toMatchObject({ kind: 'refused', number: 'UNO-1', state: 'IN_PROGRESS', code: 'ESCALATION_ACTION_NOT_ALLOWED_FOR_ROLE' });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('reads the columns again when the refusal says the escalation is not where the board shows it', async () => {
    const { moves, refresh } = setup(() => Promise.reject(refusal('INVALID_ESCALATION_TRANSITION')));
    await moves.move(item('e1', 'PENDING'), 'IN_PROGRESS');
    expect(refresh).toHaveBeenCalledWith(['PENDING', 'IN_PROGRESS']);
  });

  it('clears the failure of a card when it is moved again, and asks nothing for a state that is not a destination', async () => {
    let fail = true;
    const { moves, call } = setup(() => (fail ? Promise.reject(refusal('X')) : Promise.resolve(undefined)));
    await moves.move(item('e1', 'PENDING'), 'IN_PROGRESS');
    expect(moves.state.failures.e1).toBeDefined();
    expect(await moves.move(item('e1', 'PENDING'), 'RESOLVED')).toBe(false);
    expect(moves.state.failures.e1).toBeDefined();
    fail = false;
    await moves.move(item('e1', 'PENDING'), 'IN_PROGRESS');
    expect(moves.state.failures.e1).toBeUndefined();
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('moves a card once at a time', async () => {
    const { moves, call } = setup(() => new Promise(() => undefined));
    void moves.move(item('e1', 'PENDING'), 'IN_PROGRESS');
    expect(await moves.move(item('e1', 'PENDING'), 'RETURNED')).toBe(false);
    expect(call).toHaveBeenCalledTimes(1);
  });
});
