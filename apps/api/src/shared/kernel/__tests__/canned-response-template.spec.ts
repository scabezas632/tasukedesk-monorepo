import { describe, expect, it } from 'vitest';
import { parseMessageMarkdown } from '@tasuke/contracts/message-markdown';
import { checkMarkdownBody } from '../message-body.js';
import { CANNED_RESPONSE_FIELDS, checkCannedResponseMarkdown, MAX_CANNED_RESPONSE_LENGTH, parseCannedResponseTemplate, renderCannedResponse, withoutAttachmentReferences } from '../canned-response-template.js';

describe('the text of a quick reply (ADR-0080 §4)', () => {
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

  it('counts its limit of 10,000 in characters of the trimmed NFC markdown (ADR-0087 §1: twice the 5,000 of plain text, so an escaped text fits)', () => {
    expect(MAX_CANNED_RESPONSE_LENGTH).toBe(10_000);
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

const LOGO = '0190a0a0-0000-7000-8000-000000000001';
const GUIDE = '0190a0a0-0000-7000-8000-000000000002';
const LOGO_COPY = '0190a0a0-0000-7000-8000-0000000000c1';
const GUIDE_COPY = '0190a0a0-0000-7000-8000-0000000000c2';
const OTHER = '0190a0a0-0000-7000-8000-000000000003';
const copies = new Map([[LOGO, { id: LOGO_COPY, fileName: 'logo.png' }], [GUIDE, { id: GUIDE_COPY, fileName: 'guia.pdf' }]]);
const values = { contactFirstName: 'Ana', ticketNumber: 'IBU-1042', productName: 'iBuilder', agentDisplayName: 'Ada Agent' };

describe('the text of a quick reply is markdown of the subset (ADR-0087 §2, §6)', () => {
  it('accepts the subset with fields, and names the files it shows and names inline', () => {
    const checked = checkCannedResponseMarkdown(`# Hola {{contact.firstName}}\n\n**Tu ticket** {{ticket.number}} ![logo](attachment:${LOGO}) [guía](attachment:${GUIDE})`, [LOGO, GUIDE]);
    expect(checked.unwrap()).toEqual({ images: [LOGO], files: [GUIDE] });
  });

  it.each([
    ['embedded HTML', 'Hola <b>Ana</b>', 'HTML_NOT_ALLOWED'],
    ['a table', '| a | b |\n|---|---|', 'TABLE_NOT_ALLOWED'],
    ['a remote image', '![x](https://example.com/x.png)', 'IMAGE_SOURCE_NOT_ALLOWED'],
    ['a link that is not https or mailto', '[x](http://example.com)', 'LINK_SCHEME_NOT_ALLOWED'],
    ['a file it does not carry', `[guía](attachment:${GUIDE})`, 'ATTACHMENT_NOT_LISTED'],
    ['a field in a link address, which is no text', '[seguimiento](https://example.com/{{ticket.number}})', 'FIELD_IN_LINK_ADDRESS'],
    ['an unknown field written with escaped braces', 'Hola \\{\\{contact.email\\}\\}', 'UNKNOWN_FIELD'],
  ])('refuses %s', (_, text, problem) => {
    expect(checkCannedResponseMarkdown(text, [LOGO]).unwrapErr()).toBe(problem);
  });
});

describe('rendering a quick reply (ADR-0087 §6)', () => {
  it('inserts each value as literal text: a value with marks never formats nor links', () => {
    const text = renderCannedResponse('Hola **{{contact.firstName}}**, {{agent.displayName}}', { ...values, contactFirstName: '*Ana* [x](https://evil.example)', agentDisplayName: '# <b>Ada</b>' });
    const parsed = parseMessageMarkdown(text);
    expect(parsed.ok && parsed.document.blocks).toEqual([
      { type: 'paragraph', children: [{ type: 'text', value: 'Hola ' }, { type: 'strong', children: [{ type: 'text', value: '*Ana* [x](https://evil.example)' }] }, { type: 'text', value: ', # <b>Ada</b>' }] },
    ]);
  });

  it('inserts a value in code as it is, since code shows its text literally', () => {
    expect(renderCannedResponse('Ticket `{{ticket.number}}`\n\n```\n{{agent.displayName}}\n```', { ...values, agentDisplayName: 'A*B' })).toBe('Ticket `IBU-1042`\n\n```\nA*B\n```');
  });

  it('leaves an empty mark out when a value is empty, instead of four stars that would read as a rule', () => {
    expect(renderCannedResponse('Hola **{{contact.firstName}}**', { ...values, contactFirstName: '' })).toBe('Hola');
  });

  describe('with a field that is empty', () => {
    const empty = { ...values, contactFirstName: '' };

    it.each<[string, string, string]>([
      ['a heading of nothing else is dropped', '# {{contact.firstName}}\n\nHola', 'Hola'],
      ['a heading of a mark of nothing else is dropped', '## **{{contact.firstName}}**\n\nHola', 'Hola'],
      ['a heading of a code span of nothing else is dropped', '# `{{contact.firstName}}`\n\nHola', 'Hola'],
      ['a heading keeps its other words', '# Hola {{contact.firstName}}', '# Hola'],
      ['a link reads as its address', '[{{contact.firstName}}](https://x.example)', '[https://x.example](https://x.example)'],
      ['a link of a mark reads as its address', 'Ver [**{{contact.firstName}}**](https://x.example)', 'Ver [https://x.example](https://x.example)'],
      ['a link to an e-mail reads as the e-mail', '[{{contact.firstName}}](mailto:a@x.example)', '[a@x.example](mailto:a@x.example)'],
      ['a link keeps its other words', '[Hola {{contact.firstName}}](https://x.example)', '[Hola ](https://x.example)'],
      ['a heading of a link reads as its address', '# [{{contact.firstName}}](https://x.example)', '# [https://x.example](https://x.example)'],
      ['a code span leaves no backticks', 'Ver `{{contact.firstName}}` hoy', 'Ver  hoy'],
      ['a code block is dropped', 'Hola\n\n```\n{{contact.firstName}}\n```', 'Hola'],
      ['an item of a list is dropped', '- {{contact.firstName}}\n- dos', '- dos'],
      ['a nested item is dropped', '- uno\n  - {{contact.firstName}}', '- uno'],
      ['an item that holds a list stays', '- {{contact.firstName}}\n  - dos', '-\n  - dos'],
      ['a list of nothing else is dropped', '- {{contact.firstName}}\n\nHola', 'Hola'],
      ['a quote of nothing else is dropped', '> {{contact.firstName}}\n\nHola', 'Hola'],
      ['a line of its own is dropped', 'uno\n{{contact.firstName}}\ndos', 'uno\ndos'],
      ['a line of its own inside a mark leaves the mark closed', '**uno\n{{contact.firstName}}\ndos**', '**uno\ndos**'],
      ['a line of two empty fields is dropped', 'uno\n{{contact.firstName}} {{contact.firstName}}\ndos', 'uno\ndos'],
      ['the image of a copied file takes the name of the file', `![{{contact.firstName}}](attachment:${LOGO})`, `![logo](attachment:${LOGO_COPY})`],
      ['an image with other words keeps them', `![foto {{contact.firstName}}](attachment:${LOGO})`, `![foto](attachment:${LOGO_COPY})`],
      ['a stored image without a text takes the name of the file', `![](attachment:${LOGO})`, `![logo](attachment:${LOGO_COPY})`],
      ['a copied file takes its name', `[{{contact.firstName}}](attachment:${GUIDE})`, `[guia.pdf](attachment:${GUIDE_COPY})`],
      ['the image of a file not copied is nothing', `Hola ![{{contact.firstName}}](attachment:${OTHER})`, 'Hola'],
      ['a file not copied is nothing', `Hola [{{contact.firstName}}](attachment:${OTHER})`, 'Hola'],
      ['a text of nothing else is nothing', '# {{contact.firstName}}', ''],
    ])('%s', (_case, template, rendered) => {
      const text = renderCannedResponse(template, empty, copies);
      expect(text).toBe(rendered);
      expect(checkMarkdownBody(text, [LOGO_COPY, GUIDE_COPY]).isOk()).toBe(true);
    });

    it.each([['the name of the file is only its extension', '.png', '.png'], ['the name of the file has spaces around its base', ' logo .png', 'logo']])('words the text of an image when %s', (_case, fileName, alt) => {
      expect(renderCannedResponse(`![{{contact.firstName}}](attachment:${LOGO})`, empty, new Map([[LOGO, { id: LOGO_COPY, fileName }]]))).toBe(`![${alt}](attachment:${LOGO_COPY})`);
    });

    it('turns a copied file with a blank name into nothing rather than a body the API refuses', () => {
      expect(renderCannedResponse(`Hola ![{{contact.firstName}}](attachment:${LOGO})`, empty, new Map([[LOGO, { id: LOGO_COPY, fileName: '  ' }]]))).toBe('Hola');
    });

    it.each([
      ['a mark holding only whitespace', 'uno **{{contact.firstName}} {{contact.firstName}}** dos', 'uno dos'],
      ['a mark holding only whitespace at the end of a line', 'uno **{{contact.firstName}} {{contact.firstName}}**', 'uno'],
      ['a mark with a space before its words', 'uno **{{contact.firstName}} dos** tres', 'uno **dos** tres'],
      ['a mark with a space after its words', 'uno **dos {{contact.firstName}}** tres', 'uno **dos** tres'],
      ['a nested mark holding only whitespace', 'uno ***{{contact.firstName}} {{contact.firstName}}*** dos', 'uno dos'],
    ])('leaves %s on a visible line readable and accepted', (_, template, expected) => {
      const text = renderCannedResponse(template, empty);

      expect(checkMarkdownBody(text, []).isOk()).toBe(true);
      expect(text.replace(/ {2,}/g, ' ')).toBe(expected);
    });

    it('renders a template without empty fields as it did', () => {
      const template = `# Hola {{contact.firstName}}\n\n- uno\n  - dos\n\n> cita\n\n\`\`\`\ncódigo\n\`\`\`\n\n**a**\nb [x](https://x.example) \`c\` ![logo](attachment:${LOGO})`;
      expect(renderCannedResponse(template, values, copies)).toBe(`# Hola Ana\n\n- uno\n  - dos\n\n> cita\n\n\`\`\`\ncódigo\n\`\`\`\n\n**a**\nb [x](https://x.example) \`c\` ![logo](attachment:${LOGO_COPY})`);
    });
  });

  it('points every reference at the copy of its file in the ticket', () => {
    const text = renderCannedResponse(`![logo](attachment:${LOGO}) y la [guía](attachment:${GUIDE})`, values, copies);
    expect(text).toBe(`![logo](attachment:${LOGO_COPY}) y la [guía](attachment:${GUIDE_COPY})`);
  });

  it('turns the reference to a file that was not copied into its text: an image into its alt, a file into its name', () => {
    expect(renderCannedResponse(`![logo de {{product.name}}](attachment:${LOGO}) y la [guía\\*](attachment:${GUIDE})`, values, new Map([[GUIDE, { id: GUIDE_COPY, fileName: 'guia.pdf' }]]))).toBe(`logo de iBuilder y la [guía\\*](attachment:${GUIDE_COPY})`);
    expect(renderCannedResponse(`![logo](attachment:${LOGO}) y la [guía](attachment:${GUIDE}).`, values)).toBe('logo y la guía.');
  });
});

describe('a stored body without the references to its expired files (ADR-0072 §8)', () => {
  const GONE = '00000000-0000-7000-8000-0000000000f1';
  const KEPT = '00000000-0000-7000-8000-0000000000f2';
  const without = (markdown: string): string | null => withoutAttachmentReferences(markdown, new Set([GONE]));

  it.each([
    ['a file in a sentence', `Va [contrato-juan.pdf](attachment:${GONE}) firmado`, 'Va firmado'],
    ['an image, whose alt may hold the file name', `Mira ![contrato-juan](attachment:${GONE}) ahora`, 'Mira ahora'],
    ['a file alone in its paragraph', `Uno\n\n[contrato-juan.pdf](attachment:${GONE})\n\nDos`, 'Uno\n\nDos'],
    ['a file alone on a line', `Uno\n[contrato-juan.pdf](attachment:${GONE})\nDos`, 'Uno\nDos'],
    ['a file inside a mark', `Uno **[contrato-juan.pdf](attachment:${GONE})** dos`, 'Uno dos'],
    ['a file that started a line of what would read as a list', `[contrato-juan.pdf](attachment:${GONE}) - punto`, '\\- punto'],
    ['a file alone in a list item', `- uno\n- [contrato-juan.pdf](attachment:${GONE})`, '- uno'],
    ['a file alone in a quote', `Uno\n\n> [contrato-juan.pdf](attachment:${GONE})`, 'Uno'],
    ['a file alone in a heading', `# [contrato-juan.pdf](attachment:${GONE})\n\nUno`, 'Uno'],
    ['nothing but the file', `[contrato-juan.pdf](attachment:${GONE})`, ''],
    ['an id in another letter case', `Va [contrato-juan.pdf](attachment:${GONE.toUpperCase()}) firmado`, 'Va firmado'],
    ['the other files of the body, which stay', `[contrato-juan.pdf](attachment:${GONE}) y [otro.pdf](attachment:${KEPT})`, `y [otro.pdf](attachment:${KEPT})`],
  ])('takes out %s and leaves a body that parses', (_, markdown, expected) => {
    const rewritten = without(markdown) as string;

    expect(rewritten.trim()).toBe(expected);
    expect(rewritten).not.toContain('contrato-juan');
    expect(parseMessageMarkdown(rewritten).ok).toBe(true);
  });

  it('answers a body that names none of the files exactly as it is, however it was written', () => {
    const written = `Uno  \\*dos\\* [otro.pdf](attachment:${KEPT})`;
    expect(without(written)).toBe(written);
  });

  it('answers null for a body that does not parse: a broken store, no text to rewrite', () => {
    expect(without('<b>uno</b>')).toBeNull();
  });
});
