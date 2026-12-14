import { describe, expect, it } from 'vitest';
import { DEFAULT_ATTACHMENT_TYPES } from '../../../domain/attachment-type.js';
import type { CustomFieldDefinition } from '../../../domain/ticket-custom-fields.js';
import type { FieldRequestPageField, FieldRequestPageView } from '../../../application/get-field-request-page.js';
import { renderFieldRequestPage } from '../field-request-page.js';

const field = (key: string, definition: Partial<CustomFieldDefinition> = {}, extra: Partial<FieldRequestPageField> = {}): FieldRequestPageField =>
  ({ key, definition: { label: `Campo ${key}`, help: null, type: 'TEXT', options: [], ...definition }, problem: null, typed: [], ...extra });
const view = (override: Partial<FieldRequestPageView> = {}): FieldRequestPageView =>
  ({ state: 'FORM', locale: 'es', productName: 'iBuilder', ticketNumber: 'IBU-1042', required: [field('invoice')], optional: [], saved: false, ...override });
const render = (shown: FieldRequestPageView, options: { readonly partlySaved?: boolean; readonly unreadable?: boolean } = {}): string =>
  renderFieldRequestPage(shown, { action: '/v1/public/field-requests/t.o.k', allowedTypes: DEFAULT_ATTACHMENT_TYPES, maxFileBytes: 10 * 1024 * 1024, ...options });
const textOf = (html: string): string => html.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

/** ADR-0145 §6: the page is plain HTML with no script. */
describe('the page of a field request', () => {
  it('names the product and the ticket, and sends the form to its own address, files included', () => {
    const html = render(view());
    expect(textOf(html)).toContain('iBuilder');
    expect(textOf(html)).toContain('Ticket IBU-1042');
    expect(html).toContain('<html lang="es">');
    expect(html).toContain('<form method="post" action="/v1/public/field-requests/t.o.k" enctype="multipart/form-data"');
    expect(html).not.toContain('<script');
  });

  it('marks each required field and puts the optional ones last, under their own title', () => {
    const text = textOf(render(view({ required: [field('a'), field('b')], optional: [field('c')] })));
    expect(text.match(/Obligatorio/g)).toHaveLength(2);
    const title = text.indexOf('Opcional: si los tienes, nos ayudan a avanzar');
    expect(text.indexOf('Campo b')).toBeLessThan(title);
    expect(title).toBeLessThan(text.indexOf('Campo c'));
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
    ['UNAVAILABLE', false, 'Este enlace ya no está disponible.', false],
  ] as const)('in %s (saved: %s) says «%s»', (state, saved, message, hasForm) => {
    const html = render(view({ state, saved, required: state === 'FORM' ? [field('a')] : [], optional: state === 'ENOUGH' ? [field('b')] : [] }));
    expect(textOf(html)).toContain(message);
    expect(html.includes('<form')).toBe(hasForm);
  });

  it('asks to send again what could not be read', () => {
    expect(textOf(render(view(), { unreadable: true }))).toContain('No pudimos leer lo que enviaste. Inténtalo de nuevo.');
  });

  it('speaks English to who asks for it', () => {
    const text = textOf(render(view({ locale: 'en', optional: [field('b')] })));
    expect(text).toContain('Required');
    expect(text).toContain('Optional: if you have them, they help us move forward');
    expect(text).not.toContain('Obligatorio');
  });
});
