import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CryptoSessionTokens } from '../crypto-session-tokens.js';

const SECRET = Buffer.alloc(32, 7);
const tokens = new CryptoSessionTokens(SECRET);
const SESSION = '00000000-0000-7000-8000-0000000000a1';
const H0 = 'a'.repeat(64);

describe('CryptoSessionTokens (tsr_<secret>, ADR-0040)', () => {
  it('generates tsr_ plus 43 base64url characters: 256 bits of randomness behind a recognizable prefix', () => {
    expect(tokens.generate().plaintext).toMatch(/^tsr_[A-Za-z0-9_-]{43}$/);
  });

  it('keeps only the SHA-256 of the secret part, never the token', () => {
    const { plaintext, hash } = tokens.generate();
    expect(hash).toBe(createHash('sha256').update(plaintext.slice('tsr_'.length)).digest('hex'));
    expect(hash).not.toContain(plaintext.slice('tsr_'.length));
  });

  it('never repeats: a thousand tokens are all different', () => {
    expect(new Set(Array.from({ length: 1000 }, () => tokens.generate().plaintext)).size).toBe(1000);
  });

  it('hashes a presented token to the hash that was stored', () => {
    const { plaintext, hash } = tokens.generate();
    expect(tokens.hashOf(plaintext)).toBe(hash);
  });

  it.each([
    ['empty', ''],
    ['an API key', `tsk_${'a'.repeat(16)}_${'b'.repeat(43)}`],
    ['a bare secret', 'a'.repeat(43)],
    ['too short', `tsr_${'a'.repeat(42)}`],
    ['too long', `tsr_${'a'.repeat(44)}`],
    ['with a character outside base64url', `tsr_${'a'.repeat(42)}+`],
    ['with trailing whitespace', `tsr_${'a'.repeat(43)} `],
    ['a JWT', 'aaaa.bbbb.cccc'],
  ])('hashes nothing that is not shaped like a token: %s', (_, presented) => {
    expect(tokens.hashOf(presented)).toBeUndefined();
  });
});

// R4 revised (ADR-0040, second modification): the token that follows another is not drawn at random but derived from a server secret, so repeating a refresh gives the SAME successor.
describe('CryptoSessionTokens.successorOf: the deterministic successor', () => {
  it('has the shape of a token and keeps only the hash of its secret part, like any other', () => {
    const { plaintext, hash } = tokens.successorOf(SESSION, H0);
    expect(plaintext).toMatch(/^tsr_[A-Za-z0-9_-]{43}$/);
    expect(hash).toBe(createHash('sha256').update(plaintext.slice('tsr_'.length)).digest('hex'));
    expect(tokens.hashOf(plaintext)).toBe(hash);
  });

  it('is the same every time for the same session and token: that is what makes a repeated refresh idempotent', () => {
    expect(tokens.successorOf(SESSION, H0)).toEqual(tokens.successorOf(SESSION, H0));
    expect(new CryptoSessionTokens(Buffer.from(SECRET)).successorOf(SESSION, H0)).toEqual(tokens.successorOf(SESSION, H0));
  });

  it('differs for another session, for another token and for another secret', () => {
    const base = tokens.successorOf(SESSION, H0).plaintext;
    expect(tokens.successorOf('00000000-0000-7000-8000-0000000000a2', H0).plaintext).not.toBe(base);
    expect(tokens.successorOf(SESSION, 'b'.repeat(64)).plaintext).not.toBe(base);
    expect(new CryptoSessionTokens(Buffer.alloc(32, 8)).successorOf(SESSION, H0).plaintext).not.toBe(base);
  });

  it('is domain separated: it is not the bare HMAC of the same inputs, and the session and the hash cannot swap places', () => {
    const bare = createHmac('sha256', SECRET).update(`${SESSION}\0${H0}`).digest('base64url');
    expect(tokens.successorOf(SESSION, H0).plaintext).not.toBe(`tsr_${bare}`);
    expect(tokens.successorOf(H0, SESSION).plaintext).not.toBe(tokens.successorOf(SESSION, H0).plaintext);
  });

  it('is not the token it follows, and does not reveal it', () => {
    const first = tokens.generate();
    const next = tokens.successorOf(SESSION, first.hash);
    expect(next.plaintext).not.toBe(first.plaintext);
    expect(next.plaintext).not.toContain(first.plaintext.slice('tsr_'.length));
  });

  it('refuses a secret that is shorter than 256 bits', () => {
    expect(() => new CryptoSessionTokens(Buffer.alloc(31, 1))).toThrow();
  });
});
