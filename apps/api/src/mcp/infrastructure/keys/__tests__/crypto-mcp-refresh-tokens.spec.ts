import { describe, expect, it } from 'vitest';
import { CryptoMcpRefreshTokens } from '../crypto-mcp-refresh-tokens.js';

describe('CryptoMcpRefreshTokens (ADR-0103 §3, the recipe of ADR-0040)', () => {
  const tokens = new CryptoMcpRefreshTokens(Buffer.alloc(32, 7));

  it('draws tmr_ tokens of 256 random bits and keeps only their SHA-256', () => {
    const first = tokens.generate();
    expect(first.plaintext).toMatch(/^tmr_[A-Za-z0-9_-]{43}$/);
    expect(first.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(tokens.hashOf(first.plaintext)).toBe(first.hash);
    expect(tokens.generate().plaintext).not.toBe(first.plaintext);
  });

  it('derives the same successor for the same grant and token, and another one for anything else or another secret', () => {
    const successor = tokens.successorOf('grant-1', 'a'.repeat(64));
    expect(tokens.successorOf('grant-1', 'a'.repeat(64))).toEqual(successor);
    expect(tokens.successorOf('grant-2', 'a'.repeat(64)).hash).not.toBe(successor.hash);
    expect(new CryptoMcpRefreshTokens(Buffer.alloc(32, 8)).successorOf('grant-1', 'a'.repeat(64)).hash).not.toBe(successor.hash);
    expect(tokens.hashOf(successor.plaintext)).toBe(successor.hash);
  });

  it('looks nothing up for a token of another shape (a panel session token included), and refuses a short secret', () => {
    expect(tokens.hashOf('garbage')).toBeUndefined();
    expect(tokens.hashOf(`tsr_${'A'.repeat(43)}`)).toBeUndefined();
    expect(() => new CryptoMcpRefreshTokens(Buffer.alloc(16))).toThrow(RangeError);
  });
});
