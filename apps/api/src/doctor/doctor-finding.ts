/** How one check of the installation came out. `skip`: it could not run (what it needs failed or does not apply); it never changes the exit code. */
export const DoctorStatus = {
  OK: 'ok',
  WARN: 'warn',
  FAIL: 'fail',
  SKIP: 'skip',
} as const;
export type DoctorStatus = (typeof DoctorStatus)[keyof typeof DoctorStatus];

/** The checks of `doctor`, in the order they run and print. */
export const DOCTOR_CHECKS = ['configuration', 'secrets', 'mongodb', 'databases', 'migrations', 'clock', 'attachments', 'antivirus', 'erasures', 'videos', 'captions', 'sign-in', 'mailboxes', 'public-url', 'customer-public-url', 'status-public-urls', 'academy-public-urls', 'widget'] as const;
export type DoctorCheck = (typeof DOCTOR_CHECKS)[number];

/** A fact a finding shows the operator: names, counts, versions, addresses of the installation. Never a secret value (a key, a password, a connection string). */
export type FactValue = string | number | boolean | readonly string[];
export type Facts = Readonly<Record<string, FactValue>>;

/** One outcome of a check: a stable `code` (what the message table and the machine summary key on) and the facts its message is written from. */
export interface DoctorFinding {
  readonly check: DoctorCheck;
  readonly status: DoctorStatus;
  readonly code: string;
  readonly facts?: Facts;
}

export function finding(check: DoctorCheck, status: DoctorStatus, code: string, facts?: Facts): DoctorFinding {
  return facts === undefined ? { check, status, code } : { check, status, code, facts };
}
