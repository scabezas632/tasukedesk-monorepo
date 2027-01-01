import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { DataFileInput } from '../../../application/ports/data-file-writer.js';
import type { DisclosedFile, DisclosedTicket } from '../../../application/ports/person-data.js';
import type { FileAttachment, FileHead, FileTail, FileTicket } from '../data-file-model.js';
import { dataFile } from '../data-file.js';
import { chunksOf, collect, readZip } from './zip-reader.js';

const at = new Date('2026-03-05T15:30:00Z');
const aFile = (id: string, name: string | null, state: DisclosedFile['state'] = 'INCLUDED'): DisclosedFile => ({ id, name, size: 3, state });
const aTicket = (over: Partial<DisclosedTicket> = {}): DisclosedTicket => ({
  id: 't1', number: 'TD-1', of: 'OPENED', productName: 'Product', topicName: 'Billing', subject: 'Invoice', openedAt: at, solvedAt: null,
  context: null, fields: [], messages: [{ writtenAt: at, author: 'PERSON', text: 'Hello', files: [] }], others: [], ...over,
});
const ofTickets = (...tickets: DisclosedTicket[]): AsyncIterable<DisclosedTicket> => Readable.from(tickets);
const anInput = (over: Partial<DataFileInput> = {}): DataFileInput => ({
  language: 'es', timeZone: 'America/Santiago', organizationName: 'Acme', requestNumber: 'PD-7', preparedAt: at,
  contacts: [{ name: 'Ana Pérez', email: 'ana@example.test', companyName: 'Obras', identities: [{ productName: 'Product', externalUserId: 'u-9' }] }],
  addresses: ['ana@example.test'], tickets: ofTickets(), openFile: () => Promise.resolve(chunksOf('abc')),
  surveys: [], learning: { readings: [], exams: [], progress: [], certificates: [] }, incidents: [], extract: '', withheld: 0, external: [], filesKeptDays: null, ...over,
});

async function write(over: Partial<DataFileInput> = {}) {
  const file = dataFile(anInput(over));
  const entries = readZip(await collect(file.content));
  const text = (name: string): string => entries.find((entry) => entry.name === name)!.data.toString();
  const page = text('index.html');
  const json = JSON.parse(text((over.language ?? 'es') === 'es' ? 'datos.json' : 'data.json')) as FileHead & FileTail & { tickets: FileTicket[] };
  return { entries, page, json, counts: file.counts() };
}

describe('the file of a person (ADR-0191 §3)', () => {
  it('says in one line that a section has nothing', async () => {
    const { page, json, entries } = await write();

    expect(entries.map((entry) => entry.name)).toEqual(['index.html', 'datos.json']);
    expect(page).toContain('No hay tickets abiertos por ti.');
    expect(page).toContain('No hay encuestas.');
    expect(page).toContain('No se encontraron otros textos sobre ti.');
    expect(page).toContain('Los archivos adjuntos se guardan sin límite de tiempo.');
    expect(json).toMatchObject({ version: 1, requestNumber: 'PD-7', preparedAt: at.toISOString(), tickets: [], internalTexts: { extract: null, notIncluded: 0 } });
  });

  it('tells everything it was given, in order, with the dates in words', async () => {
    const ticket = aTicket({
      solvedAt: at,
      context: { pageUrl: 'https://app.example.test/x', pageTitle: 'Screen', browser: 'Firefox', system: 'Linux', screen: '800x600', language: 'es-CL' },
      fields: [{ label: 'Project', text: 'Tower', files: [] }],
    });
    const { page, json, counts } = await write({
      tickets: ofTickets(ticket, aTicket({ id: 't2', number: 'TD-2', of: 'TAKEN_PART', subject: null, productName: null, topicName: null })),
      surveys: [{ ticketId: 't1', sentAt: at, answeredAt: at, rating: '5', reasons: ['Fast'], comment: 'Great' }],
      learning: {
        readings: [{ title: 'Guide', readAt: at, helped: true }], exams: [{ title: null, answeredAt: at, right: 3, total: 4, passed: true }],
        progress: [{ kind: 'COURSE', title: 'Basics', at }], certificates: [{ title: 'Basics', academyName: 'Academy', name: 'Ana Pérez', earnedOn: '2026-03-05', annulled: true }],
      },
      incidents: [{ title: 'Outage', at }], extract: 'The team noted a late payment.', withheld: 4,
      external: [{ destination: 'SLACK', tickets: 2 }], filesKeptDays: 90,
    });

    const order = ['PD-7', 'Obras', 'u-9', 'TD-1', 'Tower', 'TD-2', 'Great', 'Guide', 'Outage', 'The team noted', 'Slack', '90 días'];
    const places = order.map((word) => page.indexOf(word));
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(places).not.toContain(-1);
    expect(page).toContain('5 de marzo de 2026');
    expect(page).toContain('America/Santiago');
    expect(page).toContain('Textos no incluidos: 4');
    expect(page).toContain('Los correos ya enviados');
    expect(page).not.toContain('Tasuke Desk es responsable');
    expect(json.tickets.map((told) => told.number)).toEqual(['TD-1', 'TD-2']);
    expect(json.surveys[0]).toMatchObject({ ticketNumber: 'TD-1', sentAt: at.toISOString(), rating: '5' });
    expect(json.externalServices).toEqual([{ destination: 'SLACK', tickets: 2 }]);
    expect(json.retention).toEqual({ filesKeptDays: 90 });
    expect(counts).toEqual({ tickets: 2, messages: 2, files: 0, withheld: 4 });
  });

  it('is in English when asked', async () => {
    const { page, entries } = await write({ language: 'en', tickets: ofTickets(aTicket({ messages: [{ writtenAt: at, author: 'OTHER_PERSON', text: 'x', files: [aFile('f', 'a.txt')] }] })) });

    expect(page).toContain('<html lang="en">');
    expect(page).toContain('Another person');
    expect(page).toContain('March 5, 2026');
    expect(entries.map((entry) => entry.name)).toEqual(['files/TD-1/01-a.txt', 'index.html', 'data.json']);
  });

  it('links each attachment, and says why another is not there', async () => {
    const files = [aFile('a', 'my report #1.pdf'), aFile('b', 'old.pdf', 'EXPIRED'), aFile('c', 'virus.exe', 'UNAVAILABLE'), aFile('d', 'lost.pdf'), aFile('e', null)];
    const { page, json, entries, counts } = await write({
      tickets: ofTickets(aTicket({ fields: [{ label: 'Proof', text: '', files: [files[0]!] }], messages: [{ writtenAt: at, author: 'PERSON', text: 'x', files }] })),
      openFile: (id) => Promise.resolve(id === 'd' ? undefined : chunksOf('abc')),
    });

    expect(entries.filter((entry) => entry.name.startsWith('archivos/')).map((entry) => [entry.name, entry.method, entry.data.toString()])).toEqual([
      ['archivos/TD-1/01-my report #1.pdf', 8, 'abc'],
      ['archivos/TD-1/05-archivo', 8, 'abc'],
    ]);
    expect(page).toContain('href="archivos/TD-1/01-my%20report%20%231.pdf"');
    expect(page).toContain('borrado al cumplirse su plazo');
    expect(page).toContain('nadie puede abrirlo');
    expect(page).toContain('su contenido ya no existe');
    expect(json.tickets[0]!.messages[0]!.files.map((file: FileAttachment) => file.state)).toEqual(['INCLUDED', 'EXPIRED', 'UNAVAILABLE', 'MISSING', 'INCLUDED']);
    expect(counts.files).toBe(2);
  });

  it.each([
    ['../../etc/passwd', '01-._._etc_passwd'],
    ['a\\b/c:d*e?f"g<h>i|j.txt', '01-a_b_c_d_e_f_g_h_i_j.txt'],
    ['fac\u202Egpj.exe\u0000\n', '01-facgpj.exe'],
    ['..', '01-archivo'],
    ['CON.txt', '01-CON.txt'],
    ['name. . ', '01-name'],
    [`${'á'.repeat(300)}.pdf`, undefined],
    [`${'😀'.repeat(300)}.pdf`, undefined],
  ])('gives a safe name to %j', async (name, safe) => {
    const { entries } = await write({ tickets: ofTickets(aTicket({ messages: [{ writtenAt: at, author: 'PERSON', text: 'x', files: [aFile('a', name)] }] })) });
    const written = entries[0]!.name.replace('archivos/TD-1/', '');

    if (safe !== undefined) expect(written).toBe(safe);
    else {
      expect(written.endsWith('.pdf')).toBe(true);
      expect([...written].length).toBeLessThanOrEqual(120);
      expect(Buffer.byteLength(written)).toBeLessThanOrEqual(240);
    }
    expect(written).not.toMatch(/[/\\]|\.\./);
  });

  it('writes the other people nowhere', async () => {
    const name = 'Zacarías Quintanilla';
    const address = 'zq.other@else.test';
    const dirty = `${name.toUpperCase()} <${address}>`;
    const ticket = aTicket({
      subject: dirty, others: [name, address],
      context: { pageUrl: dirty, pageTitle: dirty, browser: dirty, system: dirty, screen: dirty, language: dirty },
      fields: [{ label: dirty, text: dirty, files: [aFile('a', `${name}.pdf`)] }],
      messages: [{ writtenAt: at, author: 'OTHER_PERSON', text: dirty, files: [aFile('b', `zacarias_quintanilla ${address}.png`), aFile('c', name, 'EXPIRED')] }],
    });
    const { entries } = await write({
      tickets: ofTickets(ticket),
      surveys: [{ ticketId: 't1', sentAt: at, answeredAt: at, rating: dirty, reasons: [dirty], comment: dirty }],
      incidents: [{ title: dirty, at }], extract: dirty,
      learning: { readings: [{ title: dirty, readAt: at, helped: null }], exams: [], progress: [], certificates: [] },
    });

    for (const entry of entries) {
      const bytes = `${entry.name}\n${entry.name.endsWith('.json') || entry.name.endsWith('.html') ? entry.data.toString() : ''}`;
      expect(bytes).not.toMatch(/quintanilla|zacar|zq\.other|else\.test/i);
    }
  });

  it('keeps the name and the address of the person, though another one has part of them', async () => {
    const { page, json } = await write({
      addresses: ['ana@example.test', 'ana.perez@home.test'],
      tickets: ofTickets(aTicket({ others: ['Ana', 'perez@home.test'], messages: [{ writtenAt: at, author: 'PERSON', text: 'Ana Pérez, ana.perez@home.test, and Ana', files: [] }] })), extract: 'Ana Pérez called',
    });
    expect(json.tickets[0]!.messages[0]!.text).toBe('Ana Pérez, ana.perez@home.test, and Otra persona');
    expect(json.internalTexts.extract).toBe('Ana Pérez called');
    expect(page).toContain('Ana Pérez called');
  });

  it('leaves nothing alive in the page', async () => {
    const bad = `"'><script>alert(1)</script><a href="javascript:alert(2)">`;
    const { page } = await write({
      organizationName: bad, requestNumber: bad, addresses: [bad],
      contacts: [{ name: bad, email: bad, companyName: bad, identities: [{ productName: bad, externalUserId: bad }] }],
      tickets: ofTickets(aTicket({
        number: bad, productName: bad, topicName: bad, subject: bad,
        context: { pageUrl: 'javascript:alert(3)', pageTitle: bad, browser: bad, system: bad, screen: bad, language: bad },
        fields: [{ label: bad, text: bad, files: [] }],
        messages: [{ writtenAt: at, author: 'PERSON', text: bad, files: [aFile('a', bad), aFile('b', 'javascript:x')] }],
      })),
      surveys: [{ ticketId: 't1', sentAt: at, answeredAt: null, rating: bad, reasons: [bad], comment: bad }],
      learning: {
        readings: [{ title: bad, readAt: at, helped: false }], exams: [{ title: bad, answeredAt: at, right: 0, total: 1, passed: false }],
        progress: [{ kind: 'PATH', title: bad, at }], certificates: [{ title: bad, academyName: bad, name: bad, earnedOn: '2026-01-02', annulled: false }],
      },
      incidents: [{ title: bad, at }], extract: bad,
    });

    expect(page).not.toMatch(/<script|<a href="javascript|href="javascript|<a [^>]*\son\w+=/i);
    expect([...page.matchAll(/<a href="([^"]*)"/g)].every(([, href]) => href!.startsWith('archivos/'))).toBe(true);
    expect(page).toContain("content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\"");
    expect(page).not.toMatch(/(src|url)\s*[=(]\s*["']?https?:/i);
  });

  it('breaks when an attachment fails halfway', async () => {
    async function* halfway(): AsyncIterable<Uint8Array> {
      yield await Promise.resolve(Buffer.from('a'));
      throw new Error('storage failed');
    }
    const file = dataFile(anInput({ tickets: ofTickets(aTicket({ messages: [{ writtenAt: at, author: 'PERSON', text: 'x', files: [aFile('a', 'a.pdf')] }] })), openFile: () => Promise.resolve(halfway()) }));

    await expect(collect(file.content)).rejects.toThrow('storage failed');
  });
});
