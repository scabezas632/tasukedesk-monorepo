import { describe, expect, it } from 'vitest';
import { bodyRuns, inlineSegments, splitEmailBody, splitQuote } from '../email-message';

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

// ADR-0137 §5, §6: the table marks of a PLAIN e-mail, drawn apart from the words around them.
describe('the data tables of a PLAIN message (ADR-0137 §5-§6)', () => {
  const TABLE = 'Código   Nombre\n1001     Ana Pérez';
  const body = `Hola, estos son los datos:\n\n${TABLE}\n\nGracias`;
  const mark = { start: body.indexOf(TABLE), length: TABLE.length };
  const kinds = (runs: ReturnType<typeof bodyRuns>): string[] => runs.map((run) => run.kind);

  it('draws a table as a run of its own, with its text untouched and the blank lines around it left to the block', () => {
    expect(bodyRuns(body, 0, [], [], [], [mark])).toEqual([
      { kind: 'inline', segments: [{ kind: 'text', text: 'Hola, estos son los datos:' }] },
      { kind: 'table', text: TABLE, start: mark.start },
      { kind: 'inline', segments: [{ kind: 'text', text: 'Gracias' }] },
    ]);
  });

  it('leaves every line break between a table and the words next to it to its block, one or several', () => {
    const text = `Datos\n${TABLE}\n\n\nFin`;
    expect(bodyRuns(text, 0, [], [], [], [{ start: 6, length: TABLE.length }])).toEqual([
      { kind: 'inline', segments: [{ kind: 'text', text: 'Datos' }] },
      { kind: 'table', text: TABLE, start: 6 },
      { kind: 'inline', segments: [{ kind: 'text', text: 'Fin' }] },
    ]);
  });

  it('is the segments it always was without marks, and with a mark it cannot draw', () => {
    const plain = [{ kind: 'inline', segments: inlineSegments(body, 0, [], []) }];
    expect(bodyRuns(body, 0, [], [])).toEqual(plain);
    expect(bodyRuns(body, 0, [], [], [], [])).toEqual(plain);
    for (const bad of [{ start: -1, length: 5 }, { start: 3, length: 0 }, { start: 1.5, length: 4 }, { start: body.length - 3, length: 20 }]) {
      expect(bodyRuns(body, 0, [], [], [], [bad])).toEqual(plain);
    }
  });

  it('finds the table in a part of the body by where the adapter measured it, and leaves one the part does not hold whole', () => {
    expect(kinds(bodyRuns(body.slice(mark.start), mark.start, [], [], [], [mark]))).toEqual(['table', 'inline']);
    expect(kinds(bodyRuns(body.slice(0, mark.start + 4), 0, [], [], [], [mark]))).toEqual(['inline']);
    expect(kinds(bodyRuns(`> ${TABLE}`, 0, [], [], [], [mark]))).toEqual(['inline']);
  });

  it('draws several tables in order, whatever the order of the marks, and the words between them', () => {
    const other = 'a   b\nc   d';
    const text = `${TABLE}\n\nY luego:\n\n${other}`;
    expect(bodyRuns(text, 0, [], [], [], [{ start: text.indexOf(other), length: other.length }, { start: 0, length: TABLE.length }])).toEqual([
      { kind: 'table', text: TABLE, start: 0 },
      { kind: 'inline', segments: [{ kind: 'text', text: 'Y luego:' }] },
      { kind: 'table', text: other, start: text.indexOf(other) },
    ]);
  });

  it('draws the links and the images between the tables where their marks say, with the offset of their part', () => {
    const href = 'https://acme.example/r';
    const text = `Mira el enlace <${href}>\n\n${TABLE}`;
    const link = { start: 8, length: 6, hiddenStart: 14, hiddenLength: ` <${href}>`.length, href };
    const runs = bodyRuns(`  ${text}`.slice(2), 0, [], [], [link], [{ start: text.indexOf(TABLE), length: TABLE.length }]);
    expect(runs[0]).toEqual({ kind: 'inline', segments: [{ kind: 'text', text: 'Mira el ' }, { kind: 'link', text: 'enlace', href, start: 8 }] });
    const after = bodyRuns(`${TABLE}\n\nVer enlace <${href}>`, 100, [], [], [{ start: 100 + TABLE.length + 6, length: 6, hiddenStart: 100 + TABLE.length + 12, hiddenLength: ` <${href}>`.length, href }], [{ start: 100, length: TABLE.length }]);
    expect(after[1]).toEqual({ kind: 'inline', segments: [{ kind: 'text', text: 'Ver ' }, { kind: 'link', text: 'enlace', href, start: 100 + TABLE.length + 6 }] });
  });

  it('never draws a link over a table: its text stays as written', () => {
    const href = 'https://acme.example/d1';
    const written = `Doc        Estado\nContrato <${href}>   ok`;
    const text = `Antes\n\n${written}`;
    const at = text.indexOf('Contrato');
    const link = { start: at, length: 8, hiddenStart: at + 8, hiddenLength: ` <${href}>`.length, href };
    expect(bodyRuns(text, 0, [], [], [link], [{ start: text.indexOf('Doc'), length: written.length }])).toEqual([
      { kind: 'inline', segments: [{ kind: 'text', text: 'Antes' }] },
      { kind: 'table', text: written, start: text.indexOf('Doc') },
    ]);
  });
});
