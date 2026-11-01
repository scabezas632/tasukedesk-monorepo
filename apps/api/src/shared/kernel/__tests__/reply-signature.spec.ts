import { parseMessageMarkdown, toPlainText } from '@tasuke/contracts/message-markdown';
import { describe, expect, it } from 'vitest';
import { MAX_SIGNATURE_LENGTH, parseSignatureTemplate, renderSignature, SIGNATURE_FIELDS } from '../reply-signature.js';

const LOGO = '01900000-0000-7000-8000-00000000f001';
const values = { agentDisplayName: 'Ada Lovelace', productName: 'Acme Billing', teamName: 'Soporte Acme', ticketNumber: 'IBU-1042' };

describe('reply signature template (ADR-0048 §8: one per product, smart fields only)', () => {
  it('knows exactly four smart fields, and never the agent e-mail', () => {
    expect([...SIGNATURE_FIELDS].sort()).toEqual(['agent.displayName', 'product.name', 'team.name', 'ticket.number']);
  });

  it('renders a name ending in an exclamation mark before a link as markdown that still parses', () => {
    const rendered = renderSignature('{{agent.displayName}}[web](https://a.b)', { ...values, agentDisplayName: 'Ada!' });
    expect(parseMessageMarkdown(rendered).ok).toBe(true);
  });

  it('refuses a logo without alternative text when it is saved', () => {
    expect(parseSignatureTemplate(`![](attachment:${LOGO})`, [LOGO]).unwrapErr()).toBe('IMAGE_ALT_REQUIRED');
  });

  it('accepts plain text with the smart fields, normalized to NFC with its edges trimmed', () => {
    expect(parseSignatureTemplate('  {{agent.displayName}}\n{{ team.name }} · {{product.name}}\nTicket {{ticket.number}}  ').unwrap()).toBe(
      '{{agent.displayName}}\n{{ team.name }} · {{product.name}}\nTicket {{ticket.number}}',
    );
    expect(parseSignatureTemplate('Café').unwrap()).toBe('Café');
  });

  it.each([
    ['an unknown field', 'Hi {{agent.email}}', 'UNKNOWN_FIELD'],
    ['a field of an unknown object', '{{customer.name}}', 'UNKNOWN_FIELD'],
    ['an unclosed field', 'Hi {{agent.displayName', 'MALFORMED'],
    ['a stray closing', 'Hi agent.displayName}}', 'MALFORMED'],
    ['an empty field', 'Hi {{ }}', 'MALFORMED'],
    ['a NUL', 'a\u0000b', 'MALFORMED'],
    ['a text that is too long', 'x'.repeat(MAX_SIGNATURE_LENGTH + 1), 'TOO_LONG'],
    ['HTML (ADR-0087 §2: markdown of the subset only)', '<b>{{agent.displayName}}</b>', 'HTML_NOT_ALLOWED'],
    ['a table', '| a | b |\n| - | - |', 'TABLE_NOT_ALLOWED'],
    ['a link that is not https or mailto', '[web](http://acme.example)', 'LINK_SCHEME_NOT_ALLOWED'],
    ['an image from a remote address', '![logo](https://acme.example/logo.png)', 'IMAGE_SOURCE_NOT_ALLOWED'],
    ['an image that is not one of the signature files', `![logo](attachment:${LOGO})`, 'ATTACHMENT_NOT_LISTED'],
    ['a smart field in a code span', 'Ticket `{{ticket.number}}`', 'FIELD_OUTSIDE_TEXT'],
    ['a smart field in a code block', '```\n{{agent.displayName}}\n```', 'FIELD_OUTSIDE_TEXT'],
    ['a smart field in the address of a link', '[ticket](https://acme.example/t/{{ticket.number}})', 'FIELD_OUTSIDE_TEXT'],
  ])('refuses %s', (_, template, reason) => {
    const parsed = parseSignatureTemplate(template);
    expect(parsed.isErr()).toBe(true);
    expect(parsed.unwrapErr()).toBe(reason);
  });

  it('allows 2,000 characters of stored markdown (ADR-0087 §1, assumption A3: twice the plain limit, so an escaped signature fits)', () => {
    expect(MAX_SIGNATURE_LENGTH).toBe(2000);
    expect(parseSignatureTemplate('x'.repeat(MAX_SIGNATURE_LENGTH)).isOk()).toBe(true);
  });

  it('accepts markdown of the subset, with the smart fields anywhere text goes and images of the signature\'s own files (ADR-0087 §5)', () => {
    const template = `![Acme](attachment:${LOGO})\n**{{agent.displayName}}**\n*{{team.name}}* · [{{product.name}}](https://acme.example)\n- Ticket {{ticket.number}}`;
    expect(parseSignatureTemplate(template, [LOGO]).unwrap()).toBe(template);
  });

  it('treats an empty template as no signature', () => {
    expect(parseSignatureTemplate('   ').unwrap()).toBeNull();
  });

  it('renders every smart field, wherever and however often it appears', () => {
    expect(renderSignature('{{agent.displayName}} ({{ agent.displayName }})\n{{team.name}} · {{product.name}} · {{ticket.number}}', values)).toBe(
      'Ada Lovelace (Ada Lovelace)\nSoporte Acme · Acme Billing · IBU-1042',
    );
  });

  it.each([
    ['emphasis', 'Ada **Lovelace**'],
    ['a link', '[click](https://evil.example)'],
    ['an image', `![x](attachment:${LOGO})`],
    ['HTML', '<b>Ada</b> &amp;'],
    ['a heading at the start of a line', '# Ada'],
    ['a list marker', '1. Ada'],
    ['a quote', '> Ada'],
    ['underline, strike and code', '++Ada++ ~~Lovelace~~ `x`'],
    ['a backslash', 'Ada\\'],
  ])('inserts a value with %s as literal text: never formatting nor a link (ADR-0087 §5)', (_, name) => {
    for (const template of ['{{agent.displayName}}', 'Hi {{agent.displayName}} there', '**{{agent.displayName}}**', '> {{agent.displayName}}', '- {{agent.displayName}}', '[{{agent.displayName}}](https://acme.example)']) {
      const rendered = renderSignature(template, { ...values, agentDisplayName: name });
      const parsed = parseMessageMarkdown(rendered);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect(toPlainText(parsed.document)).toContain(name);
      expect(JSON.stringify(parsed.document)).not.toContain('evil.example"');
      expect(JSON.stringify(parsed.document)).not.toContain(`"attachmentId":"${LOGO}"`);
    }
  });

  it('renders a value as text: a value that looks like a field is not expanded again', () => {
    expect(renderSignature('{{agent.displayName}}', { ...values, agentDisplayName: '{{ticket.number}}' })).toBe('{{ticket.number}}');
  });
});
