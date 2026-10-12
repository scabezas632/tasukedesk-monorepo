import { DoctorStatus } from './doctor-finding.js';
import type { DoctorFinding, FactValue } from './doctor-finding.js';
import { CHECK_TITLES, NOTES, PROBLEMS } from './doctor-messages.js';
import type { NoteMessage, ProblemMessage } from './doctor-messages.js';

export interface ReportOptions {
  /** `helm test`: warnings alone exit 0 (a pending migration must not fail the release's test); a failure still exits 1. */
  readonly allowWarnings: boolean;
}

/** The last line of the report, for scripts and CI: `DOCTOR_SUMMARY {json}`. */
export interface DoctorSummary {
  readonly status: 'ok' | 'warn' | 'fail';
  readonly exitCode: 0 | 1 | 2;
  readonly counts: Readonly<Record<DoctorStatus, number>>;
  readonly problems: ReadonlyArray<{ readonly check: string; readonly status: DoctorStatus; readonly code: string }>;
}

/** 1 when any check failed, 2 when only warnings (0 with `allowWarnings`), 0 otherwise. Skipped checks never count. */
export function exitCodeOf(findings: readonly DoctorFinding[], options: Partial<ReportOptions> = {}): 0 | 1 | 2 {
  if (findings.some((item) => item.status === DoctorStatus.FAIL)) return 1;
  if (findings.some((item) => item.status === DoctorStatus.WARN)) return options.allowWarnings === true ? 0 : 2;
  return 0;
}

export function summaryOf(findings: readonly DoctorFinding[], options: ReportOptions): DoctorSummary {
  const counts = { ok: 0, warn: 0, fail: 0, skip: 0 };
  for (const item of findings) counts[item.status] += 1;
  const status = counts.fail > 0 ? 'fail' : counts.warn > 0 ? 'warn' : 'ok';
  const problems = findings.filter((item) => item.status === DoctorStatus.WARN || item.status === DoctorStatus.FAIL).map(({ check, status: itemStatus, code }) => ({ check, status: itemStatus, code }));
  return { status, exitCode: exitCodeOf(findings, options), counts, problems };
}

const LABELS: Readonly<Record<DoctorStatus, string>> = { ok: '[OK]   ', warn: '[AVISO]', fail: '[FALLA]', skip: '[--]   ' };
const INDENT = '        ';

function messageOf(code: string): NoteMessage | ProblemMessage | undefined {
  return (PROBLEMS as Record<string, ProblemMessage>)[code] ?? (NOTES as Record<string, NoteMessage>)[code];
}

function factLines(facts: Readonly<Record<string, FactValue>>): string[] {
  return Object.entries(facts).flatMap(([key, value]) => {
    if (!Array.isArray(value)) return [`${INDENT}${key}: ${String(value)}`];
    if (value.length === 0) return [`${INDENT}${key}: —`];
    return [`${INDENT}${key}:`, ...value.map((item) => `${INDENT}  - ${item}`)];
  });
}

function findingLines(item: DoctorFinding): string[] {
  const facts = item.facts ?? {};
  const message = messageOf(item.code);
  // The facts the sentences read are the ones they say: recorded exactly, by key, so a fact is never hidden because its value happens to appear in a sentence.
  const read = new Set<string>();
  const tracked = new Proxy(facts, {
    get(target, key) {
      if (typeof key === 'string') read.add(key);
      return Reflect.get(target, key) as unknown;
    },
  });
  const text = message === undefined ? item.code : message.text(tracked);
  const lines = [`${LABELS[item.status]} ${CHECK_TITLES[item.check]}: ${text} (${item.code})`];
  if (message !== undefined && 'cause' in message && (item.status === DoctorStatus.WARN || item.status === DoctorStatus.FAIL)) {
    lines.push(`${INDENT}Causa: ${message.cause(tracked)}`, `${INDENT}Solución: ${message.fix(tracked)}`);
  }
  const unsaid = Object.fromEntries(Object.entries(facts).filter(([key]) => !read.has(key)));
  return [...lines, ...factLines(unsaid)];
}

/** The human report (Spanish, for the operator), then one machine summary line. Facts are names and numbers only: no secret value ever reaches a finding. */
export function formatReport(findings: readonly DoctorFinding[], options: ReportOptions): string {
  const summary = summaryOf(findings, options);
  const { ok, warn, fail, skip } = summary.counts;
  return [
    'Tasuke Desk: diagnóstico de la instalación (doctor)',
    '',
    ...findings.flatMap(findingLines),
    '',
    `Resultado: ${fail} con falla, ${warn} con aviso, ${ok} bien, ${skip} omitidas.`,
    `DOCTOR_SUMMARY ${JSON.stringify(summary)}`,
    '',
  ].join('\n');
}
