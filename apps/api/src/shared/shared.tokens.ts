/** Injection tokens of the shared kernel ports (wiring only; never imported by domain/). */
export const CLOCK = Symbol('Clock');
export const ID_GENERATOR = Symbol('IdGenerator');
export const DOMAIN_CONTEXT_FACTORY = Symbol('DomainContextFactory');
