import type { FieldProblem } from '@tasuke/contracts';

/** Structural subset of a Standard Schema issue (Zod issues also carry a `code` at runtime). */
export interface SchemaIssue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
  readonly code?: unknown;
}

const escapeSegment = (segment: string): string => segment.replaceAll('~', '~0').replaceAll('/', '~1');

/** JSON Pointer in URI-fragment form, like the RFC 9457 example ('#/profile/color'). '#' is the root. */
export function toPointer(path: SchemaIssue['path']): string {
  const segments = (path ?? []).map((segment) =>
    escapeSegment(String(typeof segment === 'object' ? segment.key : segment)),
  );
  return segments.length === 0 ? '#' : `#/${segments.join('/')}`;
}

/** Issues to `errors[]`. Never copies `issue.input` or any received value (golden rule 7). */
export function toFieldProblems(issues: readonly SchemaIssue[]): FieldProblem[] {
  return issues.map((issue) => {
    const code = typeof issue.code === 'string' ? issue.code : undefined;
    return {
      pointer: toPointer(issue.path),
      // Zod's default 'unrecognized_keys' text echoes client-sent key names.
      detail: code === 'unrecognized_keys' ? 'Unrecognized property' : issue.message,
      ...(code !== undefined && { code }),
    };
  });
}
