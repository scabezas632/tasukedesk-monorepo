import { describe, expect, it } from 'vitest';
import { composeLinearComment, LINEAR_COMMENT_AUTHOR_MAX } from '../linear-comment-composer.js';
import type { LinearSyncedMessage } from '../ports/linear-ticket-source.js';

const EMAIL = 'jane.canary@acme.example.com';
const URL = 'https://desk.example.com/inbox/t1?product=p1';
const redact = (text: string): string => text.replaceAll(EMAIL, '[correo del cliente]');
const message = (override: Partial<LinearSyncedMessage> = {}): LinearSyncedMessage => ({
  ticketId: '00000000-0000-7000-8000-0000000000c1',
  messageId: '00000000-0000-7000-8000-0000000000f1',
  productId: '00000000-0000-7000-8000-0000000000a1',
  visibility: 'PUBLIC',
  author: 'CUSTOMER',
  authorName: 'Jane Canary',
  delivered: true,
  openedTicket: false,
  copied: false,
  text: 'The VPN still drops every hour',
  truncated: false,
  attachmentNames: [],
  ticketOpenedAt: new Date('2026-11-27T12:00:00.000Z'),
  redact,
  ...override,
});

/** ADR-0124 §4: what a message of the ticket says as a comment of its issue (golden rules 2 and 7). */
describe('composeLinearComment', () => {
  it('says a customer message is the customer\'s, quotes its text and links the ticket, in the name of its author', () => {
    const comment = composeLinearComment({ message: message(), ticketUrl: URL });

    expect(comment).toEqual({
      createAsUser: 'Jane Canary',
      body: ['**Mensaje del cliente**', '', '> The VPN still drops every hour', '', `[Abrir el ticket en Tasuke Desk](${URL})`].join('\n'),
    });
  });

  it('says a delivered reply is a reply to the customer, and marks an internal note as internal', () => {
    expect(composeLinearComment({ message: message({ author: 'AGENT', authorName: 'Ada Lovelace' }), ticketUrl: URL }).body.split('\n')[0]).toBe('**Respuesta al cliente**');
    const note = composeLinearComment({ message: message({ visibility: 'INTERNAL', author: 'AGENT', authorName: 'Ada Lovelace', text: 'Check the billing log' }), ticketUrl: URL });

    expect(note.body.split('\n')[0]).toBe('**Nota interna**');
    expect(note.createAsUser).toBe('Ada Lovelace');
  });

  it('never composes a message of anybody else (a rule, an imported author): it never leaves, so it is never labelled a reply nor credited to an agent', () => {
    for (const visibility of ['PUBLIC', 'INTERNAL'] as const) {
      // @ts-expect-error only the requester's and the agents' messages are composed
      expect(() => composeLinearComment({ message: message({ visibility, author: 'OTHER', authorName: '' }), ticketUrl: URL })).toThrow(/never leaves/);
    }
  });

  it('names the files of the message, each linked to the ticket in the panel, never uploading one', () => {
    const { body } = composeLinearComment({ message: message({ attachmentNames: ['invoice [march].pdf', 'screen.png'] }), ticketUrl: URL });

    expect(body).toContain(`**Adjuntos:** [invoice \\[march\\].pdf](${URL}), [screen.png](${URL})`);
  });

  it('never carries the requester e-mail, wherever a person wrote it: the text, a file name or the author name', () => {
    const comment = composeLinearComment({ message: message({ authorName: EMAIL, text: `Write to ${EMAIL} please`, attachmentNames: [`${EMAIL}.txt`] }), ticketUrl: URL });

    expect(JSON.stringify(comment)).not.toContain(EMAIL);
    expect(comment.createAsUser).toBe('[correo del cliente]');
  });

  it('keeps what a person wrote as text: markdown marks are escaped and every line stays inside the quote', () => {
    const { body } = composeLinearComment({ message: message({ text: '# Title\n[click](https://evil.example) *now*\n<b>x</b>' }), ticketUrl: URL });

    expect(body).toContain(['> \\# Title', '> \\[click\\]\\(https://evil.example\\) \\*now\\*', '> \\<b\\>x\\</b\\>'].join('\n'));
  });

  it('shows a text the source cut, at the signature or at its length, with an ellipsis', () => {
    expect(composeLinearComment({ message: message({ text: 'Thanks', truncated: true }), ticketUrl: URL }).body).toContain('> Thanks…');
  });

  it('leaves the quote out of a message that only carries files, and the links out where the installation has no panel address', () => {
    const { body } = composeLinearComment({ message: message({ text: '  ', attachmentNames: ['a.pdf'] }), ticketUrl: undefined });

    expect(body).toBe(['**Mensaje del cliente**', '', '**Adjuntos:** a.pdf'].join('\n'));
  });

  it('credits the comment to one line of the name, cut to its bound, or to the author\'s role when there is no name', () => {
    expect(composeLinearComment({ message: message({ authorName: 'Jane\nCanary' }), ticketUrl: URL }).createAsUser).toBe('Jane Canary');
    expect([...composeLinearComment({ message: message({ authorName: 'x'.repeat(500) }), ticketUrl: URL }).createAsUser]).toHaveLength(LINEAR_COMMENT_AUTHOR_MAX);
    expect(composeLinearComment({ message: message({ authorName: ' ' }), ticketUrl: URL }).createAsUser).toBe('Cliente');
    expect(composeLinearComment({ message: message({ author: 'AGENT', authorName: '' }), ticketUrl: URL }).createAsUser).toBe('Agente');
  });
});
