/**
 * The input a field-scoped refusal names: the field as the API calls it and, when the error has one, a fixed SCREAMING_SNAKE_CASE reason code. A refusal of the
 * whole resource names no field, only its reason (`TICKET_NOT_MOVABLE` → `SAME_PRODUCT`, ADR-0095 §9). Never a value of the request (golden rule 7). The HTTP
 * adapter writes it as the `field` and `reason` Problem Details members, so clients never parse `detail` (ADR-0014).
 */
export type ProblemField = { readonly field: string; readonly reason?: string } | { readonly field?: undefined; readonly reason: string };

/** A JSON value: what an extension member of a problem may carry (ids, fixed codes, numbers), never an object of a class. */
export type ProblemMemberValue = string | number | boolean | null | readonly ProblemMemberValue[] | { readonly [key: string]: ProblemMemberValue };

/**
 * Extension members of a 4xx problem (RFC 9457 §3.2) that say why a whole value was refused, such as the contrast violations of a widget appearance (ADR-0107
 * §20). Opt-in, JSON values only, and never a value of the request beyond fixed codes and ids (golden rule 7). The HTTP adapter writes them after the standard
 * members, which they never replace, and leaves them out of every 5xx.
 */
export type ProblemMembers = { readonly [name: string]: ProblemMemberValue };

/** The standard members of a problem: an error's own members never take one of these names. */
const STANDARD_PROBLEM_MEMBERS: ReadonlySet<string> = new Set(['type', 'title', 'status', 'detail', 'instance', 'code', 'traceId', 'field', 'reason', 'errors']);

export interface DomainErrorOptions extends ErrorOptions {
  readonly problemField?: ProblemField;
  readonly problemMembers?: ProblemMembers;
}

/** Base of every expected business failure. Returned inside `Err`, never thrown (ADR-0014). */
export abstract class DomainError extends Error {
  /** Stable SCREAMING_SNAKE_CASE code: the contract with `TasukeApiError.code`. Never change it once released. */
  abstract readonly code: string;
  /** Set only by an error that names the input it refused (opt-in, never derived from a `field` or `reason` property). */
  declare readonly problemField?: ProblemField;
  /** Set only by an error that explains a refusal with extension members (opt-in). */
  declare readonly problemMembers?: ProblemMembers;

  constructor(message: string, options?: DomainErrorOptions) {
    const { problemField, problemMembers, ...errorOptions } = options ?? {};
    super(message, errorOptions);
    this.name = new.target.name;
    if (problemField !== undefined) this.problemField = problemField;
    if (problemMembers !== undefined) {
      // A programming error, not a business outcome: a member would hide a standard one.
      const taken = Object.keys(problemMembers).find((name) => STANDARD_PROBLEM_MEMBERS.has(name));
      if (taken !== undefined) throw new Error(`A problem member cannot be named ${taken}`);
      this.problemMembers = problemMembers;
    }
  }
}


/** Optimistic concurrency conflict raised by repositories on a stale write. */
export class ConcurrencyError extends DomainError {
  readonly code = 'CONCURRENT_MODIFICATION';

  constructor(aggregate: string, id: string) {
    super(`${aggregate} ${id} was modified concurrently`);
  }
}

/**
 * A field of a well-formed request that only a use case can refuse, because telling it apart needs stored state (ADR-0095 §4, ADR-0125 §1: a `noteIds` entry
 * that is not an agent's note of the origin). Answered exactly like a schema failure, `422 VALIDATION_FAILED` with one `errors[]` entry pointing at the field,
 * so a client reads one shape whichever layer refused it. Names the field only, never a value (golden rule 7).
 */
export class ValidationFailedError extends DomainError {
  readonly code = 'VALIDATION_FAILED';
  constructor(readonly field: string) {
    super(`Invalid input: ${field}`);
  }
}

/**
 * A list asked for a page that cannot exist (a limit out of range, a cursor the API did not make, a filter that is not an id). Names the field, never the value. One error for
 * the lists of every context, so a client reads one stable code (`INVALID_LIST_QUERY`) whichever list it asked.
 */
export class InvalidListQueryError extends DomainError {
  readonly code = 'INVALID_LIST_QUERY';
  constructor(readonly field: 'limit' | 'cursor' | 'productId' | 'state') {
    super(`Invalid list query: ${field}`, { problemField: { field } });
  }
}
