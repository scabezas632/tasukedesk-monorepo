# Kernel `result.ts`: canonical implementation, contract tests, narrowing

Verified in a scratch project with TypeScript 6.0.3 (`--strict --module nodenext
--verbatimModuleSyntax`), oxide.ts 1.1.0 and Vitest (15 contract tests passing). The file is the
**only** one in `apps/api` that imports `oxide.ts`.

## `apps/api/src/shared/kernel/result.ts`

```ts
// apps/api/src/shared/kernel/result.ts
// The ONLY file in apps/api allowed to import 'oxide.ts' (see no-restricted-imports).
// Everything else sees the Result/Option interfaces below; swapping the backing library
// (or replacing it with an own implementation) means rewriting this file only.
import { Err as oxErr, None as oxNone, Ok as oxOk, Some as oxSome } from 'oxide.ts';
import type { Option as OxOption, Result as OxResult } from 'oxide.ts';

export interface Result<T, E> {
  isOk(): this is Ok<T>;
  isErr(): this is Err<E>;
  /** Throws if this is an Err. Call it only after `isOk()` or when a test already asserted it. */
  unwrap(): T;
  /** Throws if this is an Ok. Call it only after `isErr()`. */
  unwrapErr(): E;
  unwrapOr(fallback: T): T;
  map<U>(transform: (value: T) => U): Result<U, E>;
  mapErr<F>(transform: (error: E) => F): Result<T, F>;
  /** The callback's error type must fit the receiver's `E`; prefer early returns. */
  andThen<U>(next: (value: T) => Result<U, E>): Result<U, E>;
  match<U>(branches: { Ok: (value: T) => U; Err: (error: E) => U }): U;
}
export type Ok<T> = Result<T, never>;
export type Err<E> = Result<never, E>;

export interface Option<T> {
  isSome(): this is Some<T>;
  isNone(): this is None;
  /** Throws if this is None. Call it only after `isSome()`. */
  unwrap(): T;
  unwrapOr(fallback: T): T;
  map<U>(transform: (value: T) => U): Option<U>;
  match<U>(branches: { Some: (value: T) => U; None: () => U }): U;
}
export type Some<T> = Option<T>;
export type None = Option<never>;

class ResultImpl<T, E> implements Result<T, E> {
  constructor(readonly inner: OxResult<T, E>) {}
  isOk(): this is Ok<T> { return this.inner.isOk(); }
  isErr(): this is Err<E> { return this.inner.isErr(); }
  unwrap(): T { return this.inner.unwrap(); }
  unwrapErr(): E { return this.inner.unwrapErr(); }
  unwrapOr(fallback: T): T { return this.inner.unwrapOr(fallback); }
  map<U>(transform: (value: T) => U): Result<U, E> { return new ResultImpl(this.inner.map(transform)); }
  mapErr<F>(transform: (error: E) => F): Result<T, F> { return new ResultImpl(this.inner.mapErr(transform)); }
  andThen<U>(next: (value: T) => Result<U, E>): Result<U, E> {
    return new ResultImpl(this.inner.andThen((value) => innerOf(next(value))));
  }
  match<U>(branches: { Ok: (value: T) => U; Err: (error: E) => U }): U {
    return this.inner.isOk() ? branches.Ok(this.inner.unwrap()) : branches.Err(this.inner.unwrapErr());
  }
}

class OptionImpl<T> implements Option<T> {
  constructor(readonly inner: OxOption<T>) {}
  isSome(): this is Some<T> { return this.inner.isSome(); }
  isNone(): this is None { return this.inner.isNone(); }
  unwrap(): T { return this.inner.unwrap(); }
  unwrapOr(fallback: T): T { return this.inner.unwrapOr(fallback); }
  map<U>(transform: (value: T) => U): Option<U> { return new OptionImpl(this.inner.map(transform)); }
  match<U>(branches: { Some: (value: T) => U; None: () => U }): U {
    return this.inner.isSome() ? branches.Some(this.inner.unwrap()) : branches.None();
  }
}

function innerOf<T, E>(result: Result<T, E>): OxResult<T, E> {
  if (result instanceof ResultImpl) return result.inner as OxResult<T, E>;
  throw new TypeError('Result values must be created with Ok() or Err()');
}

export function Ok<T>(value: T): Ok<T> { return new ResultImpl<T, never>(oxOk(value)); }
export function Err<E>(error: E): Err<E> { return new ResultImpl<never, E>(oxErr(error)); }
export function Some<T>(value: T): Some<T> { return new OptionImpl<T>(oxSome(value)); }
export const None: None = new OptionImpl<never>(oxNone);
```

Notes:

- oxide's own instances cannot be exposed directly: they have no `match` method and carry its
  whole API. The thin wrappers keep the contract small and let `andThen` reject foreign values.
- `isOk()` / `isErr()` narrow in the `true` branch (`Ok<T>` / `Err<E>`). `if (r.isErr()) return r;`
  therefore type-checks as propagation to any `Result<U, E | ...>`, which removes the
  `Err(r.unwrapErr())` boilerplate; no propagation helper is needed.
- **Limitation (verified):** the `false` branch does not narrow. After `if (r.isErr()) return r;`
  the variable is still `Result<T, E>` (`r.unwrap()` is typed `T`, which is correct at runtime).
- `Ok()` without an argument does not compile; a `void` success is `Ok(undefined)`.
- `andThen` rejects a callback that returns a different error type (compile error); widen the
  receiver first or use early returns.
- Nothing from oxide leaks: `r.into()`, `o.okOr(...)` and friends do not type-check.

## Contract tests (`apps/api/src/shared/kernel/__tests__/`)

They import only `../result.js`. Replacing the implementation (another library, or an own one)
must keep them green.

```ts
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
```

```ts
// apps/api/src/shared/kernel/__tests__/result.spec.ts
import { describe } from 'vitest';
import { optionContract, resultContract } from './result.contract.js';

describe('kernel result module', () => {
  resultContract();
  optionContract();
});
```

Add a type-level test next to it (`result.types.ts`, checked by `pnpm typecheck`) with the
`@ts-expect-error` cases above: `Ok()` without argument, `andThen` with a new error type, and
`into` / `okOr` not being available.

## Lint

The `no-restricted-imports` rule and the CI backstop that keep `oxide.ts` inside this file are in
`monorepo` `references/boundaries.md`.
