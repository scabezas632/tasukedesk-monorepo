import { MARKDOWN_REJECTIONS, parseMessageMarkdown, toPlainText } from '@tasuke/sdk';
import type { MarkdownDocument } from '@tasuke/sdk';
import type { JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import en from '../../../i18n/locales/en.json';
import es from '../../../i18n/locales/es.json';
import { BODY_REJECTIONS, attachmentsAsText, bodyReasonKey, contentOfDocument, contentOfMarkdown, contentOfPlainText, editorMarkdown, emojiFor, emojisMatching, pastedHtmlForSubset, pastedImageSources } from '../rich-text';

const IMAGE = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e6f';
const FILE = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e70';

type Mark = NonNullable<JSONContent['marks']>[number];
const text = (value: string, ...marks: (Mark | Mark[])[]): JSONContent => ({ type: 'text', text: value, ...(marks.length > 0 ? { marks: marks.flat() } : {}) });
const bold = { type: 'bold' };
const italic = { type: 'italic' };
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });
const paragraph = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content });
const item = (...content: JSONContent[]): JSONContent => ({ type: 'listItem', content });
const bullets = (...items: JSONContent[]): JSONContent => ({ type: 'bulletList', content: items });

/** What the markdown reads back as: the plain text a reader sees, so a stray `*` shows up. */
const readBack = (markdown: string): string => {
  const parsed = parseMessageMarkdown(markdown);
  if (!parsed.ok) throw new Error(`does not parse: ${parsed.reason}`);
  return toPlainText(parsed.document);
};

describe('the editor document written in the subset (ADR-0087 §2, §4)', () => {
  it('writes every element of the toolbar as the markdown of the subset, which parses back to the same document', () => {
    const { markdown, document } = editorMarkdown(
      doc(
        { type: 'heading', attrs: { level: 2 }, content: [text('Pasos')] },
        paragraph(text('Hola '), text('Jane', bold), text(', '), text('mirá', italic), text(' '), text('esto', [{ type: 'underline' }]), text(' y '), text('aquello', [{ type: 'strike' }]), { type: 'hardBreak' }, text('npm i', [{ type: 'code' }])),
        bullets(item(paragraph(text('uno'))), item(paragraph(text('dos')), { type: 'orderedList', attrs: { start: 3 }, content: [item(paragraph(text('tres')))] })),
        { type: 'blockquote', content: [paragraph(text('citado'))] },
        { type: 'codeBlock', attrs: { language: 'bash' }, content: [text('ls -la\necho ok')] },
        paragraph(text('la guía', [{ type: 'link', attrs: { href: 'https://example.com/guia' } }]), text(' '), { type: 'attachmentImage', attrs: { attachmentId: IMAGE, alt: 'captura' } }, text(' '), { type: 'attachmentFile', attrs: { attachmentId: FILE, name: 'log.txt' } }),
      ),
    );
    expect(markdown).toBe(
      [
        '## Pasos',
        'Hola **Jane**, *mirá* ++esto++ y ~~aquello~~\n`npm i`',
        '- uno\n- dos\n  3. tres',
        '> citado',
        '```bash\nls -la\necho ok\n```',
        `[la guía](https://example.com/guia) ![captura](attachment:${IMAGE}) [log.txt](attachment:${FILE})`,
      ].join('\n\n'),
    );
    const parsed = parseMessageMarkdown(markdown);
    expect(parsed).toEqual({ ok: true, document });
  });

  it('keeps headings to the three levels of the subset and leaves out an empty one', () => {
    const { markdown } = editorMarkdown(doc({ type: 'heading', attrs: { level: 5 }, content: [text('Profundo')] }, { type: 'heading', attrs: { level: 1 } }, paragraph(text('fin'))));
    expect(markdown).toBe('### Profundo\n\nfin');
  });

  it('flattens lists deeper than two levels into the second, and a quote inside a quote into the quote', () => {
    const third = bullets(item(paragraph(text('c'))));
    const second = bullets(item(paragraph(text('b')), third));
    const { markdown } = editorMarkdown(doc(bullets(item(paragraph(text('a')), second)), { type: 'blockquote', content: [paragraph(text('x')), { type: 'blockquote', content: [paragraph(text('y'))] }] }));
    expect(markdown).toBe('- a\n  - b\n  - c\n\n> x\n>\n> y');
    expect(parseMessageMarkdown(markdown).ok).toBe(true);
  });

  it('writes what a list item cannot hold (a heading, a code block, a second paragraph) as its text, on lines of its own', () => {
    const { markdown } = editorMarkdown(doc(bullets(item(paragraph(text('uno')), { type: 'codeBlock', content: [text('x = 1')] }, paragraph(text('más'))))));
    expect(markdown).toBe('- uno\n  x = 1\n  más');
    expect(parseMessageMarkdown(markdown).ok).toBe(true);
  });

  it('keeps the text of a link whose address is not https or mailto, without the link', () => {
    const { markdown } = editorMarkdown(doc(paragraph(text('sitio', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }]), text(' y '), text('correo', [{ type: 'link', attrs: { href: 'mailto:help@example.com' } }]))));
    expect(markdown).toBe('sitio y [correo](mailto:help@example.com)');
  });

  it('writes a link copied from a message of the panel with the address its redirect page leads to (ADR-0108 §8)', () => {
    const target = 'https://calendar.example.com/appointments/AcZ-1';
    const redirect = `https://desk.example.com/redirect?url=${encodeURIComponent(target)}`;
    const { markdown, document } = editorMarkdown(doc(paragraph(text('Agenda', [{ type: 'link', attrs: { href: redirect } }]), text(` o ${redirect}`))), 'https://desk.example.com');
    expect(markdown).toBe(`[Agenda](${target}) o ${target}`);
    const reread = parseMessageMarkdown(markdown);
    expect(reread.ok && reread.document).toEqual(document);
  });

  it('keeps the redirect page of another site as the agent wrote it', () => {
    const other = `https://other.example.com/redirect?url=${encodeURIComponent('https://a.example.com/')}`;
    const { markdown } = editorMarkdown(doc(paragraph(text('Agenda', [{ type: 'link', attrs: { href: other } }]))), 'https://desk.example.com');
    expect(markdown).toBe(`[Agenda](${other})`);
  });

  it('escapes what the agent typed, so markdown typed as text stays text', () => {
    const { markdown } = editorMarkdown(doc(paragraph(text('# no es título y **no es negrita**'))));
    expect(readBack(markdown)).toBe('# no es título y **no es negrita**');
  });

  it.each([
    ['bold whose last word is also italic', paragraph(text('a ', bold), text('b', bold, italic))],
    ['bold that ends in a full stop right before a letter', paragraph(text('a.', bold), text('b'))],
    ['italic whose last word is also bold', paragraph(text('a ', italic), text('b', italic, bold))],
  ])('never leaves a stray mark for %s: the markdown reads back as the same text', (_, block) => {
    const { markdown } = editorMarkdown(doc(block));
    expect(readBack(markdown)).toBe(toPlainText({ blocks: [{ type: 'paragraph', children: (block.content ?? []).map((node) => ({ type: 'text', value: node.text ?? '' })) }] }));
  });

  it('is empty for an empty editor, and for blank paragraphs', () => {
    expect(editorMarkdown(doc(paragraph())).markdown).toBe('');
    expect(editorMarkdown(doc(paragraph(text('   ')), paragraph())).markdown).toBe('');
  });
});

describe('a line break at the edge of a block (Shift+Enter at its end or its start)', () => {
  const link = { type: 'link', attrs: { href: 'https://x.test/' } };
  const breakOf = (...marks: Mark[]): JSONContent => ({ type: 'hardBreak', ...(marks.length > 0 ? { marks } : {}) });
  const heading = (...content: JSONContent[]): JSONContent => ({ type: 'heading', attrs: { level: 2 }, content });

  it.each<[string, JSONContent, string]>([
    ['a bold link followed by a bold break', paragraph(text('Hola', bold, link), breakOf(bold)), '[**Hola**](https://x.test/)'],
    ['bold text followed by a bold break', paragraph(text('Hola', bold), breakOf(bold)), '**Hola**'],
    ['bold text after a break', paragraph(breakOf(), text('Hola', bold)), '**Hola**'],
    ['several breaks on both sides', paragraph(breakOf(), breakOf(bold), text('Hola', italic), breakOf(), breakOf()), '*Hola*'],
    ['a break followed by nothing but spaces', paragraph(text('Hola', bold), breakOf(), text('  ')), '**Hola**'],
    ['a heading', heading(text('Hola', bold), breakOf(bold)), '## **Hola**'],
    ['an item of a list, whose other items keep their marks', doc(bullets(item(paragraph(text('uno', bold), breakOf(bold))), item(paragraph(text('dos', italic))))), '- **uno**\n- *dos*'],
    ['a line of an item with more lines', doc(bullets(item(paragraph(text('uno', bold), breakOf(bold)), paragraph(text('dos', italic))))), '- **uno**\n  *dos*'],
  ])('is dropped, and the block keeps its formatting: %s', (_case, block, markdown) => {
    expect(editorMarkdown(block.type === 'doc' ? block : doc(block)).markdown).toBe(markdown);
  });

  it('stays between two lines', () => {
    expect(editorMarkdown(doc(paragraph(text('uno', bold), breakOf(), text('dos', italic)))).markdown).toBe('**uno**\n*dos*');
  });

  it('is nothing when the block holds nothing else', () => {
    expect(editorMarkdown(doc(paragraph(breakOf(), breakOf(bold)), paragraph(text('Hola')))).markdown).toBe('Hola');
  });
});

describe('a markdown body put back in the editor', () => {
  const sample: MarkdownDocument = {
    blocks: [
      { type: 'heading', level: 1, children: [{ type: 'text', value: 'Hola' }] },
      { type: 'paragraph', children: [{ type: 'strong', children: [{ type: 'text', value: 'a ' }, { type: 'emphasis', children: [{ type: 'text', value: 'b' }] }] }, { type: 'break' }, { type: 'link', href: 'https://x.test/', children: [{ type: 'text', value: 'x' }] }] },
      { type: 'list', ordered: true, start: 2, items: [{ children: [{ type: 'text', value: 'dos' }], list: { type: 'list', ordered: false, start: 1, items: [{ children: [{ type: 'code', value: 'c' }], list: null }] } }] },
      { type: 'quote', children: [{ type: 'paragraph', children: [{ type: 'image', attachmentId: IMAGE, alt: 'logo' }] }] },
      { type: 'codeBlock', language: '', value: 'x' },
    ],
  };

  it('reads as the same document once written again', () => {
    expect(editorMarkdown(contentOfDocument(sample)).document).toEqual(sample);
  });

  it('takes a heading the surface does not offer to the next level it does (the signature has no level 1)', () => {
    const content = contentOfDocument(sample, { headingLevels: [2, 3] });
    expect(content.content?.[0]).toMatchObject({ type: 'heading', attrs: { level: 2 } });
  });

  it('takes markdown outside the subset as its literal text', () => {
    const content = contentOfMarkdown('<b>hola</b>');
    expect(editorMarkdown(content).document).toEqual({ blocks: [{ type: 'paragraph', children: [{ type: 'text', value: '<b>hola</b>' }] }] });
  });

  it('takes a PLAIN body as literal text, line breaks kept', () => {
    const content = contentOfPlainText('**no** es negrita\n- ni lista');
    expect(editorMarkdown(content).document).toEqual({ blocks: [{ type: 'paragraph', children: [{ type: 'text', value: '**no** es negrita' }, { type: 'break' }, { type: 'text', value: '- ni lista' }] }] });
  });

  it('turns references to files the draft does not hold into their words', () => {
    const document: MarkdownDocument = { blocks: [{ type: 'paragraph', children: [{ type: 'image', attachmentId: IMAGE, alt: 'captura' }, { type: 'text', value: ' y ' }, { type: 'file', attachmentId: FILE, name: 'log.txt' }] }] };
    expect(attachmentsAsText(document, new Set([FILE]))).toEqual({ blocks: [{ type: 'paragraph', children: [{ type: 'text', value: 'captura' }, { type: 'text', value: ' y ' }, { type: 'file', attachmentId: FILE, name: 'log.txt' }] }] });
  });
});

describe('pasted HTML', () => {
  it('turns a table into lines of text, its cells side by side', () => {
    const html = pastedHtmlForSubset('<table><tr><td>A</td><td>B</td></tr><tr><th>C</th> <th>D</th></tr></table>');
    expect(html).toBe('<table><tr><td>A · </td><td>B<br></td></tr><tr><th>C · </th> <th>D<br></th></tr></table>');
  });

  it('tells the images it carries as data from the remote ones, which are never fetched', () => {
    const sources = pastedImageSources('<p>a<img src="data:image/png;base64,AAAA"><img src="https://cdn.example/x.png"><img data-attachment-id="1" src="/api/x"><img src=\'http://y/z.gif\'></p>');
    expect(sources).toEqual({ data: ['data:image/png;base64,AAAA'], remote: 2 });
  });
});

describe('emojis', () => {
  it('finds a character by its short name, and the names that start with what was typed', () => {
    expect(emojiFor('smile')).toBe('😄');
    expect(emojiFor('nope')).toBeUndefined();
    expect(emojisMatching('thumbs').map((emoji) => emoji.name)).toEqual(['thumbsup', 'thumbsdown']);
  });
});

// ADR-0087 §2, §5, §6: why the API refused a body of the subset is said in words, the surface's own copy first, else the editor's.
describe('the reason a body of the subset was refused', () => {
  const catalog = (messages: unknown, key: string): unknown => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages);

  it('has copy in both languages for every reason the API gives for a body', () => {
    expect(BODY_REJECTIONS).toEqual([...MARKDOWN_REJECTIONS, 'ATTACHMENT_NOT_LISTED', 'ATTACHMENT_NOT_INLINE_IMAGE', 'ATTACHMENT_NOT_AVAILABLE']);
    for (const messages of [es, en]) for (const reason of BODY_REJECTIONS) expect(typeof catalog(messages, `tickets.editor.reasons.${reason}`), reason).toBe('string');
  });

  it('takes the copy of the surface first, then the copy of the editor, and nothing for an unknown reason', () => {
    const has = (key: string): boolean => typeof catalog(es, key) === 'string';
    expect(bodyReasonKey('FIELD_OUTSIDE_TEXT', 'config.replies.reasons', has)).toBe('config.replies.reasons.FIELD_OUTSIDE_TEXT');
    expect(bodyReasonKey('LINK_SCHEME_NOT_ALLOWED', 'config.replies.reasons', has)).toBe('tickets.editor.reasons.LINK_SCHEME_NOT_ALLOWED');
    expect(bodyReasonKey('SOMETHING_NEW', 'config.replies.reasons', has)).toBeUndefined();
    expect(bodyReasonKey(undefined, 'config.replies.reasons', has)).toBeUndefined();
  });
});
