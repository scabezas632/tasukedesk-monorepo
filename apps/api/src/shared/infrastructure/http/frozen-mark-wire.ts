import type { FrozenMark } from '../../kernel/frozen-data.js';

/** An answer with what it says of data that are frozen (ADR-0191 §5) on the wire: since when as ISO text, and `contentWithheld` as it is. The contract is `frozenMark`. */
export const withFrozenMark = <T extends FrozenMark>({ frozenAt, ...rest }: T): Omit<T, 'frozenAt'> & { readonly frozenAt?: string } => ({
  ...rest,
  ...(frozenAt === undefined ? {} : { frozenAt: frozenAt.toISOString() }),
});
