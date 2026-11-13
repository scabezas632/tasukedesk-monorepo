import { describe, expect, it } from 'vitest';
import { ticketPath, ticketUrl } from '../ticket-links';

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
