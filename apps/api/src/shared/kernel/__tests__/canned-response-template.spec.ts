import { describe, expect, it } from 'vitest';
import { CANNED_RESPONSE_FIELDS, MAX_CANNED_RESPONSE_LENGTH, parseCannedResponseTemplate, renderCannedResponse } from '../canned-response-template.js';

describe('the text of a quick reply (ADR-0078 §4)', () => {
  it('allows only the first name of the contact, the ticket number, the product name and the display name of the agent', () => {
    expect([...CANNED_RESPONSE_FIELDS].sort()).toEqual(['agent.displayName', 'contact.firstName', 'product.name', 'ticket.number']);
  });

  it('keeps a text trimmed and in NFC, and an empty one as none', () => {
    expect(parseCannedResponseTemplate('  Hola {{ contact.firstName }},\n\nCafé  ').unwrap()).toBe('Hola {{ contact.firstName }},\n\nCafé');
    expect(parseCannedResponseTemplate(' \n ').unwrap()).toBeNull();
  });

  it.each([
    ['the e-mail of the contact', 'Te escribimos a {{contact.email}}', 'UNKNOWN_FIELD'],
    ['the phone of the contact', '{{contact.phone}}', 'UNKNOWN_FIELD'],
    ['the full name of the contact', 'Hola {{contact.name}}', 'UNKNOWN_FIELD'],
    ['the subject of the ticket', 'Sobre {{ticket.subject}}', 'UNKNOWN_FIELD'],
    ['the body of a message', '{{message.body}}', 'UNKNOWN_FIELD'],
    ['anything of an escalation', '{{escalation.reason}}', 'UNKNOWN_FIELD'],
    ['the name of the team', 'Equipo {{team.name}}', 'UNKNOWN_FIELD'],
    ['an empty field', 'Hola {{ }}', 'MALFORMED'],
    ['a brace left open', 'Hola {{contact.firstName', 'MALFORMED'],
  ])('refuses %s', (_, text, problem) => {
    expect(parseCannedResponseTemplate(text).unwrapErr()).toBe(problem);
  });

  it('counts its limit of 5,000 in characters of the trimmed NFC text', () => {
    expect(MAX_CANNED_RESPONSE_LENGTH).toBe(5000);
    expect(parseCannedResponseTemplate('\u{1F600}'.repeat(MAX_CANNED_RESPONSE_LENGTH)).isOk()).toBe(true);
    expect(parseCannedResponseTemplate('\u{1F600}'.repeat(MAX_CANNED_RESPONSE_LENGTH + 1)).unwrapErr()).toBe('TOO_LONG');
  });

  it('fills every field with its value', () => {
    const text = renderCannedResponse('Hola {{contact.firstName}}: tu consulta {{ ticket.number }} de {{product.name}}.\n{{agent.displayName}}', {
      contactFirstName: 'Ana',
      ticketNumber: 'IBU-1042',
      productName: 'iBuilder',
      agentDisplayName: 'Ada Agent',
    });
    expect(text).toBe('Hola Ana: tu consulta IBU-1042 de iBuilder.\nAda Agent');
  });

  it('fills the fields in one pass: a value that looks like a field is never expanded again', () => {
    const text = renderCannedResponse('{{contact.firstName}} · {{agent.displayName}}', { contactFirstName: '{{agent.displayName}}', ticketNumber: 'IBU-1', productName: 'P', agentDisplayName: 'Ada' });
    expect(text).toBe('{{agent.displayName}} · Ada');
  });

  it('leaves an empty first name empty, so the agent sees it before sending', () => {
    expect(renderCannedResponse('Hola {{contact.firstName}}:', { contactFirstName: '', ticketNumber: 'IBU-1', productName: 'P', agentDisplayName: 'Ada' })).toBe('Hola :');
  });
});
