import { zendeskMappingSchema } from '@tasuke/contracts';
import type { ZENDESK_MAPPING_PRIORITIES } from '@tasuke/contracts';
import type { z } from 'zod';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import { TicketPriority } from '../../../domain/ticket-vocabulary.js';
import { InvalidZendeskImportSetupError } from '../../../domain/zendesk-import.errors.js';
import type { ZendeskImportSetupSection } from '../../../domain/zendesk-import.errors.js';
import type { ZendeskMappingShape } from '../../../application/ports/zendesk-mapping.shape.js';

/** Zendesk priorities: the four of the API (a ticket may have none). */
export type ZendeskPriority = (typeof ZENDESK_MAPPING_PRIORITIES)[number];

const DEFAULT_PRIORITIES: Readonly<Record<ZendeskPriority, TicketPriority>> = Object.freeze({
  low: TicketPriority.LOW,
  normal: TicketPriority.NORMAL,
  high: TicketPriority.HIGH,
  urgent: TicketPriority.URGENT,
});

/**
 * The operator's mapping file (ADR-0078 §3), strict so a misspelt section is refused instead of silently ignored: each Zendesk brand → the Tasuke product
 * and its support mailbox (the address or an alias its replies leave from, §6), optionally each group → the owner team (a ticket of a group not named here, or of
 * none, goes to its product's help desk: ADR-0025), each custom status → a Tasuke status
 * of the same category, and the priorities when they differ from the default (low → LOW ... urgent → URGENT). Keys are Zendesk ids, as JSON object keys.
 * The schema is the contract's (`zendeskMappingSchema`): the panel imports and exports the same format (ADR-0079 §3).
 */
export const zendeskMappingFileSchema = zendeskMappingSchema;
export type ZendeskMappingFile = z.infer<typeof zendeskMappingFileSchema>;

export interface ZendeskMapping {
  readonly brands: ReadonlyMap<number, { readonly productId: string; readonly mailboxAddress: string }>;
  readonly groups: ReadonlyMap<number, string>;
  readonly customStatuses: ReadonlyMap<number, string>;
  readonly priorities: Readonly<Record<ZendeskPriority, TicketPriority>>;
}

/** Each refused field by its JSON Pointer and a code: never the value, which may be an address. */
export class InvalidZendeskMappingError extends Error {
  readonly code = 'INVALID_ZENDESK_MAPPING';
  constructor(readonly issues: readonly { readonly pointer: string; readonly code: string }[]) {
    super(`The Zendesk mapping file is invalid: ${issues.map((issue) => `${issue.pointer === '' ? '/' : issue.pointer} (${issue.code})`).join(', ')}`);
  }
}

const numericKeys = <V>(record: Record<string, V>): Map<number, V> => new Map(Object.entries(record).map(([key, value]) => [Number(key), value]));

/** Checks the parsed JSON of a mapping file and turns it into lookups by Zendesk id. */
export function parseZendeskMapping(input: unknown): Result<ZendeskMapping, InvalidZendeskMappingError> {
  const parsed = zendeskMappingFileSchema.safeParse(input);
  if (!parsed.success) {
    // Our own messages are codes; Zod's defaults may name keys, so they are replaced by the issue code.
    const issues = parsed.error.issues.map((issue) => ({
      pointer: issue.path.map((segment) => `/${String(segment)}`).join(''),
      code: issue.message.startsWith('zendesk_mapping.') ? issue.message : issue.code,
    }));
    return Err(new InvalidZendeskMappingError(issues));
  }
  const file = parsed.data;
  return Ok({
    brands: numericKeys(file.brands),
    groups: numericKeys(file.groups ?? {}),
    customStatuses: numericKeys(file.customStatuses ?? {}),
    priorities: { ...DEFAULT_PRIORITIES, ...file.priorities },
  });
}

const SECTIONS: readonly ZendeskImportSetupSection[] = ['brands', 'groups', 'customStatuses', 'priorities'];

/** The section a refused field of a mapping belongs to: its first pointer segment (a refusal of the whole object, such as a misspelt section, is `brands`). */
export function sectionOf(pointer: string): ZendeskImportSetupSection {
  const first = pointer.split('/')[1];
  return SECTIONS.find((section) => section === first) ?? 'brands';
}

/** `ZendeskMappingShape` with the very reading of a run (`parseZendeskMapping`): what the panel saves, a run reads the same way. */
export const zendeskMappingShape: ZendeskMappingShape = {
  check(mapping) {
    const parsed = parseZendeskMapping(mapping);
    if (parsed.isOk()) return Ok(undefined);
    const [first] = parsed.unwrapErr().issues;
    return Err(new InvalidZendeskImportSetupError(sectionOf(first?.pointer ?? '')));
  },
};
