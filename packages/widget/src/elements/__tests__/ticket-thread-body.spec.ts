import { html, render } from 'lit';
import type { Attachment, CustomerTicketViewMessagesItem, MarkdownDocument } from '@tasuke/sdk';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '../ticket-thread.js';
import type { TasukeTicketThread } from '../ticket-thread.js';
import { renderMarkdown } from '../message-body.js';
import { ids, mount, respond, settle, shadow, stubApi, text, ticketView } from './support.js';

// ADR-0087 §8 (Phase 8d): the letters show their files, and an agent's MARKDOWN reply is drawn from the subset with Lit templates only.

const files = {
  pdf: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e01',
  png: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e02',
  gone: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e03',
  other: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e04',
};

const attachment = (id: string, filename: string | null, contentType: string, size: number, expiredAt: string | null = null): Attachment => ({ id, filename, contentType, size, scanStatus: 'CLEAN', expiredAt });

const support = (overrides: Partial<CustomerTicketViewMessagesItem>): CustomerTicketViewMessagesItem => ({
  id: ids.m2,
  author: 'SUPPORT',
  body: 'plain',
  createdAt: '2026-10-13T11:02:00.000Z',
  ...overrides,
});

const markdownReply = (markdown: string, body: string, attachments: Attachment[] = []): CustomerTicketViewMessagesItem => support({ body, bodyFormat: 'MARKDOWN', markdown, attachments });

const bytes = (contentType: string, content = 'bytes'): Response => new Response(new Blob([content], { type: contentType }), { status: 200, headers: { 'content-type': contentType } });

async function showing(messages: CustomerTicketViewMessagesItem[], routes: Parameters<typeof stubApi>[0] = {}) {
  const api = stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView({ statusCategory: 'OPEN', messages })), ...routes });
  const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });
  await settle(element);
  const letter = shadow(element).querySelector('[part~="letter"]') as HTMLElement;
  return { api, element, letter, body: letter.querySelector('[part~="letter-body"]') as HTMLElement };
}

let urls: string[];
let revoked: string[];
let saved: Array<{ href: string | null; download: string }>;

beforeAll(() => {
  process.env['TZ'] = 'UTC';
});
beforeEach(() => {
  urls = [];
  revoked = [];
  saved = [];
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:https://host.example.test/${urls.length + 1}`;
    urls.push(url);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
    revoked.push(url);
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ href: this.getAttribute('href'), download: this.download });
  });
});
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('<tasuke-ticket-thread> bodies and files', () => {
  it('draws a PLAIN message exactly as before: its text in one paragraph, no markup, no files', async () => {
    const { letter, body } = await showing([support({ body: '**Hola**\n<b>x</b>', bodyFormat: 'PLAIN' })]);
    expect(body.tagName).toBe('P');
    expect(body.getAttribute('class')).toBe('letter-body');
    expect(body.getAttribute('part')).toBe('letter-body');
    expect(body.textContent).toBe('**Hola**\n<b>x</b>');
    expect(body.children).toHaveLength(0);
    expect(letter.querySelector('[part~="letter-files"]')).toBeNull();
  });

  it('lists the files of a message with name and size, and a file whose retention ran out without a name or a download', async () => {
    const { letter } = await showing([
      support({ attachments: [attachment(files.pdf, 'factura.pdf', 'application/pdf', 1_258_291), attachment(files.gone, null, 'image/png', 0, '2026-10-20T00:00:00.000Z')] }),
    ]);
    const items = [...letter.querySelectorAll('[part~="letter-file"]')];
    expect(items).toHaveLength(2);
    expect(text(items[0]?.querySelector('[part~="file-download"]'))).toBe('factura.pdf');
    expect(text(items[0]?.querySelector('[part~="file-size"]'))).toBe('1,2 MB');
    expect(items[1]?.querySelector('button')).toBeNull();
    expect(text(items[1]?.querySelector('[part~="file-expired"]'))).toBe('Adjunto expirado');
    expect(text(items[1]?.querySelector('[part~="file-size"]'))).toMatch(/^[a-z]+\/[\w.+-]+ · \d/); // its type and size, never a name (ADR-0072 §8)
    expect(letter.querySelector('[part~="letter-files"]')?.getAttribute('aria-label')).toBe('Archivos adjuntos');
  });

  describe.each(['case', 'chat'])('a file of the customer the antivirus holds back (ADR-0194 §3), in the %s variant', (variant) => {
    const heldFile = (id: string, filename: string, state: 'CHECKING' | 'NOT_ACCEPTED') => ({ id, filename, contentType: 'application/pdf', size: 1_258_291, state });
    const mine = (overrides: Partial<CustomerTicketViewMessagesItem>) => support({ author: 'CUSTOMER', ...overrides });
    const rowsOf = async (message: CustomerTicketViewMessagesItem) => {
      stubApi({ [`GET /v1/tickets/${ids.a}`]: respond.json(ticketView({ statusCategory: 'OPEN', messages: [message] })) });
      const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a, variant });
      await settle(element);
      return [...shadow(element).querySelectorAll('[part~="letter-file"]')];
    };

    it('is listed after the others, by its name and what happens to it, and never offered', async () => {
      const rows = await rowsOf(
        mine({ attachments: [attachment(files.pdf, 'factura.pdf', 'application/pdf', 830)], heldAttachments: [heldFile(files.png, 'plano.pdf', 'CHECKING'), heldFile(files.other, 'acta.pdf', 'NOT_ACCEPTED')] }),
      );
      expect(rows.map((row) => text(row.querySelector('[part~="file-download"], [part~="file-name"]')))).toEqual(['factura.pdf', 'plano.pdf', 'acta.pdf']);
      expect(rows.map((row) => text(row.querySelector('[part~="file-held"]')))).toEqual(['', 'Estamos revisando este archivo', 'No pudimos aceptar este archivo']);
      expect(rows.slice(1).flatMap((row) => [...row.querySelectorAll('button')])).toEqual([]);
      expect(text(rows[1]?.querySelector('[part~="file-size"]'))).toBe('1,2 MB');
    });

    it('is listed when it is the only one', async () => {
      const rows = await rowsOf(mine({ attachments: [], heldAttachments: [heldFile(files.png, 'plano.pdf', 'CHECKING')] }));
      expect(rows).toHaveLength(1);
      expect(text(rows[0])).toContain('plano.pdf');
    });
  });

  it('downloads a listed file through the API with the customer token, under its name, and lets its address go', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'], shouldAdvanceTime: true });
    const { api, letter, element } = await showing([support({ attachments: [attachment(files.pdf, 'factura.pdf', 'application/pdf', 830)] })], {
      [`GET /v1/tickets/${ids.a}/attachments/${files.pdf}`]: bytes('application/pdf'),
    });
    (letter.querySelector('[part~="file-download"]') as HTMLButtonElement).click();
    await settle(element);
    const urlOf = (input: RequestInfo | URL | undefined): string => (input instanceof Request ? input.url : (input?.toString() ?? ''));
    const call = api.fetch.mock.calls.find(([input]) => urlOf(input).includes(`/v1/tickets/${ids.a}/attachments/`));
    expect(urlOf(call?.[0])).toBe(`https://desk.example.test/v1/tickets/${ids.a}/attachments/${files.pdf}`);
    expect(new Headers(call?.[1]?.headers).get('authorization')).toBe('Bearer customer-token');
    expect(new Headers(call?.[1]?.headers).get('product-key')).toBe('prod-1');
    expect(saved).toEqual([{ href: urls[0], download: 'factura.pdf' }]);
    vi.runAllTimers();
    expect(revoked).toEqual([urls[0]]);
  });

  it('says so when a file cannot be downloaded, by the code of the answer', async () => {
    const { letter, element } = await showing([support({ attachments: [attachment(files.pdf, 'factura.pdf', 'application/pdf', 830)] })], {
      [`GET /v1/tickets/${ids.a}/attachments/${files.pdf}`]: respond.problem(410, 'ATTACHMENT_EXPIRED'),
    });
    (letter.querySelector('[part~="file-download"]') as HTMLButtonElement).click();
    await settle(element);
    expect(text(letter.querySelector('[part~="file-error"]'))).toBe('Este archivo ya no está disponible.');
    expect(saved).toEqual([]);
  });

  it('draws every kind of node of the subset as real elements', async () => {
    const markdown = [
      '# Uno',
      '## Dos',
      '### Tres',
      '',
      'Texto **fuerte**, *cursiva*, ++subrayado++, ~~tachado~~ y `código`.',
      '',
      '- a',
      '  - a.1',
      '- b',
      '',
      '3. tercero',
      '4. cuarto',
      '',
      '> citado',
      '',
      '```',
      'npm run x',
      '```',
      '',
      '[docs](https://example.test/docs) o [escríbenos](mailto:help@example.test)',
    ].join('\n');
    const { body } = await showing([markdownReply(markdown, 'plain text')]);
    expect(body.getAttribute('part')).toBe('letter-body');
    expect([...body.querySelectorAll('h4, h5, h6')].map((heading) => [heading.tagName, text(heading)])).toEqual([
      ['H4', 'Uno'],
      ['H5', 'Dos'],
      ['H6', 'Tres'],
    ]);
    expect(text(body.querySelector('strong'))).toBe('fuerte');
    expect(text(body.querySelector('em'))).toBe('cursiva');
    expect(text(body.querySelector('u'))).toBe('subrayado');
    expect(text(body.querySelector('s'))).toBe('tachado');
    expect(text(body.querySelector('p code'))).toBe('código');
    const bullets = body.querySelector('ul') as HTMLElement;
    expect([...bullets.children].map((item) => item.tagName)).toEqual(['LI', 'LI']);
    expect(text(bullets.children[1])).toBe('b');
    expect([...(bullets.children[0]?.querySelectorAll('ul > li') ?? [])].map((item) => text(item))).toEqual(['a.1']);
    const ordered = body.querySelector('ol') as HTMLElement;
    expect(ordered.getAttribute('start')).toBe('3');
    expect([...ordered.querySelectorAll('li')].map((item) => text(item))).toEqual(['tercero', 'cuarto']);
    expect(text(body.querySelector('blockquote'))).toBe('citado');
    expect(body.querySelector('pre code')?.textContent).toBe('npm run x');
    const links = [...body.querySelectorAll('a')];
    expect(links.map((link) => [text(link), link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')])).toEqual([
      ['docs', 'https://example.test/docs', '_blank', 'noopener noreferrer'],
      ['escríbenos', 'mailto:help@example.test', '_blank', 'noopener noreferrer'],
    ]);
    expect(text(body)).not.toContain('plain text');
  });

  it('draws a link of any other scheme as its words, never as a link', () => {
    const container = document.createElement('div');
    const document_: MarkdownDocument = {
      blocks: [{ type: 'paragraph', children: [{ type: 'link', href: 'javascript:alert(1)', children: [{ type: 'text', value: 'clic' }] }, { type: 'link', href: 'http://example.test', children: [{ type: 'text', value: ' http' }] }] }],
    };
    render(html`${renderMarkdown(document_, { imageSource: () => undefined, canDownload: () => false, download: () => undefined, failure: () => undefined, imageLabel: (alt) => alt })}`, container);
    expect(container.querySelector('a')).toBeNull();
    expect(text(container)).toBe('clic http');
  });

  it('shows an inline image of the message from its bytes, with its alt, and the label of a reference to a file it does not carry', async () => {
    const { body, element } = await showing([markdownReply(`Mira: ![la pantalla](attachment:${files.png}) y ![otra](attachment:${files.other})`, 'plain', [attachment(files.png, 'pantalla.png', 'image/png', 2048)])], {
      [`GET /v1/tickets/${ids.a}/attachments/${files.png}`]: bytes('image/png'),
    });
    await settle(element);
    const images = [...body.querySelectorAll('img')];
    expect(images.map((image) => [image.getAttribute('src'), image.getAttribute('alt'), image.getAttribute('part')])).toEqual([[urls[0], 'la pantalla', 'inline-image']]);
    expect(text(body.querySelector('[part~="inline-image-label"]'))).toBe('[imagen: otra]');
  });

  it('lets the addresses of its inline images go when it leaves the page', async () => {
    const { element } = await showing([markdownReply(`![x](attachment:${files.png})`, 'plain', [attachment(files.png, 'x.png', 'image/png', 10)])], {
      [`GET /v1/tickets/${ids.a}/attachments/${files.png}`]: bytes('image/png'),
    });
    expect(urls).toHaveLength(1);
    element.remove();
    expect(revoked).toEqual(urls);
  });

  it('names an inline file with a download, a reference to a file it does not carry as words, and does not list inline files again', async () => {
    const { letter, body, element } = await showing(
      [markdownReply(`Te dejo [la factura](attachment:${files.pdf}) y [el contrato](attachment:${files.other}).`, 'plain', [attachment(files.pdf, 'factura.pdf', 'application/pdf', 830)])],
      { [`GET /v1/tickets/${ids.a}/attachments/${files.pdf}`]: bytes('application/pdf') },
    );
    const inline = [...body.querySelectorAll('[part~="inline-file"]')];
    expect(inline.map((node) => [node.tagName, text(node)])).toEqual([
      ['BUTTON', 'la factura'],
      ['SPAN', 'el contrato'],
    ]);
    expect(letter.querySelector('[part~="letter-files"]')).toBeNull();
    (inline[0] as HTMLButtonElement).click();
    await settle(element);
    expect(saved).toEqual([{ href: urls[0], download: 'factura.pdf' }]);
  });

  it('falls back to the plain text of a markdown that does not parse', async () => {
    const { body } = await showing([markdownReply('<b>hola</b>', 'hola, en texto')]);
    expect(body.tagName).toBe('P');
    expect(body.textContent).toBe('hola, en texto');
    expect(body.querySelector('b')).toBeNull();
  });

  it('writes its copy in English when asked', async () => {
    stubApi({
      [`GET /v1/tickets/${ids.a}`]: respond.json(
        ticketView({ statusCategory: 'OPEN', messages: [markdownReply(`![chart](attachment:${files.other})`, 'plain', [attachment(files.gone, null, 'image/png', 0, '2026-10-20T00:00:00.000Z')])] }),
      ),
    });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a, lang: 'en' });
    expect(text(shadow(element).querySelector('[part~="inline-image-label"]'))).toBe('[image: chart]');
    expect(text(shadow(element).querySelector('[part~="file-expired"]'))).toBe('Expired attachment');
    expect(text(shadow(element).querySelector('[part~="file-expired"] + [part~="file-size"]'))).toBe('image/png · 0 B');
    expect(shadow(element).querySelector('[part~="letter-files"]')?.getAttribute('aria-label')).toBe('Attached files');
  });
});

describe('<tasuke-ticket-thread> a file the antivirus could not check (ADR-0195 §2)', () => {
  const route = `GET /v1/tickets/${ids.a}/attachments/${files.pdf}`;
  const locked = { ...attachment(files.pdf, 'planos.pdf', 'application/pdf', 830), scanStatus: 'UNSCANNABLE' as const };
  const question = (element: TasukeTicketThread) => shadow(element).querySelector<HTMLDialogElement>('[part~="download-question"]');
  const press = async (element: TasukeTicketThread, name: string): Promise<void> => {
    shadow(element).querySelector<HTMLButtonElement>(`[part~="${name}"]`)?.click();
    await settle(element);
  };
  const asked = async (messages = [support({ attachments: [locked] })], pressed = 'file-download') => {
    const shown = await showing(messages, { [route]: bytes('application/pdf') });
    await press(shown.element, pressed);
    return { ...shown, downloads: () => shown.api.calls.filter((call) => call.path.includes('/attachments/')) };
  };

  it('asks first, naming the file, and downloads nothing until the customer says so', async () => {
    const { element, downloads } = await asked();
    expect(question(element)?.open).toBe(true);
    expect(text(question(element))).toContain('¿Descargar este archivo?');
    expect(text(question(element))).toContain('planos.pdf');
    expect(downloads()).toEqual([]);
  });

  it('never speaks of an antivirus nor of a virus to the customer', async () => {
    const { element } = await asked();
    expect(text(question(element))).toContain('No pudimos comprobar');
    expect(text(question(element))).not.toMatch(/virus/i);
  });

  it('saves it under its name once the customer says so, and closes the question', async () => {
    const { element, downloads } = await asked();
    await press(element, 'download-go');
    expect(downloads()).toHaveLength(1);
    expect(saved).toEqual([{ href: urls[0], download: 'planos.pdf' }]);
    expect(question(element)?.open).toBe(false);
  });

  it('downloads nothing when the customer thinks better of it, and asks again the next time', async () => {
    const { element, downloads } = await asked();
    await press(element, 'download-cancel');
    expect(question(element)?.open).toBe(false);
    await press(element, 'file-download');
    expect(question(element)?.open).toBe(true);
    expect(downloads()).toEqual([]);
  });

  it('asks about a file within the text of a reply too', async () => {
    const { element, downloads } = await asked([markdownReply(`Te dejo [los planos](attachment:${files.pdf}).`, 'plain', [locked])], 'inline-file');
    expect(question(element)?.open).toBe(true);
    expect(downloads()).toEqual([]);
    await press(element, 'download-go');
    expect(saved).toEqual([{ href: urls[0], download: 'planos.pdf' }]);
  });

  it('forgets the question when another request is opened', async () => {
    const { element } = await asked();
    element.ticketId = ids.b;
    await settle(element);
    element.ticketId = ids.a;
    await settle(element);
    expect(question(element)?.open).toBe(false);
  });

  it.each(['CLEAN', 'NOT_SCANNED'] as const)('asks nothing about a file %s', async (scanStatus) => {
    const { element, downloads } = await asked([support({ attachments: [{ ...locked, scanStatus }] })]);
    expect(question(element)?.open ?? false).toBe(false);
    expect(downloads()).toHaveLength(1);
  });
});

describe('<tasuke-ticket-thread> videos (ADR-0123 §5)', () => {
  const clip = '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e05';
  const route = `GET /v1/tickets/${ids.a}/attachments/${clip}`;
  // Downloads arrive as bytes without a usable type: the player gets the file's own media type back.
  const octets = (): Response => new Response(new Blob(['clip-bytes']), { status: 200, headers: { 'content-type': 'application/octet-stream' } });

  it.each([
    ['clip.webm', 'video/webm'],
    ['clip.mp4', 'video/mp4'],
  ])('offers to play %s without loading it, and loads it into a player with controls only when asked', async (filename, contentType) => {
    const { api, letter, element } = await showing([support({ attachments: [attachment(clip, filename, contentType, 2_000_000)] })], { [route]: octets() });
    const play = letter.querySelector<HTMLButtonElement>('[part~="file-play"]');
    expect(text(play)).toBe('Reproducir video');
    expect(play?.getAttribute('aria-label')).toBe(`Reproducir ${filename}`);
    expect(play?.classList.contains('video-play')).toBe(true); // the same look as «Reproducir video» in the draft
    expect(letter.querySelector('video')).toBeNull();
    expect(api.calls.some((call) => call.path.includes('/attachments/'))).toBe(false);
    play?.click();
    await settle(element);
    const video = letter.querySelector('video');
    expect(video?.getAttribute('part')).toBe('file-video');
    expect(video?.hasAttribute('controls')).toBe(true);
    expect(video?.hasAttribute('autoplay')).toBe(false);
    expect(video?.getAttribute('preload')).toBe('metadata');
    expect(video?.getAttribute('src')).toBe(urls[0]);
    expect(video?.getAttribute('aria-label')).toBe(filename);
    const blob = vi.spyOn(URL, 'createObjectURL').mock.calls[0]?.[0] as Blob;
    expect(blob.type).toBe(contentType);
    expect(letter.querySelector('[part~="file-play"]')).toBeNull();
    expect(text(letter.querySelector('[part~="file-download"]'))).toBe(filename); // still downloadable
  });

  it('says so and keeps the download when the video cannot be loaded', async () => {
    const { letter, element } = await showing([support({ attachments: [attachment(clip, 'clip.webm', 'video/webm', 2_000_000)] })], { [route]: respond.problem(410, 'ATTACHMENT_EXPIRED') });
    letter.querySelector<HTMLButtonElement>('[part~="file-play"]')?.click();
    await settle(element);
    expect(letter.querySelector('video')).toBeNull();
    const error = letter.querySelector('[part~="file-video-error"]');
    expect(error?.getAttribute('role')).toBe('status');
    expect(text(error)).toBe('No pudimos cargar el video. Puedes descargarlo.');
    expect(letter.querySelector('[part~="file-download"]')).not.toBeNull();
  });

  it('lets the video go when the element leaves the page', async () => {
    const { letter, element } = await showing([support({ attachments: [attachment(clip, 'clip.webm', 'video/webm', 2_000_000)] })], { [route]: octets() });
    letter.querySelector<HTMLButtonElement>('[part~="file-play"]')?.click();
    await settle(element);
    expect(revoked).toEqual([]);
    element.remove();
    expect(revoked).toEqual([urls[0]]);
  });

  it('offers no player for a file that is not a video, nor for one whose retention ran out', async () => {
    const { letter } = await showing([
      support({ attachments: [attachment(files.pdf, 'factura.pdf', 'application/pdf', 830), attachment(clip, null, 'video/webm', 0, '2026-10-20T00:00:00.000Z')] }),
    ]);
    expect(letter.querySelector('[part~="file-play"]')).toBeNull();
  });
});
