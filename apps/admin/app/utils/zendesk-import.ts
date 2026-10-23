import type { ZendeskConnection, ZendeskImportItem, ZendeskImportRun, ZendeskImportSetup } from '@tasuke/sdk';
import { problemCode, problemField, problemMessageKey, problemReason } from './problem';

/** The steps of «Importar desde Zendesk» (ADR-0079 §1), in their order: connect, map, preview, first pass, cutover and finish. */
export const WIZARD_STEPS = ['connect', 'map', 'preview', 'import', 'cutover', 'finish'] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];
export const isWizardStep = (value: unknown): value is WizardStep => typeof value === 'string' && (WIZARD_STEPS as readonly string[]).includes(value);

/** An item of a run's report keyed by its Zendesk id, so the paged list can tell rows apart. */
export type ZendeskItemRow = ZendeskImportItem & { readonly id: string };

/** How often the page asks for an active run (ADR-0079 §5: every few seconds while it is active). */
export const RUN_POLL_MS = 3000;

/** What the API says of the import of the organization: the wizard's state lives there, never in the page (ADR-0079 §5). */
export interface WizardFacts {
  readonly connection: ZendeskConnection | null;
  readonly setup: ZendeskImportSetup | null;
  /** The run the page opens on: the active one, else the newest, else none. */
  readonly run: ZendeskImportRun | null;
  /** Whether a real import completed: the cutover pass resumes from its cursor (ADR-0079 §6). */
  readonly hasCompletedImport: boolean;
}

export const isRunActive = (run: ZendeskImportRun | null | undefined): boolean => run !== null && run !== undefined && (run.state === 'QUEUED' || run.state === 'RUNNING');

/** A preview (dry run), a first pass from a start time, or the cutover pass, which resumes from the cursor of a complete import. */
export type RunKind = 'preview' | 'import' | 'cutover';
export const runKind = (run: ZendeskImportRun): RunKind => (run.dryRun ? 'preview' : run.start.kind === 'CURSOR' ? 'cutover' : 'import');

/**
 * ADR-0079 §7: the migration finished and is read-only history until the organization connects again (a connection made after the finish opens the wizard anew, as the API
 * decides for a save).
 */
export function isMigrationFinished(facts: Pick<WizardFacts, 'connection' | 'setup'>): boolean {
  const finishedAt = facts.setup?.finishedAt ?? null;
  if (finishedAt === null) return false;
  return facts.connection === null || Date.parse(facts.connection.connectedAt) <= Date.parse(finishedAt);
}

/**
 * The steps the administrator can open now. A finished migration is read-only history: its summary, and a new connection to import again. Otherwise the mapping needs a connection, the runs need a mapping with a
 * brand, and the finish needs no run in progress (the API refuses it then). The API still decides every call.
 */
export function availableSteps(facts: WizardFacts): WizardStep[] {
  if (isMigrationFinished(facts)) return ['connect', 'finish'];
  if (facts.connection === null) return ['connect'];
  const runs: WizardStep[] = facts.setup?.complete === true ? ['preview', 'import', 'cutover'] : [];
  return ['connect', 'map', ...runs, ...(isRunActive(facts.run) ? [] : (['finish'] as const))];
}

/** The step the page opens on, from the state the API keeps: the step of the active run wherever it was started, else the next thing to do. */
export function initialStep(facts: WizardFacts): WizardStep {
  if (isMigrationFinished(facts)) return 'finish';
  if (facts.connection === null) return 'connect';
  if (facts.run !== null && isRunActive(facts.run)) return runKind(facts.run);
  if (facts.setup?.complete !== true) return 'map';
  if (facts.run === null || facts.run.dryRun) return 'preview';
  return facts.hasCompletedImport ? 'cutover' : 'import';
}

type Translate = (key: string, params?: Record<string, unknown>) => string;

/**
 * The sentence for a failed call of the import, chosen by the Problem Details code and its structured members (never `title` or `detail`): why Zendesk refused the credentials
 * (`reason`), which section of the mapping Tasuke refused and why (`field`, `reason`), then the words of the import for its own codes, then the panel's, then the generic one.
 */
export function zendeskProblemText(error: unknown, t: Translate, has: (key: string) => boolean): string {
  const code = problemCode(error);
  const reason = problemReason(error);
  if (code === 'ZENDESK_CONNECTION_REFUSED') {
    const key = `zendeskImport.errors.ZENDESK_CONNECTION_REFUSED.${reason ?? 'default'}`;
    return t(has(key) ? key : 'zendeskImport.errors.ZENDESK_CONNECTION_REFUSED.default');
  }
  if (code === 'ZENDESK_IMPORT_SETUP_REFUSED') {
    const sectionKey = `zendeskImport.sections.${problemField(error) ?? ''}`;
    const key = `zendeskImport.errors.ZENDESK_IMPORT_SETUP_REFUSED.${reason ?? 'default'}`;
    return t(has(key) ? key : 'zendeskImport.errors.ZENDESK_IMPORT_SETUP_REFUSED.default', { section: has(sectionKey) ? t(sectionKey) : t('zendeskImport.sections.mapping') });
  }
  const own = `zendeskImport.errors.${code}`;
  return t(/^[A-Z][A-Z0-9_]*$/.test(code) && has(own) ? own : problemMessageKey(code, has));
}

/**
 * An action of the wizard: the call, then its success or its failure said once, then (only after a success) the reads that follow it. Those reads run inside this
 * handling: one that fails neither escapes as a rejection nor turns a done action into a failure (each read shows its own state). True when the call was done.
 */
export async function runZendeskAction<T>(
  call: () => Promise<T>,
  handlers: { readonly success: (answer: T) => void; readonly failure: (error: unknown) => void; readonly after?: () => Promise<unknown> },
): Promise<boolean> {
  let answer: T;
  try {
    answer = await call();
  } catch (error) {
    handlers.failure(error);
    return false;
  }
  handlers.success(answer);
  try {
    await handlers.after?.();
  } catch {
    // the read shows its own failure where it is used
  }
  return true;
}
