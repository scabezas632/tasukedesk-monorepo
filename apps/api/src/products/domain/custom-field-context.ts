import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { CustomFieldFill, CustomFieldTrust, CustomFieldType, MAX_CONTEXT_TEXT_VALUE } from './custom-field-catalog.js';
import type { CustomFieldDefinitionSnapshot } from './custom-field-catalog.js';
import { checkCustomFieldValue } from './custom-field-form.js';
import type { CheckedCustomFieldValue, CustomFieldValueProblem } from './custom-field-form.js';

/**
 * ADR-0118 §8: the CONTEXT values a request carried, by the channel they came through. `page` is unsigned (the widget's `context`, or a product backend's), `token` is
 * signed in the customer's token (`tasuke_context`). Keyed by field key; only declared keys are ever read.
 */
export interface CustomFieldContextInput {
  readonly page: Readonly<Record<string, unknown>>;
  readonly token: Readonly<Record<string, unknown>>;
}

/** Q5: a CONTEXT TEXT is one line of up to 200 characters, a NUMBER a finite number, a SELECT one of its static options. */
function checkContextValue(field: Pick<CustomFieldDefinitionSnapshot, 'type' | 'options'>, value: unknown): Result<CheckedCustomFieldValue, CustomFieldValueProblem> {
  const checked = checkCustomFieldValue(field, value);
  if (checked.isErr()) return checked;
  const kept = checked.unwrap();
  if (field.type === CustomFieldType.TEXT && typeof kept.value === 'string' && characterCount(kept.value) > MAX_CONTEXT_TEXT_VALUE) return Err('TOO_LONG');
  return Ok(kept);
}

/**
 * The value an ACTIVE CONTEXT field keeps from a request (§8), or `undefined` to drop it: only through the channel of its declared `trust` (a PAGE field from `page`, a
 * TOKEN field from `token`), and only when it fits its type. Nothing here refuses the ticket, and nothing names the value (golden rule 7).
 */
export function contextValueOf(field: CustomFieldDefinitionSnapshot, input: CustomFieldContextInput): CheckedCustomFieldValue | undefined {
  if (field.archived || field.fill !== CustomFieldFill.CONTEXT || field.trust === null) return undefined;
  const channel = field.trust === CustomFieldTrust.TOKEN ? input.token : input.page;
  if (!Object.hasOwn(channel, field.key)) return undefined;
  const checked = checkContextValue(field, channel[field.key]);
  return checked.isOk() ? checked.unwrap() : undefined;
}
