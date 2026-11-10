import { domainToUnicode } from 'node:url';
import { describe, expect, it } from 'vitest';
import { linkedParts, outboundHref, redirectHref, redirectTargetOf, unicodeHostOf, webAddressOf } from '../outbound-links';

const PANEL = 'https://desk.example.test';
const links = (text: string): string[] => linkedParts(text, PANEL).flatMap((part) => (part.kind === 'link' ? [part.text] : []));

describe('a web address of a ticket (ADR-0108 §1)', () => {
  it.each(['https://example.com/guia?a=1#x', 'http://example.com', 'HTTPS://EXAMPLE.COM/A'])('accepts the absolute http or https address %s', (value) => {
    expect(webAddressOf(value)?.protocol).toMatch(/^https?:$/);
  });

  it.each([
    'javascript:alert(1)',
    'mailto:ana@example.com',
    'ftp://example.com/file',
    'data:text/html,hola',
    '//example.com/path',
    '/inbox',
    'example.com',
    'https://',
    'https:example.com',
    'https:/example.com',
    ' https://example.com',
    'https://exa mple.com',
    'https://example.com/\n',
    '',
  ])('refuses %j: another scheme, no scheme, no host or a space', (value) => {
    expect(webAddressOf(value)).toBeUndefined();
  });

  it('refuses what is not one text', () => {
    for (const value of [undefined, null, 7, ['https://example.com'], { href: 'https://example.com' }]) expect(webAddressOf(value)).toBeUndefined();
  });
});

describe('where a link of a ticket leads', () => {
  it('sends an address of another site through /redirect, with the whole address encoded in the query', () => {
    expect(redirectHref('https://example.com/a?b=1&c=2#x')).toBe('/redirect?url=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1%26c%3D2%23x');
    expect(outboundHref(new URL('https://example.com/a?b=1&c=2#x'), PANEL)).toBe('/redirect?url=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1%26c%3D2%23x');
  });

  it('keeps a link to a page of the panel itself direct', () => {
    expect(outboundHref(new URL(`${PANEL}/inbox/t-1?product=p1#escalations`), PANEL)).toBe(`${PANEL}/inbox/t-1?product=p1#escalations`);
  });

  it('treats another organization of a hosted panel, another port or the other scheme as another site', () => {
    for (const other of ['https://other.example.test/inbox', 'https://desk.example.test:8443/inbox', 'http://desk.example.test/inbox']) expect(outboundHref(new URL(other), PANEL)).toMatch(/^\/redirect\?url=/);
  });
});

describe('the bare addresses in a text (ADR-0108 §2)', () => {
  it('turns an http or https address into a link whose words are the address itself, and leaves the rest as text', () => {
    expect(linkedParts('Mira https://example.com/guia y http://example.org.', PANEL)).toEqual([
      { kind: 'text', text: 'Mira ' },
      { kind: 'link', text: 'https://example.com/guia', href: '/redirect?url=https%3A%2F%2Fexample.com%2Fguia' },
      { kind: 'text', text: ' y ' },
      { kind: 'link', text: 'http://example.org', href: '/redirect?url=http%3A%2F%2Fexample.org%2F' },
      { kind: 'text', text: '.' },
    ]);
  });

  it('gives a text without an address back as one text', () => {
    expect(linkedParts('Hola, no puedo entrar.', PANEL)).toEqual([{ kind: 'text', text: 'Hola, no puedo entrar.' }]);
    expect(linkedParts('', PANEL)).toEqual([]);
  });

  it.each([
    ['Ver https://example.com/a.', 'https://example.com/a'],
    ['Ver https://example.com/a, luego', 'https://example.com/a'],
    ['¿Viste https://example.com/a?!', 'https://example.com/a'],
    ['Pasos: https://example.com/a; https://example.com/b:', 'https://example.com/a'],
    ['(ver https://example.com/a)', 'https://example.com/a'],
    ['[https://example.com/a]', 'https://example.com/a'],
    ['Guía <https://example.com/a>', 'https://example.com/a'],
    ["Dijo 'https://example.com/a'", 'https://example.com/a'],
    ['https://es.wikipedia.org/wiki/Tasuke_(ayuda)', 'https://es.wikipedia.org/wiki/Tasuke_(ayuda)'],
    ['(https://es.wikipedia.org/wiki/Tasuke_(ayuda)).', 'https://es.wikipedia.org/wiki/Tasuke_(ayuda)'],
    ['https://example.com/?q=a.b&r=[1]', 'https://example.com/?q=a.b&r=[1]'],
  ])('leaves the punctuation that follows out of the link: %j', (text, link) => {
    expect(links(text)[0]).toBe(link);
  });

  it('keeps every character of the text, in its order, whatever becomes a link', () => {
    const text = 'A (https://example.com/a). <https://example.com/b>, "https://example.com/c" y fin';
    expect(linkedParts(text, PANEL).map((part) => part.text).join('')).toBe(text);
    expect(links(text)).toEqual(['https://example.com/a', 'https://example.com/b', 'https://example.com/c']);
  });

  it('links an address in capitals with the words as written', () => {
    expect(linkedParts('HTTPS://EXAMPLE.COM/Guia', PANEL)).toEqual([{ kind: 'link', text: 'HTTPS://EXAMPLE.COM/Guia', href: '/redirect?url=https%3A%2F%2Fexample.com%2FGuia' }]);
  });

  it.each(['xhttps://example.com', 'www.example.com', 'javascript:alert(1)', 'mailto:ana@example.com', 'https://', 'https://.', 'ftp://example.com'])(
    'leaves %j as text: no scheme of the web, glued to a word, or no host',
    (text) => {
      expect(linkedParts(text, PANEL)).toEqual([{ kind: 'text', text }]);
    },
  );

  it('links an address of the panel itself directly', () => {
    expect(linkedParts(`Te dejo ${PANEL}/inbox/t-1`, PANEL)[1]).toEqual({ kind: 'link', text: `${PANEL}/inbox/t-1`, href: `${PANEL}/inbox/t-1` });
  });

  it('ends an address at a space, a line break or a quote', () => {
    expect(links('https://example.com/a\nhttps://example.com/b\thttps://example.com/c"x')).toEqual(['https://example.com/a', 'https://example.com/b', 'https://example.com/c']);
  });
});

describe('what the redirect page reads from its address (ADR-0108 §1)', () => {
  it('shows the whole address as the browser will open it, and its host', () => {
    expect(redirectTargetOf('https://Example.com:8443/a?c=1#d')).toEqual({
      href: 'https://example.com:8443/a?c=1#d',
      hrefParts: ['https://', 'example.com', ':8443/a?c=1#d'],
      host: 'example.com',
      unicodeHost: undefined,
    });
  });

  it('finds the host where it is in the address, after any user name that imitates it', () => {
    expect(redirectTargetOf('https://evil.example@evil.example/a')?.hrefParts).toEqual(['https://evil.example@', 'evil.example', '/a']);
    expect(redirectTargetOf('https://banco.example:clave@evil.example/')?.hrefParts).toEqual(['https://banco.example:clave@', 'evil.example', '/']);
    expect(redirectTargetOf('http://[::1]:8080/')?.hrefParts).toEqual(['http://', '[::1]', ':8080/']);
  });

  it('shows an internationalized host in its ASCII form, and in its own letters next to it', () => {
    expect(redirectTargetOf('https://bücher.example/libro')).toMatchObject({ href: 'https://xn--bcher-kva.example/libro', host: 'xn--bcher-kva.example', unicodeHost: 'bücher.example' });
    expect(redirectTargetOf('https://xn--80ak6aa92e.com/')).toMatchObject({ host: 'xn--80ak6aa92e.com', unicodeHost: domainToUnicode('xn--80ak6aa92e.com') });
  });

  it.each([undefined, null, '', 'javascript:alert(1)', 'mailto:ana@example.com', 'ftp://example.com', '/inbox', 'no es una dirección', 'https://example.com/a b', ['https://example.com', 'https://evil.example']])(
    'offers nothing to open for %j',
    (raw) => {
      expect(redirectTargetOf(raw)).toBeUndefined();
    },
  );
});

describe('the letters of an internationalized host', () => {
  it.each(['xn--bcher-kva.de', 'xn--mnchen-3ya.de', 'xn--espaa-rta.cl', 'xn--wgv71a119e.jp', 'xn--hxajbheg2az3al.gr', 'xn--80ak6aa92e.com', 'mail.xn--bcher-kva.xn--espaa-rta.cl'])(
    'decodes %s as the URL standard does',
    (host) => {
      expect(unicodeHostOf(host)).toBe(domainToUnicode(host));
    },
  );

  it('keeps a host without encoded labels, and a label that does not decode, as written', () => {
    expect(unicodeHostOf('example.com')).toBe('example.com');
    expect(unicodeHostOf('[::1]')).toBe('[::1]');
    expect(unicodeHostOf('xn--a!b.example')).toBe('xn--a!b.example');
    expect(unicodeHostOf('xn--.example')).toBe('xn--.example');
  });
});
