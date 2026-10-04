import { describe, expect, it } from 'vitest';
import { DEFAULT_FREE_EMAIL_DOMAINS, StaticFreeEmailProviders } from '../free-email-providers.js';
import { normalizeDomain } from '../company-domain.js';

describe('normalizeDomain (the one form a company e-mail domain is stored and matched in)', () => {
  it.each([
    ['acme.example.com', 'acme.example.com'],
    ['  ACME.Example.COM  ', 'acme.example.com'],
    ['@acme.example.com', 'acme.example.com'], // as an admin types "everyone @acme.example.com"
    ['acme-corp.co.uk', 'acme-corp.co.uk'],
    ['bücher.example', 'xn--bcher-kva.example'], // internationalized names are kept in punycode
    ['BÜCHER.example', 'xn--bcher-kva.example'],
    ['xn--bcher-kva.example', 'xn--bcher-kva.example'],
  ])('turns %j into %j', (raw, expected) => {
    expect(normalizeDomain(raw)).toBe(expected);
  });

  it.each([
    ['an empty string', ''],
    ['blanks', '   '],
    ['a single label', 'localhost'],
    ['an IPv4 address', '203.0.113.7'],
    ['an IPv6 address', '[2001:db8::1]'],
    ['an e-mail address', 'jane@acme.example.com'],
    ['a URL', 'https://acme.example.com'],
    ['a host with a path', 'acme.example.com/login'],
    ['a host with a port', 'acme.example.com:8443'],
    ['a host with a query', 'acme.example.com?x=1'],
    ['a trailing dot', 'acme.example.com.'],
    ['an empty label', 'acme..example.com'],
    ['a label that starts with a hyphen', '-acme.example.com'],
    ['a label of 64 characters', `${'a'.repeat(64)}.example.com`],
    ['a name of more than 253 characters', `${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(60)}.${'e'.repeat(20)}.example.com`],
    ['a space inside', 'acme example.com'],
    ['a backslash', 'acme.example.com\\evil.test'],
    ['a numeric top level domain', 'acme.123'],
  ])('refuses %s', (_, raw) => {
    expect(normalizeDomain(raw)).toBeUndefined();
  });
});

describe('free e-mail providers (docs/03: the domain of a free provider never identifies a company)', () => {
  const providers = new StaticFreeEmailProviders();

  it.each(['gmail.com', 'GMAIL.COM', ' hotmail.com ', 'outlook.com', 'yahoo.es', 'icloud.com', 'protonmail.com', 'live.cl', 'terra.cl'])('knows %j', (domain) => {
    expect(providers.has(domain)).toBe(true);
  });

  it.each(['acme.example.com', 'gmail.com.evil.test', 'notgmail.com', 'mail.gmail.com'])('does not take %j for a free provider (exact domains only)', (domain) => {
    expect(providers.has(domain)).toBe(false);
  });

  it('can be extended without touching the default list', () => {
    const extended = new StaticFreeEmailProviders(['Mail.Example.COM']);
    expect(extended.has('mail.example.com')).toBe(true);
    expect(providers.has('mail.example.com')).toBe(false);
  });

  it('refuses an extra entry that is not a domain, instead of silently ignoring it', () => {
    expect(() => new StaticFreeEmailProviders(['not a domain'])).toThrow(/not a domain/);
  });

  it('keeps its default list clean: normalized, unique and made of valid domains', () => {
    expect(DEFAULT_FREE_EMAIL_DOMAINS.length).toBeGreaterThan(30);
    expect(new Set(DEFAULT_FREE_EMAIL_DOMAINS).size).toBe(DEFAULT_FREE_EMAIL_DOMAINS.length);
    for (const domain of DEFAULT_FREE_EMAIL_DOMAINS) expect(normalizeDomain(domain)).toBe(domain);
  });
});
