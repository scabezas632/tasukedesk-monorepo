import { describe, expect, it } from 'vitest';
import type { LinearConnectionState, LinearProductLink, LinearProductLinkSummary } from '@tasuke/sdk';
import { connectionStanding, linearCallbackAnswerOf, linkDraftOf, linkedProductRows, rememberLinearReturn, statesBody, syncBody, takeLinearReturn } from '../linear';

const connection = (status: 'CONNECTED' | 'REVOKED') => ({ workspace: { id: 'w1', name: 'Acme', urlKey: 'acme' }, status, connectedAt: '2026-11-26T12:00:00.000Z', connectedBy: null });

class MemoryStore {
  readonly items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
}

describe('the standing of the Linear connection (ADR-0124 §1)', () => {
  it.each<[string, LinearConnectionState, ReturnType<typeof connectionStanding>]>([
    ['an installation without a Linear app', { configured: false, connection: null }, 'notConfigured'],
    ['an organization that never connected', { configured: true, connection: null }, 'disconnected'],
    ['a working connection', { configured: true, connection: connection('CONNECTED') }, 'connected'],
    ['a connection Linear revoked', { configured: true, connection: connection('REVOKED') }, 'revoked'],
  ])('reads %s', (_label, state, standing) => {
    expect(connectionStanding(state)).toBe(standing);
  });

  it('keeps a connection the installation can no longer renew visible: the app is gone, the link stays to disconnect', () => {
    expect(connectionStanding({ configured: false, connection: connection('CONNECTED') })).toBe('connected');
  });
});

describe('the answer Linear brings back to the callback page', () => {
  it('submits the state and the code', () => {
    expect(linearCallbackAnswerOf({ state: 's', code: 'c' })).toEqual({ kind: 'SUBMIT', state: 's', code: 'c' });
  });

  it.each([
    ['a refusal of the consent', { error: 'access_denied', state: 's' }, 'LINEAR_CONSENT_DENIED'],
    ['another error of Linear', { error: 'server_error' }, 'LINEAR_CONNECTION_FAILED'],
    ['no code', { state: 's' }, 'LINEAR_CONNECTION_FAILED'],
    ['a repeated parameter', { state: ['s', 't'], code: 'c' }, 'LINEAR_CONNECTION_FAILED'],
  ])('fails with %s', (_label, query, code) => {
    expect(linearCallbackAnswerOf(query)).toEqual({ kind: 'FAILED', code });
  });
});

describe('the way back from Linear', () => {
  it('returns once to the screen that started the connection, and to the organization page otherwise', () => {
    const store = new MemoryStore();
    rememberLinearReturn(store, '/platform/linear?tab=1');
    expect(takeLinearReturn(store)).toBe('/platform/linear?tab=1');
    expect(takeLinearReturn(store)).toBe('/platform/linear');
  });

  it('never returns to another site', () => {
    const store = new MemoryStore();
    rememberLinearReturn(store, '//evil.example.com');
    expect(takeLinearReturn(store)).toBe('/platform/linear');
    store.setItem('tasuke.linear-connect.return', 'https://evil.example.com');
    expect(takeLinearReturn(store)).toBe('/platform/linear');
  });
});

describe('the products of the organization page', () => {
  const summary = (productId: string): LinearProductLinkSummary => ({ productId, team: { id: 't1', name: 'Infraestructura', key: 'INF' }, project: { id: 'p1', name: 'Soporte interno' }, commentMode: 'INTERNAL_NOTE', workspaceMismatch: false });

  it('lists every product by name, with its link or none, linked ones first', () => {
    const rows = linkedProductRows([{ id: 'b', name: 'Mesa de ayuda' }, { id: 'a', name: 'TI' }, { id: 'c', name: 'Atención' }], [summary('a')]);
    expect(rows.map((row) => [row.productName, row.link?.team.key ?? null])).toEqual([
      ['TI', 'INF'],
      ['Atención', null],
      ['Mesa de ayuda', null],
    ]);
  });

  it('keeps a link whose product the catalog no longer lists, by its id, so it is not hidden', () => {
    expect(linkedProductRows([], [summary('gone')])).toEqual([{ productId: 'gone', productName: 'gone', link: summary('gone') }]);
  });
});

describe("the drafts of a product's link (ADR-0124 §1, §3, §4, §6)", () => {
  const saved: LinearProductLink = {
    workspaceId: 'w1',
    workspaceMismatch: false,
    team: { id: 't1', name: 'Infraestructura', key: 'INF' },
    project: { id: 'p1', name: 'Soporte interno' },
    commentMode: 'PUBLIC_REPLY',
    content: { publicMessages: true, internalNotes: false },
    statusesFromLinear: [{ linearStateId: 's-done', statusId: 'solved' }],
    statusesToLinear: [{ statusId: 'open', linearStateId: 's-started' }],
    linkedAt: '2026-11-26T12:00:00.000Z',
    linkedBy: null,
    updatedAt: '2026-11-26T12:00:00.000Z',
    updatedBy: null,
  };

  it('starts a product without a link with comments as internal notes and both switches off', () => {
    expect(linkDraftOf(null)).toEqual({ teamId: '', projectId: '', commentMode: 'INTERNAL_NOTE', publicMessages: false, internalNotes: false, fromLinear: {}, toLinear: {} });
  });

  it('starts from the saved link', () => {
    expect(linkDraftOf(saved)).toEqual({ teamId: 't1', projectId: 'p1', commentMode: 'PUBLIC_REPLY', publicMessages: true, internalNotes: false, fromLinear: { 's-done': 'solved' }, toLinear: { open: 's-started' } });
  });

  it('saves the synchronization with the status tables as they were saved, never the other tab\'s unsaved rows', () => {
    const draft = { ...linkDraftOf(saved), commentMode: 'INTERNAL_NOTE' as const, projectId: '', fromLinear: { 's-done': 'open' } };
    expect(syncBody(draft, saved)).toEqual({
      teamId: 't1',
      projectId: null,
      commentMode: 'INTERNAL_NOTE',
      content: { publicMessages: true, internalNotes: false },
      statusesFromLinear: [{ linearStateId: 's-done', statusId: 'solved' }],
      statusesToLinear: [{ statusId: 'open', linearStateId: 's-started' }],
    });
  });

  it('empties the status tables when the team changes: the states of the old team are not the new one\'s', () => {
    expect(syncBody({ ...linkDraftOf(saved), teamId: 't2' }, saved)).toMatchObject({ teamId: 't2', statusesFromLinear: [], statusesToLinear: [] });
    expect(syncBody({ ...linkDraftOf(null), teamId: 't2' }, null)).toMatchObject({ teamId: 't2', projectId: null, statusesFromLinear: [], statusesToLinear: [] });
  });

  it('saves the states with the synchronization as it was saved, leaving out the states that do not sync', () => {
    const draft = { ...linkDraftOf(saved), commentMode: 'INTERNAL_NOTE' as const, fromLinear: { 's-done': 'solved', 's-todo': '' }, toLinear: { open: '', solved: 's-done' } };
    expect(statesBody(draft, saved)).toEqual({
      teamId: 't1',
      projectId: 'p1',
      commentMode: 'PUBLIC_REPLY',
      content: { publicMessages: true, internalNotes: false },
      statusesFromLinear: [{ linearStateId: 's-done', statusId: 'solved' }],
      statusesToLinear: [{ statusId: 'solved', linearStateId: 's-done' }],
    });
  });

  // Review t9f: the tables only show active statuses and the team's current states; a row hidden from them is never saved again unseen.
  it('leaves out of «Estados» the rows of statuses or states the tables do not show', () => {
    const draft = { ...linkDraftOf(saved), fromLinear: { 's-done': 'solved', 's-gone': 'open', 's-started': 'archived' }, toLinear: { solved: 's-done', archived: 's-done', open: 's-gone' } };
    const body = statesBody(draft, saved, { stateIds: ['s-done', 's-started'], statusIds: ['open', 'solved'] });
    expect(body.statusesFromLinear).toEqual([{ linearStateId: 's-done', statusId: 'solved' }]);
    expect(body.statusesToLinear).toEqual([{ statusId: 'solved', linearStateId: 's-done' }]);
  });
});
