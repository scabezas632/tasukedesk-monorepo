import { describe, expect, it } from 'vitest';
import { messageLinkMarks, ticketLinkMarks, ticketPath, ticketUrl } from '../ticket-links';

/** Where a ticket lives in the panel: one path for every link that opens it, and the whole address that can be pasted anywhere (a chat, an e-mail, another browser). */
describe('the address of a ticket', () => {
  it('is its detail in the inbox, by id', () => {
    expect(ticketPath('tk1')).toBe('/inbox/tk1');
  });

  it('can open it with its escalations in view', () => {
    expect(ticketPath('tk1', { escalations: true })).toBe('/inbox/tk1#escalations');
  });

  it('can open it with its requests to other products in view (ADR-0110)', () => {
    expect(ticketPath('tk1', { internalRequests: true })).toBe('/inbox/tk1#internal-requests');
  });

  it('keeps an id that is not a plain word inside its own segment', () => {
    expect(ticketPath('a/b?c')).toBe('/inbox/a%2Fb%3Fc');
  });

  it('is a whole address on the origin of the panel, ready to paste', () => {
    expect(ticketUrl('tk1', 'https://desk.example.test')).toBe('https://desk.example.test/inbox/tk1');
    expect(ticketUrl('tk1', 'http://localhost:3001/')).toBe('http://localhost:3001/inbox/tk1');
  });
});

// ADR-0095 section 5, ADR-0035 section 5: the tickets a ticket and its messages link to, each by number; a ticket the agent cannot read (`ticketId: null`) is its number alone.
describe('the links of a ticket to other tickets', () => {
  it('says where a ticket came from, by kind, and where a moved ticket went', () => {
    expect(ticketLinkMarks({ origin: { kind: 'FOLLOW_UP', number: 'IBU-1', ticketId: 'tk1' } })).toEqual([{ key: 'tickets.links.origin.FOLLOW_UP', number: 'IBU-1', to: '/inbox/tk1' }]);
    expect(ticketLinkMarks({ origin: { kind: 'SPLIT', number: 'IBU-2', ticketId: 'tk2' } })).toEqual([{ key: 'tickets.links.origin.SPLIT', number: 'IBU-2', to: '/inbox/tk2' }]);
    expect(ticketLinkMarks({ origin: { kind: 'MOVE', number: 'ABC-77', ticketId: null }, movedTo: { number: 'XYZ-12', ticketId: 'tk9' } })).toEqual([
      { key: 'tickets.links.origin.MOVE', number: 'ABC-77' },
      { key: 'tickets.links.movedTo', number: 'XYZ-12', to: '/inbox/tk9' },
    ]);
    expect(ticketLinkMarks({})).toEqual([]);
  });

  it('says which ticket of an inactive product a triage ticket answers, as a link only when the agent may open it (ADR-0114)', () => {
    expect(ticketLinkMarks({ origin: { kind: 'INACTIVE_PRODUCT_REPLY', number: 'IBU-1042', ticketId: 'tk1' } })).toEqual([{ key: 'tickets.links.origin.INACTIVE_PRODUCT_REPLY', number: 'IBU-1042', to: '/inbox/tk1' }]);
    expect(ticketLinkMarks({ origin: { kind: 'INACTIVE_PRODUCT_REPLY', number: 'IBU-1042', ticketId: null } })).toEqual([{ key: 'tickets.links.origin.INACTIVE_PRODUCT_REPLY', number: 'IBU-1042' }]);
  });

  it('says where a message was split to and where a copy came from', () => {
    expect(messageLinkMarks({ splitTo: { number: 'IBU-1043', ticketId: 'tk5' }, copiedFrom: { number: 'ABC-77', ticketId: null, messageId: null } })).toEqual([
      { key: 'tickets.links.splitTo', number: 'IBU-1043', to: '/inbox/tk5' },
      { key: 'tickets.links.copiedFrom', number: 'ABC-77' },
    ]);
    expect(messageLinkMarks({})).toEqual([]);
  });
});
