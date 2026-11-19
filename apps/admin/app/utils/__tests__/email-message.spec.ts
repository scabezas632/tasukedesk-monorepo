import { describe, expect, it } from 'vitest';
import { inlineSegments, splitEmailBody, splitQuote } from '../email-message';

describe('the quote of an e-mail (ADR-0048 §6)', () => {
  it('folds what follows the start of the quote, and keeps all of it', () => {
    expect(splitQuote('Thanks!\n\nOn Monday Ana wrote:\n> hi', 9)).toEqual({ visible: 'Thanks!', quoted: 'On Monday Ana wrote:\n> hi' });
  });

  it('shows the whole body without a quote, or with a start that is not inside it', () => {
    for (const start of [null, undefined, 0, 99]) expect(splitQuote('Hello', start)).toEqual({ visible: 'Hello', quoted: '' });
  });
});

describe('the body of an e-mail split into text, signature and quote (ADR-0073 §2)', () => {
  const body = 'Thanks!\n\nAna Pérez\n+56 9 1234\n\nOn Monday Ana wrote:\n> hi';
  const signatureStart = body.indexOf('Ana Pérez');
  const quoteStart = body.indexOf('On Monday');

  it('shows the whole body as text when there is neither signature nor quote', () => {
    expect(splitEmailBody('Hello', { signatureStart: null, quoteStart: null })).toEqual({ text: 'Hello', signature: '', signatureStart: 5, quote: '' });
  });

  it('folds the signature that closes a message without a quote', () => {
    const plain = 'Thanks!\n\nAna Pérez\n';
    expect(splitEmailBody(plain, { signatureStart: 9, quoteStart: null })).toEqual({ text: 'Thanks!', signature: 'Ana Pérez', signatureStart: 9, quote: '' });
  });

  it('keeps the order text, signature, quote, and all of the body', () => {
    expect(splitEmailBody(body, { signatureStart, quoteStart })).toEqual({ text: 'Thanks!', signature: 'Ana Pérez\n+56 9 1234', signatureStart, quote: 'On Monday Ana wrote:\n> hi' });
  });

  it('splits only the quote, as today, without a signature', () => {
    expect(splitEmailBody(body, { signatureStart: null, quoteStart })).toEqual({ text: 'Thanks!\n\nAna Pérez\n+56 9 1234', signature: '', signatureStart: quoteStart, quote: 'On Monday Ana wrote:\n> hi' });
  });

  it('ignores a signature that does not start inside the text before the quote', () => {
    for (const start of [0, quoteStart, quoteStart + 3, body.length + 1]) {
      expect(splitEmailBody(body, { signatureStart: start, quoteStart })).toMatchObject({ text: 'Thanks!\n\nAna Pérez\n+56 9 1234', signature: '' });
    }
  });
});

describe('the inline images of an e-mail in their place (ADR-0073 §1)', () => {
  const png = { id: 'img-1', contentType: 'image/png', scanStatus: 'CLEAN' as const, expiredAt: null };
  const text = 'See [image: Diagram] here';
  const marker = { start: 4, length: 16, attachmentId: 'img-1' };

  it('puts the image where its marker was, with the words of the marker as its text', () => {
    expect(inlineSegments(text, 0, [marker], [png])).toEqual([
      { kind: 'text', text: 'See ' },
      { kind: 'image', attachmentId: 'img-1', alt: 'Diagram', marker: '[image: Diagram]', start: 4 },
      { kind: 'text', text: ' here' },
    ]);
  });

  it('measures the markers on the whole body, so a part that starts later finds its own', () => {
    expect(inlineSegments('Logo [image: Logo]', 100, [{ start: 105, length: 13, attachmentId: 'img-1' }], [png])[1]).toMatchObject({ kind: 'image', alt: 'Logo' });
  });

  it('keeps the marker as text when the file is missing, expired, held back or not a raster image', () => {
    for (const files of [[], [{ ...png, expiredAt: '2027-01-01T00:00:00.000Z' }], [{ ...png, scanStatus: 'INFECTED' as const }], [{ ...png, contentType: 'image/svg+xml' }]]) {
      expect(inlineSegments(text, 0, [marker], files)).toEqual([{ kind: 'text', text }]);
    }
  });

  it('keeps as text a marker outside the part or whose words are not a marker', () => {
    expect(inlineSegments(text, 0, [{ ...marker, start: 20 }], [png])).toEqual([{ kind: 'text', text }]);
    expect(inlineSegments(text, 0, [{ ...marker, start: 0 }], [png])).toEqual([{ kind: 'text', text }]);
    expect(inlineSegments(text, 50, [marker], [png])).toEqual([{ kind: 'text', text }]);
  });

  it('is the plain text when the e-mail registered no image', () => {
    expect(inlineSegments(text, 0, [], [png])).toEqual([{ kind: 'text', text }]);
  });
});

describe('the marked links of a PLAIN message (ADR-0108 §4-§6)', () => {
  const png = { id: 'img-1', contentType: 'image/png', scanStatus: 'CLEAN' as const, expiredAt: null };
  const href = 'https://acme.example/recover?t=1';
  const body = `Use el enlace de recuperación <${href}> hoy.`;
  const start = body.indexOf('enlace');
  const length = 'enlace de recuperación'.length;
  const mark = { start, length, hiddenStart: start + length, hiddenLength: ` <${href}>`.length, href };

  it('shows the words of the link as a link to its address, and drops the address that follows them', () => {
    expect(inlineSegments(body, 0, [], [], [mark])).toEqual([
      { kind: 'text', text: 'Use el ' },
      { kind: 'link', text: 'enlace de recuperación', href, start },
      { kind: 'text', text: ' hoy.' },
    ]);
  });

  it('hides an address written in brackets, as an HTML-only e-mail writes it', () => {
    const bracketed = `Ver aquí [${href}]`;
    const at = bracketed.indexOf('aquí');
    expect(inlineSegments(bracketed, 0, [], [], [{ start: at, length: 4, hiddenStart: at + 4, hiddenLength: ` [${href}]`.length, href }])).toEqual([
      { kind: 'text', text: 'Ver ' },
      { kind: 'link', text: 'aquí', href, start: at },
    ]);
  });

  it('measures the marks on the whole body, so a signature that starts later finds its own', () => {
    expect(inlineSegments(body, 100, [], [], [{ ...mark, start: start + 100, hiddenStart: mark.hiddenStart + 100 }])[1]).toEqual({ kind: 'link', text: 'enlace de recuperación', href, start: start + 100 });
  });

  it('ignores a mark that a trim or the end of the part cuts, keeping all its words visible', () => {
    const cut = body.slice(0, mark.hiddenStart + 5);
    expect(inlineSegments(cut, 0, [], [], [mark])).toEqual([{ kind: 'text', text: cut }]);
    expect(inlineSegments(body.slice(start + 3), start + 3, [], [], [mark])).toEqual([{ kind: 'text', text: body.slice(start + 3) }]);
  });

  it('ignores a mark that does not lead to an http or https address, or whose hidden words are not its address', () => {
    const others = [
      { ...mark, href: 'javascript:alert(1)' },
      { ...mark, href: 'https://other.example/' },
      { ...mark, hiddenStart: mark.hiddenStart + 1, hiddenLength: mark.hiddenLength - 1 },
      { ...mark, length: 0, start: mark.hiddenStart },
      { ...mark, start: -1 },
      { ...mark, hiddenLength: 0 },
    ];
    for (const other of others) expect(inlineSegments(body, 0, [], [], [other])).toEqual([{ kind: 'text', text: body }]);
  });

  it('keeps the inline images and the links in their order, and a mark over an image stays text', () => {
    const withImage = `[image: Logo] ${body}`;
    const image = { start: 0, length: 13, attachmentId: 'img-1' };
    const shifted = { ...mark, start: start + 14, hiddenStart: mark.hiddenStart + 14 };
    expect(inlineSegments(withImage, 0, [image], [png], [shifted]).map((segment) => segment.kind)).toEqual(['image', 'text', 'link', 'text']);
    expect(inlineSegments(withImage, 0, [image], [png], [{ ...shifted, start: 5, length: shifted.hiddenStart - 5 }]).map((segment) => segment.kind)).toEqual(['image', 'text']);
  });

  it('is the text as before without marks', () => {
    expect(inlineSegments(body, 0, [], [])).toEqual([{ kind: 'text', text: body }]);
  });
});
