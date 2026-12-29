/** Somebody of the company of the demo's customer, and what they did in the academy (ADR-0170 §10). Fictional people only. */
export interface DemoPerson {
  readonly id: string;
  /** `null` when their product sends none. */
  readonly name: string | null;
  /** The day they completed each path (`b…`), each course (`f…`) and each article (`e…`), by the last four digits of its id in `demo-articles.ts`. */
  readonly completed: Readonly<Record<string, string>>;
  /** The day they passed the exam of each. */
  readonly passed: Readonly<Record<string, string>>;
}

const id = (last: string): string => `0198f0c1-7b2e-7c3a-9d41-00000000${last}`;

/** By name, as the API lists them. Íñigo passed the exam of a course that has an article more since. */
export const DEMO_PEOPLE: readonly DemoPerson[] = [
  {
    id: id('9001'),
    name: 'Andrea Muñoz',
    completed: { b001: '2026-12-21', b002: '2026-12-21', f001: '2026-12-18', e006: '2026-12-14', e001: '2026-12-15', e007: '2026-12-15', e004: '2026-12-18', f002: '2026-12-21', e010: '2026-12-20', e011: '2026-12-21', e009: '2026-12-22' },
    passed: { f001: '2026-12-18', e009: '2026-12-22' },
  },
  { id: id('9002'), name: 'Benjamín Tapia', completed: { e006: '2026-12-16' }, passed: {} },
  { id: id('9003'), name: 'Catalina Vergara-Santibáñez Echeverría', completed: { b002: '2026-12-11', f002: '2026-12-11', e010: '2026-12-10', e011: '2026-12-11' }, passed: {} },
  { id: id('9004'), name: 'Diego Ñanculef', completed: { e009: '2026-12-19' }, passed: { e009: '2026-12-19' } },
  { id: id('9005'), name: 'Francisca Oyarzún', completed: { e006: '2026-12-03', e001: '2026-12-04' }, passed: {} },
  { id: id('9006'), name: 'Íñigo Paredes', completed: { e006: '2026-11-28', e001: '2026-11-28', e007: '2026-11-30' }, passed: { f001: '2026-11-30' } },
  { id: id('9007'), name: null, completed: { e012: '2026-12-09' }, passed: {} },
];
