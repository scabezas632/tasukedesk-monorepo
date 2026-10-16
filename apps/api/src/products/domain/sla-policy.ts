import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { InvalidSlaPolicyNameError } from './product.errors.js';
import { copySlaTargets } from './product-sla.js';
import type { SlaTargets } from './product-sla.js';

/** ADR-0060 §8.5: how many SLA policies a product keeps. */
export const MAX_SLA_POLICIES = 20;
/** ADR-0060 §8.4: a policy name has 1 to 60 characters. */
export const MAX_SLA_POLICY_NAME = 60;
/** ADR-0060 §8.1: the name of the policy a product is born with, and of the one the targets of a product stored before ADR-0060 become. */
export const DEFAULT_SLA_POLICY_NAME = 'Estándar';

/** ADR-0060 §2: a policy owns targets only; the calendar, the ON_HOLD pause and the switch stay the product's. */
export type SlaPolicyTargets = SlaTargets;

/** ADR-0060 §1: a named SLA policy of a product. Its name is configuration chosen by an administrator, not personal data, and never goes into an event. */
export interface SlaPolicy extends SlaPolicyTargets {
  readonly id: string;
  readonly name: string;
}

/** ADR-0060 §1: the policies of a product, in the order they were created, and which one is the default (exactly one, always one of them). */
export interface SlaPolicySet {
  readonly defaultPolicyId: string;
  readonly policies: readonly SlaPolicy[];
}

/** Trimmed and in one Unicode form (NFC), as it is stored. */
const cleanName = (name: string): string => name.trim().normalize('NFC');

/** ADR-0060 §8.4: what makes two policy names "the same name" in a product: letter case, surrounding blanks and the Unicode form of accents do not count. */
export const slaPolicyNameKey = (name: string): string => cleanName(name).toLowerCase();

/** ADR-0060 §8.4: the stored form of a name, 1 to 60 characters once trimmed. The error never repeats the name. */
export function parseSlaPolicyName(name: string): Result<string, InvalidSlaPolicyNameError> {
  const clean = cleanName(name);
  return clean === '' || characterCount(clean) > MAX_SLA_POLICY_NAME ? Err(new InvalidSlaPolicyNameError()) : Ok(clean);
}

/** ADR-0060 §8.1: the single default policy «Estándar» with `targets`, identified by `id` (the product's own id: stable for a product stored before the policies). */
export function initialSlaPolicySet(id: string, targets: SlaPolicyTargets): SlaPolicySet {
  return { defaultPolicyId: id, policies: [{ id, name: DEFAULT_SLA_POLICY_NAME, ...copySlaTargets(targets) }] };
}

/** A deep copy: the policies are plain data, so a copy shares nothing with the aggregate's state. */
export function copySlaPolicySet(set: SlaPolicySet): SlaPolicySet {
  return { defaultPolicyId: set.defaultPolicyId, policies: set.policies.map((policy) => ({ id: policy.id, name: policy.name, ...copySlaTargets(policy) })) };
}
