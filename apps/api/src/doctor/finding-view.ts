import { DoctorStatus } from './doctor-finding.js';
import type { DoctorCheck, DoctorFinding, Facts } from './doctor-finding.js';
import { CHECK_TITLES, NOTES, PROBLEMS } from './doctor-messages.js';
import type { NoteMessage, ProblemMessage } from './doctor-messages.js';

/**
 * One finding as the person installing Tasuke Desk reads it, the same in the `doctor` report and on the panel's «Instalación» page (ADR-0052 §5): the check's title, the
 * sentence of its code, its cause and fix when it is a problem, and the facts no sentence says (listed after it). Text only from the message table: never a secret.
 */
export interface FindingView {
  readonly check: DoctorCheck;
  readonly status: DoctorStatus;
  readonly code: string;
  readonly title: string;
  readonly text: string;
  readonly cause: string | undefined;
  readonly fix: string | undefined;
  /** The facts the sentences above do not read: shown below them. */
  readonly facts: Facts;
}

function messageOf(code: string): NoteMessage | ProblemMessage | undefined {
  return (PROBLEMS as Record<string, ProblemMessage>)[code] ?? (NOTES as Record<string, NoteMessage>)[code];
}

export function describeFinding(item: DoctorFinding): FindingView {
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
  const problem = message !== undefined && 'cause' in message && (item.status === DoctorStatus.WARN || item.status === DoctorStatus.FAIL);
  const cause = problem ? message.cause(tracked) : undefined;
  const fix = problem ? message.fix(tracked) : undefined;
  const unsaid = Object.fromEntries(Object.entries(facts).filter(([key]) => !read.has(key)));
  return { check: item.check, status: item.status, code: item.code, title: CHECK_TITLES[item.check], text, cause, fix, facts: unsaid };
}
