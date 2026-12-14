import { describe, expect, it } from 'vitest';
import { FIELD_REQUEST_PATH, withoutFieldRequestLinks } from '../field-request-link.js';

const TOKEN = `eyJhbGciOiJIUzI1NiIsImtpZCI6ImsxIn0.${'eyJ0aWQiOiIw'.repeat(12)}.${'Ab-_9'.repeat(8)}xyz`;
const URL = `https://api.desk.example.com${FIELD_REQUEST_PATH}${TOKEN}`;
const text = (value: string): string => withoutFieldRequestLinks(value, 'text');
const html = (value: string): string => withoutFieldRequestLinks(value, 'html');

/** ADR-0145 §5: what a customer quotes when they answer the e-mail that carried a link never keeps a link that works. */
describe('the links of field requests in an inbound e-mail', () => {
  it.each([
    ['in a sentence', `Complétalos aquí: ${URL}. También puedes responder.`, 'Complétalos aquí: . También puedes responder.'],
    ['quoted', `> Hola\n> Complétalos aquí: ${URL}\n> Gracias`, '> Hola\n> Complétalos aquí: \n> Gracias'],
    ['between angle brackets', `aquí <${URL}> o responde`, 'aquí  o responde'],
    ['glued to a word', `aquí:${URL}, gracias`, 'aquí:, gracias'],
    ['after sending the page', `${URL}?saved=1 listo`, ' listo'],
    ['with no scheme', URL.replace('https://', ''), ''],
    ['in capitals', URL.replace('https://api.desk', 'HTTPS://API.Desk'), ''],
    ['of an API with a path of its own', `https://desk.example.com/api${FIELD_REQUEST_PATH}${TOKEN}`, ''],
    ['twice', `${URL} y ${URL}`, ' y '],
  ])('removes one %s', (_, given, expected) => {
    expect(text(given)).toBe(expected);
  });

  it.each([
    ['Outlook Safe Links', `https://eur03.safelinks.protection.outlook.com/?url=${encodeURIComponent(URL)}&data=05%7C02&reserved=0`],
    ['one encoded twice', `https://click.example.com/r?u=${encodeURIComponent(encodeURIComponent(URL))}`],
    ['Google', `https://www.google.com/url?q=${URL}&source=gmail&ust=1`],
    ['Proofpoint v3', `https://urldefense.com/v3/__${URL}__;!!abc$`],
    ['Proofpoint v2', `https://urldefense.proofpoint.com/v2/url?u=${URL.replaceAll('-', '-2D').replaceAll('_', '-5F').replaceAll('/', '_').replaceAll(':', '-3A')}&d=DwM`],
  ])('removes the whole address of a security product that wraps it: %s', (_, wrapped) => {
    expect(text(`Ver ${wrapped} aquí`)).toBe('Ver  aquí');
    expect(html(`<a href="${wrapped.replaceAll('&', '&amp;')}">aquí</a>`)).toBe('<a href="">aquí</a>');
  });

  it('removes a token its mail program broke over several quoted lines, and nothing after it', () => {
    const broken = `> ${URL.slice(0, 70)}\n> ${URL.slice(70, 146)}\n> ${URL.slice(146, 220)}\n> ${URL.slice(220)}\n> Gracias`;
    const left = text(broken);
    expect(left).not.toContain('eyJ');
    expect(left).toContain('> Gracias');
    expect(text(`${URL}\nGracias`)).toBe('\nGracias'); // a whole token takes nothing of the next line
  });

  // A program that breaks long words cuts anywhere: also in the path, before there is any token to recognize.
  it.each(['desk.example.com', 'desk-api.example.com', 'tasuke-api.production.desk.example.com'])('removes one of %s wherever a program broke it, at any width, and nothing around it', (host) => {
    const written = `Complétalos aquí: https://${host}${FIELD_REQUEST_PATH}${TOKEN} gracias`;
    for (const prefix of ['', '> ', '>> ']) {
      for (let width = 30; width <= 100; width += 1) {
        const lines = written.match(new RegExp(`.{1,${String(width)}}`, 'g')) ?? [];
        const left = text(['Hola,', ...lines, 'Adiós'].map((line) => `${prefix}${line}`).join(width % 2 === 0 ? '\n' : '\r\n'));
        const words = left.replace(/[>\r\n]/g, '').replace(/ /g, '');
        expect([prefix, width, words]).toEqual([prefix, width, 'Hola,Complétalosaquí:graciasAdiós']);
      }
    }
  });

  it('keeps the address of the customer in the line before, and the line after', () => {
    expect(text(`Mira https://a.example.org/x\n${URL}\nhttps://b.example.org/y`)).toBe('Mira https://a.example.org/x\n\nhttps://b.example.org/y');
    expect(text(`<${URL.slice(0, 75)}\r\n${URL.slice(75, 150)}\r\n${URL.slice(150)}>\r\nGracias`)).toBe('\r\nGracias');
  });

  it('removes the rest of the line of one that was cut short, which opens nothing', () => {
    expect(text(`Ver https://api.desk.example.com${FIELD_REQUEST_PATH}eyJhbGci…\nGracias`)).toBe('Ver \nGracias');
  });

  it('removes it from the HTML, in its attributes and in the text Gmail breaks with <wbr>', () => {
    const shown = URL.replace('desk.', 'desk.<wbr>').replace('field-requests/', 'field-<wbr/>requests/').replace(TOKEN.slice(0, 20), `${TOKEN.slice(0, 20)}<wbr>`);
    const given = `<p>Complétalos <a href="${URL}" data-saferedirecturl='https://www.google.com/url?q=${URL}&amp;source=gmail'>${shown}</a>.</p><p>Gracias</p>`;
    expect(html(given)).toBe(`<p>Complétalos <a href="" data-saferedirecturl=''></a>.</p><p>Gracias</p>`);
    expect(html(`<a href="${URL.replaceAll('/', '&#x2F;')}">x</a>`)).toBe('<a href="">x</a>');
    expect(html(`<a href="${URL.replaceAll('/', '&sol;')}">x</a>`)).toBe('<a href="">x</a>');
    expect(html(`<b>a</b>${URL.replace('https', 'ht<wbr>tps')}<b>b</b>`)).toBe('<b>a</b><b>b</b>');
    expect(html(`<a href=${URL}>x</a>`)).toBe('<a href=>x</a>');
  });

  it.each([
    'Visita https://api.desk.example.com/v1/public/satisfaction-surveys/abc y responde <wbr> 100% seguro %2F',
    'El documento field-requests está en https://docs.example.com/field-requests/guia',
    '',
  ])('leaves any other text exactly as it is: %s', (given) => {
    expect(text(given)).toBe(given);
    expect(html(given)).toBe(given);
  });

  it('removes a link that works after others cut short, written with nothing but the characters of a token', () => {
    expect(text(`Ver\n_v1_public_field-requests_abc\n_v1_public_field-requests_abc\n${URL} Gracias`)).not.toContain(TOKEN.slice(0, 20));
    expect(text(`_v1_public_field-requests_abc_v1_public_field-requests_${TOKEN} Gracias`)).toBe(' Gracias');
  });

  it('stays fast on a text made to be slow', () => {
    const started = performance.now();
    for (const piece of ['https://', '<', '%25', '<wbr>', '.', '\n', '\n> ', 'https://a\n', '%25252f', `${FIELD_REQUEST_PATH}`, `${FIELD_REQUEST_PATH}\n`, `https://a${FIELD_REQUEST_PATH}a.b.\n`, `${FIELD_REQUEST_PATH}a\n`, '&#x2F;', '_v1_public_field-requests_\n', '_v1_public_field-requests_a.\n']) {
      const long = piece.repeat(Math.ceil(1_000_000 / piece.length));
      text(long);
      html(long);
    }
    expect(performance.now() - started).toBeLessThan(5000);
  });
});
