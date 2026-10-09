import { TasukeApiError, TasukeNetworkError } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { run } from '../cli.js';
import type { SeedResult } from '../seed.js';
import { StatusNotFoundError } from '../seed-config.js';
import { SignInError } from '../session.js';
import { Tally } from '../tally.js';

function harness(seed: () => Promise<SeedResult>) {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, deps: { seed, out: (line: string) => out.push(line), err: (line: string) => err.push(line) } };
}

const result = (): SeedResult => {
  const tally = new Tally();
  tally.add('tickets', 3);
  tally.skip('split', 'HTTP 403 NOT_ALLOWED');
  return {
    tag: 'ab12',
    tally,
    products: [{ identity: { name: 'Obras', prefix: 'OBR' }, keyIds: ['k1', 'k2'] }] as unknown as SeedResult['products'],
    signIn: [{ role: 'AGENT', product: 'OBR', subject: 'agente-obr-1-ab12', email: 'agente-obr-1-ab12@example.test' }],
  };
};

describe('run', () => {
  it('prints the usage and exits 0 for --help, without seeding', async () => {
    const h = harness(() => Promise.reject(new Error('must not run')));
    expect(await run(['--help'], h.deps)).toBe(0);
    expect(h.out.join('\n')).toContain('Usage:');
  });

  it('exits 2 with the reason and the usage for a bad argument', async () => {
    const h = harness(() => Promise.reject(new Error('must not run')));
    expect(await run(['--tickets', 'many'], h.deps)).toBe(2);
    expect(h.err.join('\n')).toMatch(/--tickets must be/);
    expect(h.err.join('\n')).toContain('Usage:');
  });

  it('exits 0 and prints counts, skips, key ids and the subjects to sign in with', async () => {
    const h = harness(() => Promise.resolve(result()));
    expect(await run([], h.deps)).toBe(0);
    const text = h.out.join('\n');
    expect(text).toContain('tickets');
    expect(text).toContain('split: HTTP 403 NOT_ALLOWED x1');
    expect(text).toContain('OBR: k1, k2');
    expect(text).toContain('agente-obr-1-ab12');
    expect(text).not.toContain('Obras'); // no product name: only ids and prefixes
  });

  it.each([
    ['a sign-in that fails', new SignInError('The API does not answer.'), 'The API does not answer.'],
    ['a status the catalog lacks', new StatusNotFoundError('status for role REOPEN not found in product p1'), 'status for role REOPEN not found in product p1'],
    ['a step the API refuses', new TasukeApiError({ status: 403, code: 'NOT_ALLOWED' }), 'HTTP 403, NOT_ALLOWED'],
    ['an API that stops answering', new TasukeNetworkError(new Error('reset')), 'stopped answering'],
  ])('exits 1 with a clear message for %s', async (_label, error, message) => {
    const h = harness(() => Promise.reject(error));
    expect(await run([], h.deps)).toBe(1);
    expect(h.err.join('\n')).toContain(message);
  });

  it('does not hide a bug behind a friendly message', async () => {
    const h = harness(() => Promise.reject(new TypeError('boom')));
    await expect(run([], h.deps)).rejects.toThrow('boom');
  });
});
