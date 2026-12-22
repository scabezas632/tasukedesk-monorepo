import { describe, expect, it } from 'vitest';
import { contrastRatio, parseHexColor } from '../../../../shared/kernel/color-contrast.js';
import type { HexColor } from '../../../../shared/kernel/color-contrast.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../../shared/kernel/public-page-appearance.js';
import type { PublicPageAppearance } from '../../../../shared/kernel/public-page-appearance.js';
import { DEFAULT_ATTACHMENT_TYPES } from '../../../domain/attachment-type.js';
import type { CustomFieldDefinition } from '../../../domain/ticket-custom-fields.js';
import type { FieldRequestPageField, FieldRequestPageReceivedField, FieldRequestPageView } from '../../../application/get-field-request-page.js';
import { renderFieldRequestPage } from '../field-request-page.js';
import { FIELD_REQUEST_SCRIPT } from '../field-request-page.script.js';

const field = (key: string, definition: Partial<CustomFieldDefinition> = {}, extra: Partial<FieldRequestPageField> = {}): FieldRequestPageField =>
  ({ key, definition: { label: `Campo ${key}`, help: null, type: 'TEXT', options: [], ...definition }, problem: null, typed: [], ...extra });
const view = (override: Partial<FieldRequestPageView> = {}): FieldRequestPageView =>
  ({ state: 'FORM', locale: 'es', productName: 'iBuilder', ticketNumber: 'IBU-1042', appearance: { ...DEFAULT_PUBLIC_PAGE_APPEARANCE, timeZone: 'America/Santiago' }, required: [field('invoice')], optional: [], received: [], saved: false, expiresAt: new Date('2027-01-05T17:32:00.000Z'), ...override });
const received = (key: string, definition: Partial<CustomFieldDefinition> = {}, extra: Partial<FieldRequestPageReceivedField> = {}): FieldRequestPageReceivedField =>
  ({ ...field(key, definition), replaceable: true, room: 0, replacing: false, ...extra });
const render = (shown: FieldRequestPageView, options: { readonly partlySaved?: boolean; readonly unreadable?: boolean } = {}): string =>
  renderFieldRequestPage(shown, { action: '/v1/public/field-requests/t.o.k', allowedTypes: DEFAULT_ATTACHMENT_TYPES, maxFileBytes: 10 * 1024 * 1024, ...options });
const textOf = (html: string): string => html.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const hex = (value: string): HexColor => parseHexColor(value).unwrap();
const { light, dark } = DEFAULT_PUBLIC_PAGE_APPEARANCE.colors;
const look = (override: Partial<PublicPageAppearance>): FieldRequestPageView => view({ appearance: { ...DEFAULT_PUBLIC_PAGE_APPEARANCE, ...override } });
/** The colours the page declares, by name: those of the light theme, or of the block only a dark system reads. */
const paletteOf = (html: string, scheme: 'first' | 'dark' = 'first'): Record<string, string> => {
  const block = (scheme === 'dark' ? /prefers-color-scheme: dark\) \{\s*:root \{([^}]*)\}/ : /:root \{([^}]*)\}/).exec(html)?.[1] ?? '';
  return Object.fromEntries([...block.matchAll(/--([\w-]+): (#[0-9a-f]{6})/g)].map(([, name = '', value = '']) => [name, value] as const));
};

/** ADR-0145 §6: the page is plain HTML that works with no script. */
describe('the page of a field request', () => {
  it('names the product and the ticket, and sends the form to its own address, files included', () => {
    const html = render(view());
    expect(textOf(html)).toContain('iBuilder');
    expect(textOf(html)).toContain('Ticket IBU-1042');
    expect(html).toContain('<html lang="es">');
    expect(html).toContain('<form method="post" action="/v1/public/field-requests/t.o.k" enctype="multipart/form-data"');
    expect(html).not.toContain('<script');
  });

  it('puts the required fields under their title, without a mark on each, and the optional ones last, under theirs (ADR-0163 §8)', () => {
    const text = textOf(render(view({ required: [field('a'), field('b')], optional: [field('c')] })));
    const places = ['Datos necesarios', 'Campo a', 'Campo b', 'Opcional: si los tienes, nos ayudan a avanzar', 'Campo c'].map((words) => text.indexOf(words));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(text).not.toMatch(/obligatorio/i);
    expect(textOf(render(view({ state: 'ENOUGH', required: [], optional: [field('c')] })))).not.toContain('Datos necesarios');
  });

  it('still announces each required field as required to a screen reader, in words where its control cannot say it', () => {
    const options = [{ value: 'a', label: 'A' }];
    const required = [field('t'), field('s', { type: 'SELECT', options }), field('c', { type: 'CHECKBOX' }), field('m', { type: 'MULTI_SELECT', options }), field('f', { type: 'FILE' })];
    const html = render(view({ required }));
    for (const control of ['<input type="text" id="t"', '<select id="s"']) expect(html).toMatch(new RegExp(`${control}[^>]* aria-required="true"`));
    expect(html).toMatch(/<fieldset class="field" role="radiogroup" aria-required="true">/);
    for (const key of ['m', 'f']) expect(html).toContain(`Campo ${key}<span class="unseen"> (obligatorio)</span>`);
    expect(html.match(/\(obligatorio\)/g)).toHaveLength(2);
    expect(render(view({ required: [], optional: required }))).not.toMatch(/obligatorio|aria-required/);
  });

  it('never stops the browser from sending a part of it: required is said, not enforced', () => {
    const html = render(view({ required: [field('a'), field('k', { type: 'SELECT', options: [{ value: 'x', label: 'X' }] })] }));
    expect(html).not.toMatch(/<(input|select)[^>]*\srequired[\s>]/);
    expect(html).toContain('aria-required="true"');
  });

  it('draws each type with a control that needs no script, named by its key', () => {
    const options = [{ value: 'a', label: 'Opción A' }, { value: 'b', label: 'Opción B' }];
    const html = render(view({ required: [field('t'), field('n', { type: 'NUMBER' }), field('d', { type: 'DATE' }), field('c', { type: 'CHECKBOX' }), field('s', { type: 'SELECT', options }), field('m', { type: 'MULTI_SELECT', options }), field('f', { type: 'FILE', maxFiles: 3, accepts: ['IMAGE', 'PDF'] })] }));
    expect(html).toMatch(/<input type="text"[^>]*name="f\.t"[^>]*maxlength="500"/);
    expect(html).toMatch(/<input type="text"[^>]*name="f\.n"[^>]*inputmode="decimal"/);
    expect(html).toMatch(/<input type="date"[^>]*name="f\.d"/);
    expect(html.match(/<input type="radio" name="f\.c" value="(true|false)"/g)).toHaveLength(2); // «No» is an answer, a blank is not
    expect(html).toMatch(/<select[^>]*name="f\.s"[^>]*><option value="">Elige una opción<\/option><option value="a">Opción A<\/option>/);
    expect(html.match(/<input type="checkbox" name="f\.m" value="[ab]"/g)).toHaveLength(2);
    expect(html).toMatch(/<input type="file"[^>]*name="f\.f"[^>]*multiple/);
    expect(textOf(html)).toContain('Hasta 3 archivos, de 10 MB cada uno. Tipos: imágenes, PDF.');
    const accept = /accept="([^"]*)"/.exec(html)?.[1]?.split(',') ?? [];
    expect(accept).toEqual(expect.arrayContaining(['.png', '.jpg', '.jpeg', '.pdf']));
    expect(accept).not.toContain('.docx');
  });

  it('takes one file only where the field admits one', () => {
    const html = render(view({ required: [field('f', { type: 'FILE' })] }));
    expect(html).not.toContain(' multiple');
    expect(textOf(html)).toContain('Un archivo, de hasta 10 MB.');
  });

  it('escapes every text an admin or the customer wrote', () => {
    const evil = `"><img src=x onerror=alert(1)>'`;
    const html = render(view({
      productName: evil, ticketNumber: evil,
      required: [field('a', { label: evil, help: evil }, { problem: 'TOO_LONG', typed: [evil] }), field('s', { label: evil, type: 'SELECT', options: [{ value: evil, label: evil }] }), field('m', { type: 'MULTI_SELECT', options: [{ value: evil, label: evil }] })],
    }));
    expect(html).not.toContain('<img');
    expect(html).not.toContain(evil);
  });

  it('says what is wrong next to each field, ties it to the control and keeps what was typed', () => {
    const html = render(view({ required: [field('n', { type: 'NUMBER' }, { problem: 'TYPE', typed: ['mucho'] })] }));
    expect(textOf(html)).toContain('Revisa los campos marcados.');
    expect(textOf(html)).not.toContain('Necesitamos estos datos para avanzar.'); // one message at a time
    expect(textOf(html)).toContain('Escribe un número, sin separador de miles.');
    expect(html).toMatch(/<input[^>]*value="mucho"/);
    expect(html).toMatch(/<input[^>]*aria-invalid="true"[^>]*aria-describedby="[^"]*n-problem[^"]*"/);
    expect(html).toContain('id="n-problem"');
  });

  it('says the rest was saved when a part of the answers was not', () => {
    const refused = view({ required: [field('a', {}, { problem: 'REQUIRED' })] });
    expect(textOf(render(refused, { partlySaved: true }))).toContain('Guardamos lo demás. Revisa los campos marcados.');
    expect(textOf(render(refused))).not.toContain('Guardamos lo demás');
  });

  it('keeps the chosen options of a refused field', () => {
    const options = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }];
    const html = render(view({ required: [field('s', { type: 'SELECT', options }, { problem: 'NOT_AN_OPTION', typed: ['b'] }), field('m', { type: 'MULTI_SELECT', options }, { problem: 'NOT_AN_OPTION', typed: ['a'] }), field('c', { type: 'CHECKBOX' }, { problem: 'TYPE', typed: ['false'] })] }));
    expect(html).toContain('<option value="b" selected>');
    expect(html).toContain('name="f.m" value="a" checked');
    expect(html).toContain('name="f.c" value="false" checked');
  });

  it.each([
    ['FORM', true, 'Guardamos lo que enviaste. Todavía faltan estos datos.', true],
    ['ENOUGH', false, 'Ya tenemos lo necesario.', true],
    ['ENOUGH', true, 'Gracias, ya tenemos lo necesario.', true],
    ['COMPLETE', false, 'Ya tenemos todos los datos.', false],
    ['COMPLETE', true, 'Gracias, ya tenemos todos los datos.', false],
    ['UNAVAILABLE', false, 'Si todavía necesitas enviarnos algo, responde al correo que recibiste.', false],
  ] as const)('in %s (saved: %s) says «%s»', (state, saved, message, hasForm) => {
    const html = render(view({ state, saved, required: state === 'FORM' ? [field('a')] : [], optional: state === 'ENOUGH' ? [field('b')] : [] }));
    expect(textOf(html)).toContain(message);
    expect(html.includes('<form')).toBe(hasForm);
  });

  const titlesOf = (html: string): string[] => [...html.matchAll(/<(title|h1)>([^<]*)</g)].map(([, , title]) => title ?? '');

  it('is titled as not available, and says what to do instead, when the link stopped working', () => {
    const gone = view({ state: 'UNAVAILABLE', productName: '', ticketNumber: null, required: [] });
    expect(titlesOf(render(gone))).toEqual(['Este enlace ya no está disponible', 'Este enlace ya no está disponible']);
    expect(titlesOf(render({ ...gone, locale: 'en' }))).toEqual(['This link is no longer available', 'This link is no longer available']);
    expect(textOf(render({ ...gone, locale: 'en' }))).toContain('If you still need to send us something, reply to the e-mail you received.');
  });

  it('is titled as done once nothing is left to complete, and only then', () => {
    expect(titlesOf(render(view({ state: 'COMPLETE', required: [] })))).toEqual(['Solicitud completa', 'Solicitud completa']);
    expect(titlesOf(render(view({ state: 'COMPLETE', required: [], locale: 'en' })))).toEqual(['Request complete', 'Request complete']);
    expect(titlesOf(render(view({ state: 'ENOUGH', required: [], optional: [field('b')] })))).toEqual(['Completa tu solicitud', 'Completa tu solicitud']);
  });

  it('is titled and introduced with the texts of the product, escaped (ADR-0163 §5)', () => {
    const { es, en } = DEFAULT_PUBLIC_PAGE_APPEARANCE.texts;
    const html = render(look({ texts: { es: { ...es, formTitle: 'Tus <b>datos</b>', formIntro: 'Los pide <i>Finanzas</i>.' }, en } }));
    expect(html).toContain('<h1>Tus &lt;b&gt;datos&lt;/b&gt;</h1>');
    expect(html).toContain('<title>Tus &lt;b&gt;datos&lt;/b&gt;</title>');
    expect(html).toContain('Los pide &lt;i&gt;Finanzas&lt;/i&gt;.');
  });

  it('says until when it can be completed while there is something to complete, in the zone of the product', () => {
    const until = 'Tienes hasta el 5 de enero a las 14:32, o hasta que se resuelva tu ticket.';
    for (const shown of [view(), view({ saved: true }), view({ required: [field('a', {}, { problem: 'REQUIRED' })] }), view({ state: 'ENOUGH', saved: true, required: [], optional: [field('b')] })]) expect(textOf(render(shown))).toContain(until);
    expect(textOf(render(view({ locale: 'en' })))).toContain('You have until January 5 at 2:32 PM, or until your ticket is resolved.');
    expect(textOf(render(view({ state: 'COMPLETE', required: [] })))).not.toContain('Tienes hasta');
    expect(textOf(render(view({ state: 'UNAVAILABLE', productName: '', required: [], expiresAt: null })))).not.toContain('Tienes hasta');
  });

  describe('a refused answer is easy to find', () => {
    const options = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }];
    const refused = render(view({
      required: [field('n', { type: 'NUMBER' }, { problem: 'TYPE', typed: ['mucho'] }), field('ok'), field('f', { type: 'FILE' }, { problem: 'FILE_TYPE' })],
      optional: [field('m', { type: 'MULTI_SELECT', options }, { problem: 'NOT_AN_OPTION' }), field('c', { type: 'CHECKBOX' }, { problem: 'TYPE' })],
    }));
    const alert = /<div class="message alert"[\s\S]*?<\/div>/.exec(refused)?.[0] ?? '';

    it('names each one at the top, in the order of the page, with a link to its control', () => {
      const links = [...alert.matchAll(/<a href="#([^"]+)">([^<]+)<\/a>/g)].map(([, to, name]) => [to, name]);
      expect(links).toEqual([['n', 'Campo n'], ['f', 'Campo f'], ['m', 'Campo m'], ['c', 'Campo c']]);
      for (const [to] of links) expect(refused).toMatch(new RegExp(`<(input|select)[^>]* id="${String(to)}"`));
    });

    it('starts there, without a script', () => {
      expect(alert).toMatch(/^<div class="message alert" role="alert" tabindex="-1" autofocus>/);
      expect(render(view())).not.toContain('autofocus');
    });

    it('escapes the names it lists', () => {
      expect(render(view({ required: [field('a', { label: '<b>x</b>' }, { problem: 'REQUIRED' })] }))).not.toContain('<b>x</b>');
    });

    it('lists nothing when what came could not be read', () => {
      const unreadable = render(view(), { unreadable: true });
      expect(unreadable).toContain('role="alert" tabindex="-1" autofocus');
      expect(unreadable).not.toContain('href="#');
    });
  });

  it('says it may be completed in parts, when there is more than one field and nothing was sent yet', () => {
    const inParts = 'Puedes enviar lo que tengas ahora y volver con este mismo enlace por el resto.';
    expect(textOf(render(view({ optional: [field('b')] })))).toContain(`Necesitamos estos datos para avanzar. ${inParts}`);
    expect(textOf(render(view()))).not.toContain(inParts);
    expect(textOf(render(view({ optional: [field('b')], saved: true })))).not.toContain(inParts);
  });

  it('warns beside the button that files take their time, only where one may be sent', () => {
    const slow = 'Si adjuntas archivos, el envío puede tardar unos minutos. No cierres esta página hasta que termine.';
    const html = render(view({ optional: [field('f', { type: 'FILE' })] }));
    expect(textOf(html)).toContain(slow);
    expect(html).toMatch(/<p class="help" id="send-help">[^<]+<\/p>\s*<p><button type="submit" aria-describedby="send-help">/);
    expect(textOf(render(view()))).not.toContain(slow);
  });

  it('asks to send again what could not be read only where something can be sent', () => {
    const unreadable = (shown: FieldRequestPageView) => renderFieldRequestPage(shown, { action: './t', allowedTypes: DEFAULT_ATTACHMENT_TYPES, maxFileBytes: 1024, unreadable: true });
    const nothingLeft = unreadable(view({ state: 'COMPLETE', required: [] }));
    expect(nothingLeft).not.toContain('role="alert"');
    expect(nothingLeft).toContain('class="finish"');
    expect(unreadable(view({ state: 'COMPLETE', required: [], received: [received('f', { type: 'FILE' })] }))).toContain('role="alert"');
  });

  it('carries its script only where files may be sent, with its words escaped, never in the script itself (ADR-0163 §9)', () => {
    const html = render(view({ optional: [field('f', { type: 'FILE' })] }));
    expect(html).toContain(`>${FIELD_REQUEST_SCRIPT}</script>`);
    const settings = /<script data-settings="([^"]*)">/.exec(html)?.[1]?.replaceAll('&quot;', '"') ?? '';
    expect(JSON.parse(settings)).toMatchObject({ maxFileBytes: 10 * 1024 * 1024, remove: 'Quitar', tooLarge: 'Supera el máximo de 10 MB.' });
    expect(render(view({ state: 'COMPLETE', required: [], received: [received('f', { type: 'FILE' })] }))).toContain('<script');
    for (const without of [view(), view({ state: 'COMPLETE', required: [] }), view({ state: 'UNAVAILABLE', required: [] })]) expect(render(without)).not.toContain('<script');
  });

  it('thanks as a success, and says the page may be closed once nothing is left', () => {
    const done = render(view({ state: 'COMPLETE', saved: true, required: [] }));
    expect(textOf(done)).toContain('Gracias, ya tenemos todos los datos. Ya puedes cerrar esta página.');
    expect(done).toMatch(/<div class="finish"><svg class="tick"[^>]*aria-hidden="true"/); // as the survey (ADR-0163 §6)
    const enough = render(view({ state: 'ENOUGH', saved: true, required: [], optional: [field('b')] }));
    expect(enough).toContain('class="message done"');
    expect(textOf(enough)).not.toContain('Ya puedes cerrar esta página.');
    for (const other of [view(), view({ saved: true }), view({ state: 'UNAVAILABLE', required: [] })]) expect(render(other)).not.toContain('class="message done"');
  });

  it('lets an optional yes or no go back to unanswered, which it starts as', () => {
    const answers = (html: string): string[] => [...html.matchAll(/<input type="radio" name="f\.c" value="([^"]*)"( checked)?/g)].map(([, value, checked]) => `${value ?? ''}${checked ?? ''}`);
    const optional = (extra: Partial<FieldRequestPageField> = {}) => render(view({ optional: [field('c', { type: 'CHECKBOX' }, extra)] }));
    expect(answers(optional())).toEqual(['true', 'false', ' checked']);
    expect(textOf(optional())).toContain('Sin responder');
    expect(answers(optional({ problem: 'TYPE', typed: ['false'] }))).toEqual(['true', 'false checked', '']);
    expect(answers(render(view({ required: [field('c', { type: 'CHECKBOX' })] })))).toEqual(['true', 'false']);
  });

  describe('its look is the one of the public pages of the product', () => {
    const LIGHT_LOGO = 'https://desk.example.com/v1/widget/logos/p/light';
    const DARK_LOGO = 'https://desk.example.com/v1/widget/logos/p/dark';

    it('takes its colours and its radius', () => {
      const html = render(look({ radius: 3, colors: { light: { ...light, accent: hex('#0f766e'), accentInk: hex('#fefefe'), headerBackground: hex('#134e4a'), headerInk: hex('#f0fdfa'), edge: hex('#556677') }, dark } }));
      expect(paletteOf(html)).toMatchObject({ accent: '#0f766e', 'accent-ink': '#fefefe', header: '#134e4a', 'header-ink': '#f0fdfa', edge: '#556677', ink: light.ink, surface: light.surface });
      expect(html).toContain('--radius: 3px');
    });

    it('follows its theme: light, dark, or what the system of the customer says', () => {
      const [inLight, inDark, inBoth] = (['light', 'dark', 'auto'] as const).map((theme) => render(look({ theme }))) as [string, string, string];
      expect([inLight, inDark].some((html) => html.includes('prefers-color-scheme'))).toBe(false);
      expect(paletteOf(inLight)['surface']).toBe(light.surface);
      expect(paletteOf(inDark)['surface']).toBe(dark.surface);
      expect(paletteOf(inBoth)['surface']).toBe(light.surface);
      expect(paletteOf(inBoth, 'dark')['surface']).toBe(dark.surface);
      expect([inLight, inDark, inBoth].map((html) => /color-scheme: ([a-z ]+);/.exec(html)?.[1])).toEqual(['light', 'dark', 'light dark']);
    });

    it('shows its logo beside its name, the one of the theme, on the colour of the header it was made for', () => {
      const logo = { light: LIGHT_LOGO, dark: DARK_LOGO };
      expect(render(look({ logo }))).toMatch(new RegExp(`<header>\\s*<img [^>]*src="${LIGHT_LOGO}"[^>]*alt=""[^>]*>\\s*<span>iBuilder</span>`));
      expect(render(look({ logo, theme: 'dark' }))).toContain(`src="${DARK_LOGO}"`);
      const both = render(look({ logo, theme: 'auto' }));
      expect(both).toContain(`<source media="(prefers-color-scheme: dark)" srcset="${DARK_LOGO}">`);
      expect(both).toContain(`src="${LIGHT_LOGO}"`);
      expect(render(look({ logo }))).toMatch(/header \{[^}]*background: var\(--header\)/);
    });

    it.each([['light', null, DARK_LOGO, DARK_LOGO], ['auto', null, DARK_LOGO, DARK_LOGO], ['dark', LIGHT_LOGO, null, LIGHT_LOGO], ['auto', LIGHT_LOGO, LIGHT_LOGO, LIGHT_LOGO]] as const)('uses the one logo there is in a %s theme, as the widget does (light %s, dark %s)', (theme, onLight, onDark, shown) => {
      const html = render(look({ theme, logo: { light: onLight, dark: onDark } }));
      expect(html).toContain(`<img src="${shown}" alt="">`);
      expect(html).not.toContain('<source');
    });

    it('shows only the name of a product without a logo, and no header when there is no product to name', () => {
      expect(render(view())).toMatch(/<header>\s*<span>iBuilder<\/span>\s*<\/header>/);
      expect(render(view({ state: 'UNAVAILABLE', productName: '', ticketNumber: null, required: [] }))).not.toContain('<header>');
    });

    it('escapes the address of the logo', () => {
      const html = render(look({ theme: 'auto', logo: { light: '"><script>1</script>', dark: '"><script>2</script>' } }));
      expect(html).not.toContain('<script>');
    });

    it.each([
      ['a surface as dark as its ink is light', { surface: hex('#14110f'), ink: hex('#fafaf9') }],
      ['a pale accent', { accent: hex('#fde68a'), accentInk: hex('#1c1917') }],
      ['a grey surface', { surface: hex('#9ca3af'), ink: hex('#000000') }],
    ])('keeps what it derives readable over %s', (_, colors) => {
      const palette = paletteOf(render(look({ colors: { light: { ...light, ...colors }, dark } })));
      const on = (foreground: string, background: string): number => contrastRatio(hex(palette[foreground] ?? ''), hex(palette[background] ?? ''));
      for (const [foreground, background] of [['soft', 'surface'], ['link', 'surface'], ['problem', 'surface'], ['done', 'surface'], ['mark', 'tint']] as const) {
        expect([foreground, background, on(foreground, background) >= 4.5]).toEqual([foreground, background, true]);
      }
    });
  });

  describe('what the ticket already has and the link may still change (ADR-0163 §8)', () => {
    const PHOTOS: Partial<CustomFieldDefinition> = { type: 'FILE', maxFiles: 5, accepts: ['IMAGE'] };
    const complete = (fields: readonly FieldRequestPageReceivedField[], extra: Partial<FieldRequestPageView> = {}) => render(view({ state: 'COMPLETE', required: [], received: fields, ...extra }));
    const disclosure = (html: string): string => /<details[\s\S]*?<\/details>/.exec(html)?.[0] ?? '';

    it('says it was received and opens an empty control to replace it, with HTML alone', () => {
      const html = render(view({ received: [received('kind', { label: 'Tipo', type: 'SELECT', options: [{ value: 'a', label: 'A' }] })] }));
      expect(textOf(html)).toMatch(/Tipo\s+Ya lo recibimos\s+Reemplazar/);
      expect(disclosure(html)).toMatch(/^<details><summary>Reemplazar<span class="unseen">: Tipo<\/span><\/summary>/);
      expect(disclosure(html)).toMatch(/<select id="r\.kind" name="r\.kind"[^>]*><option value="">/);
      expect(disclosure(html)).not.toContain('selected');
      expect(textOf(disclosure(html))).toContain('Si no respondes, no cambia nada.');
      expect(html).not.toMatch(/name="f\.kind"|<script/);
      expect(html.indexOf('<details')).toBeLessThan(html.indexOf('<button type="submit"'));
    });

    it('starts a yes or no as it is, never as an answer', () => {
      const html = disclosure(complete([received('urgent', { type: 'CHECKBOX' })]));
      expect([...html.matchAll(/name="r\.urgent" value="([^"]*)"( checked)?/g)].map(([, value = '', checked = '']) => `${value}${checked}`)).toEqual(['true', 'false', ' checked']);
      expect(textOf(html)).toContain('Dejar como está');
    });

    it('takes more files in a field with room, saying how many, and all others in the place of the ones it has', () => {
      const html = complete([received('photos', { label: 'Fotos', ...PHOTOS }, { room: 2 })]);
      expect(html).toMatch(/<input type="file" id="photos" name="f\.photos" multiple accept="[^"]*\.png[^"]*"/);
      expect(textOf(html)).toContain('Puedes agregar hasta 2 archivos más, de 10 MB cada uno. Tipos: imágenes.');
      expect(disclosure(html)).toMatch(/<input type="file" id="r\.photos" name="r\.photos" multiple/);
      expect(textOf(disclosure(html))).toContain('Los archivos nuevos toman el lugar de todos los anteriores. Hasta 5 archivos, de 10 MB cada uno.');
      expect(textOf(complete([received('photos', PHOTOS, { room: 1 })]))).toContain('Puedes agregar un archivo más, de hasta 10 MB.');
      expect(complete([received('photos', PHOTOS, { room: 1 })])).not.toMatch(/name="f\.photos" multiple/);
    });

    it('offers no more files in a full field, and nothing to replace in one the customer did not fill', () => {
      expect(complete([received('photos', PHOTOS)])).not.toContain('name="f.photos"');
      const ofAgent = complete([received('photos', PHOTOS, { replaceable: false, room: 3 })]);
      expect(ofAgent).toContain('name="f.photos"');
      expect(ofAgent).not.toMatch(/<details|r\.photos|Ya lo recibimos/);
    });

    it('still ends in green, with what may still be done and until when', () => {
      const html = complete([received('invoice')], { saved: true });
      expect(html).toContain('<div class="finish">');
      expect(textOf(html)).toContain('Gracias, ya tenemos todos los datos. Ya puedes cerrar esta página.');
      expect(textOf(html)).toContain('Todavía puedes corregir lo que enviaste. Tienes hasta el 5 de enero a las 14:32, o hasta que se resuelva tu ticket.');
      expect(textOf(complete([received('photos', PHOTOS, { room: 1 })]))).toContain('Todavía puedes corregir lo que enviaste y agregar archivos. Tienes hasta');
      expect(textOf(complete([received('photos', PHOTOS, { replaceable: false, room: 1 })]))).toContain('Todavía puedes agregar archivos. Tienes hasta');
      expect(textOf(complete([received('invoice')], { locale: 'en' }))).toContain('You can still correct what you sent. You have until January 5 at 2:32 PM');
    });

    it('says the deadline once while something else is still asked for', () => {
      const text = textOf(render(view({ received: [received('kind')] })));
      expect(text.match(/Tienes hasta/g)).toHaveLength(1);
      expect(text).toContain('Todavía puedes corregir lo que enviaste.');
    });

    it('opens again the control of a refused answer, with what was typed, and leads to it', () => {
      const html = complete([received('amount', { label: 'Monto', type: 'NUMBER' }, { problem: 'TYPE', typed: ['mucho'], replacing: true })]);
      expect(html).toContain('<a href="#r.amount">Monto</a>');
      expect(html).toContain('<details open>');
      expect(html).toMatch(/<input type="text" id="r\.amount" name="r\.amount"[^>]*value="mucho"[^>]*aria-invalid="true"/);
      expect(html).not.toContain('class="finish"'); // what has to be corrected comes first, not a green mark
      expect(textOf(html)).toContain('Revisa los campos marcados.');
    });

    it('marks the files to add when they are what was refused', () => {
      const html = complete([received('photos', { label: 'Fotos', ...PHOTOS }, { room: 1, problem: 'TOO_MANY_FILES' })]);
      expect(html).toContain('<a href="#photos">Fotos</a>');
      expect(html).toMatch(/id="photos"[^>]*aria-invalid="true"/);
      expect(html).toContain('<details><summary>');
    });

    it.each([
      ['CHANGED', 'Este dato ya no se puede cambiar.'],
      ['FILES_FULL', 'Ya no admite más archivos.'],
    ] as const)('tells %s at the top, where there is no control left to correct', (problem, words) => {
      const gone = received('photos', { label: '<b>Fotos</b>', ...PHOTOS }, { replaceable: false, problem });
      const html = complete([gone]);
      expect(html).toContain(`<li><strong>&lt;b&gt;Fotos&lt;/b&gt;</strong><br>${words}</li>`);
      expect(html).not.toMatch(/<form|href="#/);
      expect(textOf(html)).toContain('No pudimos guardar esto:');
      expect(textOf(render(view({ state: 'COMPLETE', required: [], received: [gone] }), { partlySaved: true }))).toContain('Guardamos lo demás, menos esto:');
      expect(textOf(html)).not.toContain('Revisa los campos marcados');
    });

    it('sends to the e-mail who changed the files too many times', () => {
      const html = complete([received('photos', { label: 'Fotos', ...PHOTOS }, { replacing: true, problem: 'TOO_MANY_CHANGES' })]);
      expect(textOf(html)).toContain('Ya cambiaste los archivos muchas veces. Para enviarnos otros, responde al correo que recibiste.');
    });

    it('tells apart what has a control to correct and what does not, in one list', () => {
      const html = render(view({ required: [field('a', {}, { problem: 'REQUIRED' })], received: [received('b', {}, { replaceable: false, problem: 'CHANGED' })] }));
      expect(html).toContain('<li><a href="#a">Campo a</a></li><li><strong>Campo b</strong><br>Este dato ya no se puede cambiar.</li>');
      expect(textOf(html)).toContain('Revisa los campos marcados.');
    });
  });

  it('asks to send again what could not be read', () => {
    expect(textOf(render(view(), { unreadable: true }))).toContain('No pudimos leer lo que enviaste. Inténtalo de nuevo.');
  });

  it('speaks English to who asks for it', () => {
    const text = textOf(render(view({ locale: 'en', optional: [field('b')] })));
    expect(text).toContain('What we need');
    expect(text).toContain('Optional: if you have them, they help us move forward');
    expect(text).not.toContain('Datos necesarios');
  });
});
