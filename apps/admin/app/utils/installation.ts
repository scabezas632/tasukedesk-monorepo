import type { FirstSteps, InstallationFinding } from '@tasuke/sdk';

type Status = InstallationFinding['status'];

/** One check of the install diagnosis (ADR-0052 §5) as the page shows it: its title, its worst outcome and every finding it had, in the order `doctor` ran them. */
export interface InstallationCheck {
  readonly check: string;
  readonly title: string;
  readonly status: Status;
  readonly findings: readonly InstallationFinding[];
}

/** Worst first: a failure outweighs a warning, a warning a pass, and a pass a skip (a check skips only what it could not run). */
const SEVERITY: Readonly<Record<string, number>> = { fail: 3, warn: 2, ok: 1, skip: 0 };

export function checksOf(findings: readonly InstallationFinding[]): InstallationCheck[] {
  const checks = new Map<string, { title: string; findings: InstallationFinding[] }>();
  for (const item of findings) {
    const entry = checks.get(item.check) ?? { title: item.title, findings: [] };
    entry.findings.push(item);
    checks.set(item.check, entry);
  }
  return [...checks].map(([check, { title, findings: items }]) => ({
    check,
    title,
    findings: items,
    status: items.reduce<Status>((worst, item) => ((SEVERITY[item.status] ?? 0) > (SEVERITY[worst] ?? 0) ? item.status : worst), 'skip'),
  }));
}

const isAddress = (value: string): boolean => /^https?:\/\//.test(value);

/** The facts no sentence of a finding says: an address is offered to copy (the redirect URIs to authorize), anything else is said as text. */
export function copyableFacts(facts: InstallationFinding['facts']): Array<{ key: string; copy: string[]; text: string | undefined }> {
  return Object.entries(facts).map(([key, value]) => {
    const values = Array.isArray(value) ? value.map(String) : [String(value)];
    return values.length > 0 && values.every(isAddress) ? { key, copy: values, text: undefined } : { key, copy: [], text: values.join(', ') };
  });
}

/** The steps this panel knows, in order: a step a newer API adds is not shown until the panel knows what to say of it. */
export const KNOWN_STEPS = ['CREATE_PRODUCT', 'CONNECT_MAILBOX', 'ENABLE_JIT', 'REVIEW_TRIAGE', 'INVITE_AGENTS'] as const;
export type KnownStep = (typeof KNOWN_STEPS)[number];
export const isKnownStep = (id: string): id is KnownStep => (KNOWN_STEPS as readonly string[]).includes(id);

/** Where each step is done. JIT is done on the first steps page itself (one click) or, for a provider of the environment, by its variables; the providers page shows them all. */
export const STEP_LINKS: Readonly<Record<KnownStep, string>> = {
  CREATE_PRODUCT: '/platform/products',
  CONNECT_MAILBOX: '/platform/mailboxes',
  ENABLE_JIT: '/platform/identity-providers',
  REVIEW_TRIAGE: '/triage',
  INVITE_AGENTS: '/platform/agents',
};

export function pendingSteps(steps: FirstSteps): number {
  return steps.steps.filter((step) => isKnownStep(step.id) && !step.done).length;
}
