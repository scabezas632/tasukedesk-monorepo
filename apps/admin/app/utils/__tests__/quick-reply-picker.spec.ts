import { describe, expect, it } from 'vitest';
import { insertAt, offeredUrl, renderBody, renderUrl, shortcutAt, teamsOf } from '../quick-reply-picker';

const offered = (teamId: string | null, teamName: string | null) => ({
  id: `r-${teamId ?? 'none'}`,
  scope: teamId === null ? ('PRODUCT' as const) : ('TEAM' as const),
  teamId,
  teamName,
  title: 'Reembolso',
  shortcut: null,
  text: 'Hola',
  topicIds: [],
  usage: 'ANY' as const,
  attachmentCount: 0,
  matchesTicketTopic: false,
});

describe('the quick reply picker of a composer (ADR-0080 §6)', () => {
  it('asks the BFF for the replies of a ticket composer, with only the filters that are set', () => {
    expect(offeredUrl({ composer: 'CUSTOMER_REPLY', ticketId: 't 1' }, { query: '', scope: '', teamId: '' })).toBe('/api/canned-responses?composer=CUSTOMER_REPLY&ticketId=t+1');
    expect(offeredUrl({ composer: 'INTERNAL_NOTE', ticketId: 't1' }, { query: ' reem ', scope: 'TEAM', teamId: 'team-1' })).toBe(
      '/api/canned-responses?composer=INTERNAL_NOTE&ticketId=t1&q=reem&scope=TEAM&teamId=team-1',
    );
    expect(offeredUrl({ composer: 'ESCALATION_NOTE', escalationId: 'e1' }, { query: '', scope: 'PERSONAL', teamId: '' })).toBe(
      '/api/canned-responses?composer=ESCALATION_NOTE&escalationId=e1&scope=PERSONAL',
    );
  });

  it('renders a reply for the same target it was offered on', () => {
    expect(renderUrl('a/b')).toBe('/api/canned-responses/a%2Fb/render');
    expect(renderBody({ composer: 'CUSTOMER_REPLY', ticketId: 't1' })).toEqual({ composer: 'CUSTOMER_REPLY', ticketId: 't1' });
    expect(renderBody({ composer: 'ESCALATION_NOTE', escalationId: 'e1' })).toEqual({ composer: 'ESCALATION_NOTE', escalationId: 'e1' });
  });

  it.each([
    ['/', 1, { start: 0, end: 1, query: '' }],
    ['/reem', 5, { start: 0, end: 5, query: 'reem' }],
    ['Hola /reem', 10, { start: 5, end: 10, query: 'reem' }],
    ['Hola\n/envio-2', 13, { start: 5, end: 13, query: 'envio-2' }],
    ['/reembolso y más', 3, { start: 0, end: 10, query: 're' }],
  ])('finds the shortcut being typed in %j at %i', (text, caret, expected) => {
    expect(shortcutAt(text, caret)).toEqual(expected);
  });

  it.each([
    ['y/o', 3],
    ['https://example.test', 8],
    ['/Reem', 5],
    ['/reem bolso', 11],
    ['Hola', 4],
    ['', 0],
  ])('finds no shortcut in %j at %i', (text, caret) => {
    expect(shortcutAt(text, caret)).toBeUndefined();
  });

  it('inserts a text between two positions and leaves the caret after it', () => {
    expect(insertAt('Hola /reem gracias', 5, 10, 'Te devolvemos el dinero.')).toEqual({ text: 'Hola Te devolvemos el dinero. gracias', caret: 29 });
    expect(insertAt('', 0, 0, 'Hola')).toEqual({ text: 'Hola', caret: 4 });
    expect(insertAt('abc', 9, 9, 'X')).toEqual({ text: 'abcX', caret: 4 });
  });

  it('keeps every team seen in the results, by name, to filter by it', () => {
    const first = teamsOf([], [offered('t1', 'Mesa de ayuda'), offered(null, null)]);
    expect(first).toEqual([{ id: 't1', name: 'Mesa de ayuda' }]);
    expect(teamsOf(first, [offered('t2', 'Facturación')])).toEqual([
      { id: 't2', name: 'Facturación' },
      { id: 't1', name: 'Mesa de ayuda' },
    ]);
  });
});
