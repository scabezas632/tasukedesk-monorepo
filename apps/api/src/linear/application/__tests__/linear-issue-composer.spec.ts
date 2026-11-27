import { describe, expect, it } from 'vitest';
import { composeLinearIssue, LINEAR_ISSUE_TITLE_MAX } from '../linear-issue-composer.js';
import type { LinearTicketContent } from '../ports/linear-ticket-source.js';

const EMAIL = 'ana.perez@cliente.example';
const PHONE = '+56 9 8765 4321';
const URL = 'https://desk.example.com/inbox/00000000-0000-7000-8000-0000000000t1?product=00000000-0000-7000-8000-0000000000a1';
/** What the source's redaction does for this ticket: the requester's exact e-mail (and, here, a phone) replaced wherever it is. */
const redact = (text: string): string => text.replaceAll(EMAIL, '[correo]').replaceAll(PHONE, '[teléfono]');

const content = (overrides: Partial<LinearTicketContent> = {}): LinearTicketContent => ({
  ticketId: '00000000-0000-7000-8000-0000000000t1',
  productId: '00000000-0000-7000-8000-0000000000a1',
  number: 'TI-482',
  subject: 'The VPN does not connect',
  productName: 'TI',
  requesterName: 'Ana Pérez',
  firstMessage: { text: 'Since this morning the VPN refuses my password.', truncated: false, attachmentNames: ['error.png', 'vpn log.txt'] },
  redact,
  ...overrides,
});

describe('composeLinearIssue (ADR-0124 §2)', () => {
  it('titles the issue with the ticket number and subject', () => {
    expect(composeLinearIssue({ content: content(), ticketUrl: URL, includeFirstMessage: false }).title).toBe('TI-482 The VPN does not connect');
  });

  it('titles a ticket without a subject with its number alone', () => {
    expect(composeLinearIssue({ content: content({ subject: null }), ticketUrl: URL, includeFirstMessage: false }).title).toBe('TI-482');
  });

  it('cuts a long title to the bound without splitting a character', () => {
    const { title } = composeLinearIssue({ content: content({ subject: '😀'.repeat(400) }), ticketUrl: URL, includeFirstMessage: false });
    expect(Array.from(title)).toHaveLength(LINEAR_ISSUE_TITLE_MAX);
    expect(title.endsWith('😀')).toBe(true);
  });

  it('describes the number, subject, product, requester name and the panel link, and nothing of the message while public messages are off', () => {
    const { description } = composeLinearIssue({ content: content(), ticketUrl: URL, includeFirstMessage: false });
    expect(description).toContain('[TI-482](' + URL + ')');
    expect(description).toContain('The VPN does not connect');
    expect(description).toContain('TI');
    expect(description).toContain('Ana Pérez');
    expect(description).toContain(`[Abrir el ticket en Tasuke Desk](${URL})`);
    expect(description).not.toContain('VPN refuses my password');
    expect(description).not.toContain('error.png');
  });

  it('adds the first public message and its file names, each linked to the ticket, when public messages are on', () => {
    const { description } = composeLinearIssue({ content: content(), ticketUrl: URL, includeFirstMessage: true });
    expect(description).toContain('> Since this morning the VPN refuses my password.');
    expect(description).toContain(`[error.png](${URL})`);
    expect(description).toContain(`[vpn log.txt](${URL})`);
  });

  it('says when the first message was cut, and leaves the message out for a ticket without one', () => {
    const cut = composeLinearIssue({ content: content({ firstMessage: { text: 'Long text', truncated: true, attachmentNames: [] } }), ticketUrl: URL, includeFirstMessage: true });
    expect(cut.description).toContain('> Long text…');
    const none = composeLinearIssue({ content: content({ firstMessage: null }), ticketUrl: URL, includeFirstMessage: true });
    expect(none.description).not.toContain('Primer mensaje');
  });

  it('never carries the requester e-mail or phone, wherever the input holds them (golden rule 7)', () => {
    const leaky = content({
      subject: `Call me at ${PHONE} or write to ${EMAIL}`,
      requesterName: EMAIL,
      productName: `TI ${EMAIL}`,
      firstMessage: { text: `My address is ${EMAIL}\nand my phone ${PHONE}`, truncated: false, attachmentNames: [`${EMAIL}.pdf`] },
    });
    const draft = composeLinearIssue({ content: leaky, ticketUrl: URL, includeFirstMessage: true });
    const everything = JSON.stringify(draft);
    expect(everything).not.toContain(EMAIL);
    expect(everything).not.toContain(PHONE);
    expect(draft.description).toContain('\\[correo\\]');
  });

  it('escapes the markdown of what people wrote, so a subject or a message cannot hide a link', () => {
    const { description } = composeLinearIssue({
      content: content({ subject: '[click](https://evil.example)', firstMessage: { text: '**bold** [x](https://evil.example)', truncated: false, attachmentNames: ['a]b(c).png'] } }),
      ticketUrl: URL,
      includeFirstMessage: true,
    });
    expect(description).not.toContain('[click](https://evil.example)');
    expect(description).not.toContain('[x](https://evil.example)');
    expect(description).toContain('\\[click\\]\\(https://evil.example\\)');
    expect(description).toContain(`[a\\]b\\(c\\).png](${URL})`);
  });

  it('links the ticket as a Linear attachment titled with its number, with the product as subtitle', () => {
    expect(composeLinearIssue({ content: content(), ticketUrl: URL, includeFirstMessage: false }).link).toEqual({ url: URL, title: 'TI-482 en Tasuke Desk', subtitle: 'TI' });
  });

  it('without a panel address, describes the ticket with no link and attaches nothing', () => {
    const draft = composeLinearIssue({ content: content(), ticketUrl: undefined, includeFirstMessage: true });
    expect(draft.link).toBeNull();
    expect(draft.description).not.toContain('](');
    expect(draft.description).toContain('TI-482');
    expect(draft.description).toContain('error.png');
  });
});
