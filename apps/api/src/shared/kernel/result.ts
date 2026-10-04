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
