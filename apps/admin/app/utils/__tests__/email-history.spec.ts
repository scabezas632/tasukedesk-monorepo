import { describe, expect, it } from 'vitest';
import type { QuotedMessage } from '@tasuke/sdk';
import { emailHistoryOf } from '../email-history';

const at = (body: string, words: string, from = 0) => ({ start: body.indexOf(words, from), length: words.length });
const wordsOf = (runs: ReturnType<typeof emailHistoryOf>['messages'][number]['runs']) => runs.map((run) => (run.kind === 'table' ? run.text : run.segments.map((segment) => (segment.kind === 'image' ? `<${segment.alt}>` : segment.text)).join(''))).join('|');

const BODY = [
  'Hola, sumo a soporte.', '',
  'El lun, 12 oct 2026 a las 10:00, Marco', 'Díaz <marco@acme.example> escribió:', '',
  '> Se envió una vez. Mira [image: error.png]', '> ', '> ', '> ver la guía <https://acme.example/g>', '>',
  '> El dom, 11 oct 2026 a las 9:00, Ana escribió:', '>',
  '>> Aparece dos veces.', '>> > y esto lo cité yo', '>>',
].join('\n');
const first = BODY.indexOf('El lun');
const second = BODY.indexOf('> El dom');
const QUOTED: QuotedMessage[] = [
  { start: first, length: second - first, textStart: BODY.indexOf('\n> Se envió'), depth: 1, author: at(BODY, 'Marco\nDíaz'), date: at(BODY, 'lun, 12 oct 2026 a las 10:00') },
  { start: second, length: BODY.length - second, textStart: BODY.indexOf('>\n>> Aparece'), depth: 2, author: null, date: null },
];
const image = { ...at(BODY, '[image: error.png]'), attachmentId: 'f1' };
const file = { id: 'f1', contentType: 'image/png', scanStatus: 'CLEAN' as const, expiredAt: null };
const link = { ...at(BODY, 'guía'), hiddenStart: BODY.indexOf(' <https'), hiddenLength: ' <https://acme.example/g>'.length, href: 'https://acme.example/g' };
const message = (overrides: Record<string, unknown> = {}) => ({ body: BODY, attachments: [file], links: [link], tables: [], email: { quoteStart: first, inlineImages: [image], quotedMessages: QUOTED }, ...overrides });

describe('emailHistoryOf (ADR-0167 §6)', () => {
  it('reads the quoted messages oldest first, with who and when on one line and their words without the marks of the quote', () => {
    const { messages } = emailHistoryOf(message());
    expect(messages.map(({ author, date, runs }) => [author, date, wordsOf(runs)])).toEqual([
      [null, null, 'Aparece dos veces.\n> y esto lo cité yo'],
      ['Marco Díaz', 'lun, 12 oct 2026 a las 10:00', 'Se envió una vez. Mira <error.png>\n\nver la guía'],
    ]);
  });

  it('keeps the images and the links of the history in their place', () => {
    const [, newest] = emailHistoryOf(message()).messages;
    const segments = newest?.runs.flatMap((run) => (run.kind === 'inline' ? run.segments : []));
    expect(segments?.filter((segment) => segment.kind !== 'text')).toMatchObject([{ kind: 'image', attachmentId: 'f1' }, { kind: 'link', text: 'guía', href: 'https://acme.example/g' }]);
  });

  it('says where the text of the e-mail itself ends', () => {
    expect(emailHistoryOf(message()).ownEnd).toBe(first);
  });

  it('draws a data table of the history as a table', () => {
    const body = 'De: Ana\n\nDatos:\nA   B\n1   2\nfin';
    const table = at(body, 'A   B\n1   2');
    const [only] = emailHistoryOf(message({ body, links: [], tables: [table], email: { quoteStart: null, inlineImages: [], quotedMessages: [{ start: 0, length: body.length, textStart: 8, depth: 0, author: at(body, 'Ana'), date: null }] } })).messages;
    expect(only?.runs.map((run) => run.kind)).toEqual(['inline', 'table', 'inline']);
  });

  it.each<[string, Record<string, unknown>]>([
    ['a message that is not an e-mail', { email: null }],
    ['an e-mail that quotes none, or came before the marks', { email: { quoteStart: first, inlineImages: [] } }],
    ['marks that do not fit the body', { email: { quoteStart: first, inlineImages: [], quotedMessages: [{ ...QUOTED[0]!, length: 9000 }] } }],
  ])('has none for %s', (_, overrides) => {
    expect(emailHistoryOf(message(overrides))).toEqual({ messages: [], ownEnd: BODY.length });
  });
});
