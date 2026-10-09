import { TasukeApiError } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { Tally } from '../tally.js';

describe('Tally', () => {
  it('counts what was created, in the order it was first created', () => {
    const tally = new Tally();
    tally.add('products');
    tally.add('tickets', 5);
    tally.add('products');
    expect(tally.created).toEqual([['products', 2], ['tickets', 5]]);
    expect(tally.count('missing')).toBe(0);
  });

  it('turns a refusal of the API into a skip with its status and code only, and returns undefined', async () => {
    const tally = new Tally();
    const refused = new TasukeApiError({ status: 403, code: 'NOT_ALLOWED', detail: 'secret detail about Jane' });
    expect(await tally.attempt('split', () => Promise.reject(refused))).toBeUndefined();
    await tally.attempt('split', () => Promise.reject(refused));
    expect(tally.skipped).toEqual([['split: HTTP 403 NOT_ALLOWED', 2]]);
  });

  it('returns the value of a step that works', async () => {
    expect(await new Tally().attempt('x', () => Promise.resolve(7))).toBe(7);
  });

  it('says whether a step with nothing to return was accepted', async () => {
    const tally = new Tally();
    expect(await tally.succeeded('link', () => Promise.resolve(undefined))).toBe(true);
    expect(await tally.succeeded('link', () => Promise.reject(new TasukeApiError({ status: 409, code: 'CONFLICT' })))).toBe(false);
    expect(tally.skipped).toEqual([['link: HTTP 409 CONFLICT', 1]]);
  });

  it('lets anything that is not a refusal through', async () => {
    await expect(new Tally().attempt('x', () => Promise.reject(new Error('connection reset')))).rejects.toThrow('connection reset');
  });
});
