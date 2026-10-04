// Type-level contract, checked by `typecheck` (never executed).
/* eslint-disable @typescript-eslint/no-unsafe-call -- the calls are intentional type errors */
import { Err, Ok, None, Some } from '../result.js';
import type { Result } from '../result.js';

class A extends Error {}
class B extends Error {
  readonly b = true; // structurally distinct from A
}

// @ts-expect-error Ok() requires an argument; a void success is Ok(undefined)
Ok();

declare const receiver: Result<number, B>;
// @ts-expect-error andThen cannot widen the error type (a narrower one is accepted)
receiver.andThen((): Result<number, A> => Err(new A()));

// @ts-expect-error oxide's `into` is not part of the contract
Ok(1).into();
// @ts-expect-error oxide's `okOr` is not part of the contract
Some(1).okOr('x');
// @ts-expect-error None exposes only the Option contract
None.okOr('x');
