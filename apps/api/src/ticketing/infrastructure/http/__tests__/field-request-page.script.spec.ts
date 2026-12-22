import { createContext, runInContext } from 'node:vm';
import { Window } from 'happy-dom';
import type { HTMLButtonElement, HTMLInputElement } from 'happy-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../../shared/kernel/public-page-appearance.js';
import { DEFAULT_ATTACHMENT_TYPES } from '../../../domain/attachment-type.js';
import type { FieldRequestPageView } from '../../../application/get-field-request-page.js';
import { fieldRequestCopyOf } from '../field-request-page.copy.js';
import { renderFieldRequestPage } from '../field-request-page.js';
import { FIELD_REQUEST_SCRIPT } from '../field-request-page.script.js';

const ADDRESS = 'https://desk.example.com/v1/public/field-requests/t.o.k';
const LIMIT = 1024 * 1024;

const photos = { key: 'photos', definition: { label: 'Fotos', help: null, type: 'FILE' as const, options: [], maxFiles: 5 }, problem: null, typed: [] };
/** Keys an admin may choose that are also names of the form itself. */
const action = { key: 'action', definition: { label: 'Acción', help: null, type: 'TEXT' as const, options: [] }, problem: null, typed: [] };
const view = (override: Partial<FieldRequestPageView> = {}): FieldRequestPageView =>
  ({ state: 'FORM', locale: 'es', productName: 'Demo', ticketNumber: 'DEM-1', appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE, required: [action, photos], optional: [], received: [], saved: false, expiresAt: null, ...override });
const render = (shown: FieldRequestPageView): string => renderFieldRequestPage(shown, { action: './t.o.k', allowedTypes: DEFAULT_ATTACHMENT_TYPES, maxFileBytes: LIMIT });

/** ADR-0163 §9: the script only helps with the files; everything it does the page also does without it, and the API decides. */
describe('the script of the form', () => {
  let window: Window;
  let sent: FakeRequest[];
  let went: string[];
  /** What the script waits for, with its limit in seconds; the last one is the one that counts. */
  let waits: { readonly seconds: number; readonly over: () => void; done: boolean }[];

  class FakeRequest {
    readonly upload: { onprogress?: (event: { loaded: number; total: number }) => void; onload?: () => void } = {};
    onload?: () => void;
    onerror?: () => void;
    status = 0;
    responseURL = '';
    responseText = '';
    target: readonly [string, string] = ['', ''];
    body: { getAll(name: string): readonly unknown[] } | undefined;
    aborted = false;
    abort(): void {
      this.aborted = true;
    }
    open(method: string, address: string): void {
      this.target = [method, address];
    }
    send(body: FakeRequest['body']): void {
      this.body = body;
      sent.push(this);
    }
    answer(status: number, address: string, text = ''): void {
      Object.assign(this, { status, responseURL: address, responseText: text });
      this.onload?.();
    }
  }

  const start = (html: string, address = ADDRESS): void => {
    window = new Window({ url: address });
    window.document.write(html);
    [sent, went, waits] = [[], [], []];
    const { document, HTMLInputElement: Input, DataTransfer, FormData, DOMParser } = window;
    const location = { origin: 'https://desk.example.com', pathname: new URL(address).pathname, replace: (to: string) => void went.push(to) };
    runInContext(FIELD_REQUEST_SCRIPT, createContext({ document, HTMLInputElement: Input, DataTransfer, FormData, DOMParser, XMLHttpRequest: FakeRequest, location,
      setTimeout: (over: () => void, ms: number) => waits.push({ seconds: ms / 1000, over, done: false }),
      clearTimeout: (id?: number) => {
        const wait = waits[(id ?? 0) - 1];
        if (wait !== undefined) wait.done = true;
      },
    }));
  };
  const input = (id = 'photos'): HTMLInputElement => window.document.getElementById(id) as unknown as HTMLInputElement;
  const file = (name: string, size = 2048) => new window.File(['x'.repeat(size)], name, { type: 'image/png' });
  const pick = (files: ReturnType<typeof file>[], id = 'photos'): void => {
    const chosen = new window.DataTransfer();
    for (const each of files) chosen.items.add(each);
    input(id).files = chosen.files as unknown as HTMLInputElement['files'];
    input(id).dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  const names = (id = 'photos'): string[] => [...(input(id).files ?? [])].map((each) => each.name);
  const rows = (): string[] => [...window.document.querySelectorAll('.picked li')].map((row) => (row.textContent ?? '').replace(/\s+/g, ' ').trim());
  const removes = (): HTMLButtonElement[] => [...window.document.querySelectorAll('.picked button')] as unknown as HTMLButtonElement[];
  const button = () => window.document.querySelector('button[type=submit]');
  const told = (): string => window.document.querySelector('.sending')?.textContent ?? '';
  /** Whether the browser is left to send the form by itself. */
  const submit = (): boolean => window.document.querySelector('form')?.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })) ?? false;

  beforeEach(() => start(render(view())));

  it('lists the chosen files with their size, and takes one out of what will be sent', () => {
    pick([file('a.png', 2048), file('b.png', 1024 * 1024)]);
    expect(rows()).toEqual(['a.png 2 KB Quitar', 'b.png 1 MB Quitar']);
    expect(removes()[0]?.getAttribute('aria-label')).toBe('Quitar a.png');
    removes()[0]?.click();
    expect(names()).toEqual(['b.png']);
    expect(rows()).toEqual(['b.png 1 MB Quitar']);
    expect(window.document.activeElement).toBe(removes()[0]); // the keyboard goes on from there
    removes()[0]?.click();
    expect([names(), rows()]).toEqual([[], []]);
    expect(window.document.activeElement).toBe(input());
  });

  it('shows the list of the last choice only, as the browser keeps it, and a name as text', () => {
    pick([file('a.png')]);
    pick([file('<b>c</b>.png')]);
    expect(rows()).toEqual(['<b>c</b>.png 2 KB Quitar']);
    expect(window.document.querySelector('.picked b')).toBeNull();
  });

  it('warns of a file over the limit as soon as it is chosen, and sends nothing until it is out', () => {
    pick([file('a.png'), file('grande.png', LIMIT + 1)]);
    expect(rows()[1]).toBe('grande.png 1,1 MB Quitar Supera el máximo de 1 MB.'); // rounded up: «1 MB» would not be over 1 MB
    expect(submit()).toBe(false);
    expect(sent).toEqual([]);
    expect(told()).toBe('Quita los archivos que superan el máximo y vuelve a enviar.');
    expect(window.document.activeElement).toBe(removes()[1]);
    removes()[1]?.click();
    submit();
    expect(sent).toHaveLength(1);
  });

  it('leaves a form without files to the browser', () => {
    expect(submit()).toBe(true);
    expect(sent).toEqual([]);
  });

  it('sends the files to the address of the page, whatever the fields are called, once, and shows how it goes', () => {
    start(render(view()), `${ADDRESS}?saved=1`);
    pick([file('a.png')]);
    (window.document.getElementById('action') as unknown as HTMLInputElement).value = 'x';
    expect(submit()).toBe(false);
    expect(submit()).toBe(false); // a second press while it goes
    expect(sent).toHaveLength(1);
    const [request] = sent as [FakeRequest];
    expect(request.target).toEqual(['POST', ADDRESS]);
    expect(request.body?.getAll('f.photos')).toHaveLength(1);
    expect(request.body?.getAll('f.action')).toEqual(['x']);
    expect(button()?.getAttribute('aria-disabled')).toBe('true');
    request.upload.onprogress?.({ loaded: 45, total: 100 });
    expect(told()).toContain('45 %');
    expect(window.document.querySelector('progress')?.getAttribute('value') ?? window.document.querySelector('progress')?.value).toEqual(expect.anything());
    request.upload.onload?.();
    expect(told()).toContain('Ya casi está. Estamos guardando lo que enviaste.');
  });

  it('goes to where the answer leads once everything was saved', () => {
    pick([file('a.png')]);
    submit();
    sent[0]?.answer(200, `${ADDRESS}?saved=1`, 'the page');
    expect(went).toEqual([`${ADDRESS}?saved=1`]);
  });

  it('goes there also when that page does not open: what was sent is saved, and sending it again would be for nothing', () => {
    pick([file('a.png')]);
    submit();
    sent[0]?.answer(429, `${ADDRESS}?saved=1`, 'x');
    expect(went).toEqual([`${ADDRESS}?saved=1`]);
    expect(told()).not.toContain('No pudimos');
  });

  it('lets go of an upload that stopped moving, and of an answer that never comes, so the customer may try again with their files', () => {
    const waiting = () => waits.filter((wait) => !wait.done).map((wait) => wait.seconds);
    pick([file('a.png')]);
    submit();
    expect(waiting()).toEqual([60]);
    sent[0]?.upload.onprogress?.({ loaded: 1, total: 2 });
    expect(waiting()).toEqual([60]); // from the last byte that went, not from the start
    sent[0]?.upload.onload?.();
    expect(waiting()).toEqual([180]);
    waits.at(-1)?.over();
    expect(sent[0]?.aborted).toBe(true);
    expect(told()).toBe('No pudimos enviarlo. Revisa tu conexión e inténtalo de nuevo.');
    expect(names()).toEqual(['a.png']);
    expect(submit()).toBe(false);
    expect(sent).toHaveLength(2);
    sent[1]?.answer(503, ADDRESS, 'x');
    expect(waiting().slice(1)).toEqual([]);
  });

  it('shows the page with what has to be corrected, starting on it, and works on it too', () => {
    pick([file('a.png')]);
    submit();
    sent[0]?.answer(200, ADDRESS, render(view({ required: [{ ...photos, problem: 'FILE_TYPE' }] })));
    expect(went).toEqual([]);
    const alert = window.document.querySelector('[role=alert]');
    expect(alert?.textContent).toContain('Revisa los campos marcados.');
    expect(window.document.activeElement).toBe(alert);
    pick([file('b.png')]);
    expect(rows()).toEqual(['b.png 2 KB Quitar']);
    submit();
    expect(sent).toHaveLength(2);
  });

  it('keeps the form, its files and what was typed when the server read nothing of it, and says what the page says', () => {
    pick([file('a.png')]);
    (window.document.getElementById('action') as unknown as HTMLInputElement).value = 'F-1';
    submit();
    const unread = renderFieldRequestPage(view(), { action: './t.o.k', allowedTypes: DEFAULT_ATTACHMENT_TYPES, maxFileBytes: LIMIT, unreadable: true });
    sent[0]?.answer(200, ADDRESS, unread);
    expect(told()).toBe(fieldRequestCopyOf('es').unreadable);
    expect(names()).toEqual(['a.png']);
    expect((window.document.getElementById('action') as unknown as HTMLInputElement).value).toBe('F-1');
    submit();
    expect(sent).toHaveLength(2);
  });

  it('starts on the title of a page with nothing to correct, such as one whose link stopped working meanwhile', () => {
    pick([file('a.png')]);
    submit();
    sent[0]?.answer(200, ADDRESS, render(view({ state: 'UNAVAILABLE', required: [] })));
    expect(window.document.querySelector('form')).toBeNull();
    expect(window.document.activeElement).toBe(window.document.querySelector('h1'));
  });

  const FAILED = 'No pudimos enviarlo. Revisa tu conexión e inténtalo de nuevo.';
  it.each<[string, (request: FakeRequest) => void, string]>([
    ['the connection breaks', (request) => request.onerror?.(), FAILED],
    ['the server fails', (request) => request.answer(503, ADDRESS, 'x'), FAILED],
    ['what comes is not the page', (request) => request.answer(200, ADDRESS, '<p>proxy</p>'), FAILED],
    ['a proxy takes less than the page', (request) => request.answer(413, ADDRESS, '<html><body>413</body></html>'), 'Los archivos pesan demasiado para enviarlos juntos. Envía menos a la vez.'],
    ['there were too many sends', (request) => request.answer(429, ADDRESS, '{}'), 'Recibimos muchos envíos seguidos. Espera unos minutos e inténtalo de nuevo.'],
  ])('keeps the form and its files, and says what to do, when %s', (_, happen, said) => {
    pick([file('a.png')]);
    submit();
    happen((sent as [FakeRequest])[0]);
    expect(told()).toBe(said);
    expect(names()).toEqual(['a.png']);
    expect(button()?.hasAttribute('aria-disabled')).toBe(false);
    submit();
    expect(sent).toHaveLength(2);
  });

  it('opens the disclosure that hides a file over the limit', () => {
    start(render(view({ state: 'COMPLETE', required: [], received: [{ ...photos, replaceable: true, room: 0, replacing: false }] })));
    pick([file('grande.png', LIMIT + 1)], 'r.photos');
    submit();
    expect(window.document.querySelector('details')?.hasAttribute('open')).toBe(true);
  });

  it('keeps nothing in the browser and asks nobody else', () => {
    expect(FIELD_REQUEST_SCRIPT).not.toMatch(/https?:|localStorage|sessionStorage|cookie|indexedDB|fetch\(|sendBeacon|innerHTML|eval/);
  });
});
