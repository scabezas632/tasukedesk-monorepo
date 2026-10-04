// apps/api/src/shared/kernel/__tests__/result.contract.ts
// Behavior contract for the kernel Result/Option. It imports only the kernel module, never
// 'oxide.ts', so a replacement implementation must pass the same suite.
import { describe, expect, it } from 'vitest';
import { Err, None, Ok, Some } from '../result.js';
import type { Option, Result } from '../result.js';

class Boom extends Error {}

export function resultContract(): void {
  describe('Result', () => {
    it('Ok reports isOk and unwraps its value', () => {
      const r: Result<number, Boom> = Ok(1);
      expect(r.isOk()).toBe(true);
      expect(r.isErr()).toBe(false);
      expect(r.unwrap()).toBe(1);
    });

    it('Err reports isErr and unwraps its error', () => {
      const error = new Boom('x');
      const r: Result<number, Boom> = Err(error);
      expect(r.isErr()).toBe(true);
      expect(r.isOk()).toBe(false);
      expect(r.unwrapErr()).toBe(error);
    });

    it('unwrap on Err and unwrapErr on Ok throw', () => {
      expect(() => (Err(new Boom('x')) as Result<number, Boom>).unwrap()).toThrow();
      expect(() => (Ok(1) as Result<number, Boom>).unwrapErr()).toThrow();
    });

    it('Ok(undefined) is a successful void result', () => {
      const r: Result<void, Boom> = Ok(undefined);
      expect(r.isOk()).toBe(true);
    });

    it('unwrapOr returns the value for Ok and the fallback for Err', () => {
      expect((Ok(1) as Result<number, Boom>).unwrapOr(9)).toBe(1);
      expect((Err(new Boom('x')) as Result<number, Boom>).unwrapOr(9)).toBe(9);
    });

    it('map transforms Ok and leaves Err untouched', () => {
      expect((Ok(2) as Result<number, Boom>).map((n) => n * 2).unwrap()).toBe(4);
      const error = new Boom('x');
      expect((Err(error) as Result<number, Boom>).map((n) => n * 2).unwrapErr()).toBe(error);
    });

    it('mapErr transforms Err and leaves Ok untouched', () => {
      const r = (Err(new Boom('x')) as Result<number, Boom>).mapErr((e) => e.message);
      expect(r.unwrapErr()).toBe('x');
      expect((Ok(1) as Result<number, Boom>).mapErr((e) => e.message).unwrap()).toBe(1);
    });

    it('andThen chains Ok, short-circuits on Err and does not call the callback', () => {
      const next = (n: number): Result<number, Boom> => (n > 0 ? Ok(n + 1) : Err(new Boom('neg')));
      expect((Ok(1) as Result<number, Boom>).andThen(next).unwrap()).toBe(2);
      expect((Ok(-1) as Result<number, Boom>).andThen(next).isErr()).toBe(true);
      let called = false;
      const failed = (Err(new Boom('x')) as Result<number, Boom>).andThen((n) => { called = true; return Ok(n); });
      expect(failed.isErr()).toBe(true);
      expect(called).toBe(false);
    });

    it('match runs exactly the branch that applies', () => {
      const r = Ok(3) as Result<number, Boom>;
      expect(r.match({ Ok: (n) => `ok:${n}`, Err: () => 'err' })).toBe('ok:3');
      const e = Err(new Boom('b')) as Result<number, Boom>;
      expect(e.match({ Ok: () => 'ok', Err: (x) => `err:${x.message}` })).toBe('err:b');
    });

    it('preserves falsy values and object identity', () => {
      expect((Ok(0) as Result<number, Boom>).unwrap()).toBe(0);
      expect((Ok('') as Result<string, Boom>).unwrap()).toBe('');
      expect((Ok(null) as Result<null, Boom>).unwrap()).toBeNull();
      const o = {};
      expect((Ok(o) as Result<object, Boom>).unwrap()).toBe(o);
    });

    it('propagates an Err through an early return with a different Ok type', () => {
      const inner = (): Result<number, Boom> => Err(new Boom('x'));
      const outer = (): Result<string, Boom | TypeError> => {
        const r = inner();
        if (r.isErr()) return r;
        return Ok(String(r.unwrap()));
      };
      expect(outer().isErr()).toBe(true);
    });
  });
}

export function optionContract(): void {
  describe('Option', () => {
    it('Some reports isSome and unwraps its value', () => {
      const o: Option<number> = Some(1);
      expect(o.isSome()).toBe(true);
      expect(o.isNone()).toBe(false);
      expect(o.unwrap()).toBe(1);
    });

    it('None reports isNone and unwrap throws', () => {
      const o: Option<number> = None;
      expect(o.isNone()).toBe(true);
      expect(o.isSome()).toBe(false);
      expect(() => o.unwrap()).toThrow();
    });

    it('treats falsy values as present (Some(0) is not None)', () => {
      expect(Some(0).isSome()).toBe(true);
      expect(Some('').isSome()).toBe(true);
      expect(Some(false).isSome()).toBe(true);
    });

    it('unwrapOr, map and match', () => {
      expect((None as Option<number>).unwrapOr(9)).toBe(9);
      expect(Some(1).unwrapOr(9)).toBe(1);
      expect(Some(2).map((n) => n * 2).unwrap()).toBe(4);
      expect((None as Option<number>).map((n) => n * 2).isNone()).toBe(true);
      expect(Some(1).match({ Some: (n) => n, None: () => -1 })).toBe(1);
      expect((None as Option<number>).match({ Some: (n) => n, None: () => -1 })).toBe(-1);
    });
  });
}
