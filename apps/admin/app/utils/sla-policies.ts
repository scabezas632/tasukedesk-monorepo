import type { Company, CompanySlaAssignmentListItemsItem, CreateSlaPolicyRequest, SlaPolicy } from '@tasuke/sdk';
import { searchCompanies } from './companies';
import { problemCode } from './problem';
import { slaRefusal, targetsForm, targetsRequest } from './sla';
import type { SlaErrors, SlaProblem, SlaSection, SlaTargets, TargetsForm } from './sla';

/**
 * The SLA policies of a product (ADR-0060): named sets of targets, one of them the default, and the policy each company of the organization has in the product. The panel checks only the
 * shape the API takes (a name of 1 to 60 characters, whole minutes); unique names, the limit of 20 and the default that cannot be deleted are the API's to say.
 */
export const MAX_POLICIES = 20;
export const MAX_POLICY_NAME = 60;

export interface PolicyForm extends TargetsForm {
  name: string;
}

/** The form of a policy the API read: its name and a fresh copy of its targets. */
export const policyForm = (policy: Pick<SlaPolicy, 'name'> & SlaTargets): PolicyForm => ({ name: policy.name, ...targetsForm(policy) });
/** A new policy starts with no name and the targets of the default one, copied (ADR-0060 §8.1: «Estándar» is where a product starts). */
export const newPolicyForm = (defaults: SlaTargets): PolicyForm => ({ name: '', ...targetsForm(defaults) });

/** The name as the API stores it: trimmed and in one Unicode form, counted in characters. */
const cleanName = (name: string): string => name.trim().normalize('NFC');

/** The request that creates or replaces a policy, or the fields whose shape the API would refuse (the name under `name`). */
export function policyRequest(form: PolicyForm): { readonly ok: true; readonly request: CreateSlaPolicyRequest } | { readonly ok: false; readonly errors: SlaErrors } {
  const name = cleanName(form.name);
  const nameError = name === '' ? 'config.sla.policies.nameRequired' : [...name].length > MAX_POLICY_NAME ? 'config.sla.policies.nameTooLong' : undefined;
  const targets = targetsRequest(form);
  if (nameError === undefined && targets.ok) return { ok: true, request: { name, ...targets.targets } };
  return { ok: false, errors: { ...(nameError === undefined ? {} : { name: nameError }), ...(targets.ok ? {} : targets.errors) } };
}

/** Where a refusal of a policy is said: its name, a section of its targets, or only the form as a whole. */
export interface PolicyRefusal {
  readonly code: string;
  readonly section?: SlaSection | 'name';
  readonly problem?: SlaProblem;
}
const NAME_PROBLEMS: ReadonlySet<string> = new Set(['INVALID_SLA_POLICY_NAME', 'SLA_POLICY_NAME_TAKEN']);

/** What a failed policy call says: its code, and the field it belongs to when there is one. */
export function policyRefusal(error: unknown): PolicyRefusal {
  const code = problemCode(error);
  return NAME_PROBLEMS.has(code) ? { code, section: 'name' } : slaRefusal(error);
}

export type PolicyOutcome<T extends object = object> = ({ readonly ok: true } & T) | ({ readonly ok: false } & PolicyRefusal);

/** Whether the product can take one more policy (ADR-0060 §8.5). */
export const canAddPolicy = (policies: readonly unknown[]): boolean => policies.length < MAX_POLICIES;

type Api = (url: string, options: { method: string; body?: unknown }) => Promise<unknown>;
const productUrl = (productId: string): string => `/api/products/${encodeURIComponent(productId)}/sla`;

/** A call through the BFF whose refusal is an answer, never a rejection. */
async function attempt<T extends object>(call: () => Promise<T>): Promise<PolicyOutcome<T>> {
  try {
    return { ok: true, ...(await call()) };
  } catch (error) {
    return { ok: false, ...policyRefusal(error) };
  }
}

export const createPolicy = (api: Api, productId: string, request: CreateSlaPolicyRequest): Promise<PolicyOutcome<{ readonly id: string }>> =>
  attempt(async () => {
    const created = (await api(`${productUrl(productId)}/policies`, { method: 'POST', body: request })) as { id: string };
    return { id: created.id };
  });

export const updatePolicy = (api: Api, productId: string, policyId: string, request: CreateSlaPolicyRequest): Promise<PolicyOutcome> =>
  attempt(async () => {
    await api(`${productUrl(productId)}/policies/${encodeURIComponent(policyId)}`, { method: 'PUT', body: request });
    return {};
  });

/** ADR-0060 §8.2: the companies of a deleted policy get the default one. */
export const removePolicy = (api: Api, productId: string, policyId: string): Promise<PolicyOutcome> =>
  attempt(async () => {
    await api(`${productUrl(productId)}/policies/${encodeURIComponent(policyId)}`, { method: 'DELETE' });
    return {};
  });

export const setDefaultPolicy = (api: Api, productId: string, policyId: string): Promise<PolicyOutcome> =>
  attempt(async () => {
    await api(`${productUrl(productId)}/default-policy`, { method: 'PUT', body: { policyId } });
    return {};
  });

/** ADR-0060 §3: a company of the organization gets a policy of the product, or `null` for the default one. */
export const assignPolicy = (api: Api, productId: string, companyId: string, policyId: string | null): Promise<PolicyOutcome> =>
  attempt(async () => {
    await api(`${productUrl(productId)}/companies/${encodeURIComponent(companyId)}`, { method: 'PUT', body: { policyId } });
    return {};
  });

/** A company of the «Empresas» tab: its assigned policy, or `null` when the default one applies. */
export interface CompanyPolicyRow {
  readonly id: string;
  readonly name: string;
  readonly policyId: string | null;
}

/** Every company of the registry whose name or domain has what was typed (case and accents ignored), by name, with the policy assigned to it in the product. */
export function companyPolicyRows(companies: readonly Company[], assignments: readonly CompanySlaAssignmentListItemsItem[], query: string): CompanyPolicyRow[] {
  const assigned = new Map(assignments.map((row) => [row.companyId.toLowerCase(), row.policyId]));
  return searchCompanies(companies, query).map((company) => ({ id: company.id, name: company.name, policyId: assigned.get(company.id.toLowerCase()) ?? null }));
}
