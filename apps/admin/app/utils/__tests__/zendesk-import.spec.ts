import { describe, expect, it } from 'vitest';
import { i18n } from '../../test-support/setup';
import { aConnection, aRun, aSetup } from '../../test-support/zendesk';
import { availableSteps, initialStep, isMigrationFinished, isRunActive, runKind, runZendeskAction, stepStatuses, zendeskProblemText } from '../zendesk-import';
import type { WizardFacts } from '../zendesk-import';

const SETUP = aSetup();
const facts = (overrides: Partial<WizardFacts> = {}): WizardFacts => ({ connection: aConnection(), setup: SETUP, run: null, hasCompletedImport: false, ...overrides });

describe('a run of the import', () => {
  it('is active while it is queued or running, and over once completed, failed or cancelled', () => {
    expect(isRunActive(aRun({ state: 'QUEUED' }))).toBe(true);
    expect(isRunActive(aRun({ state: 'RUNNING' }))).toBe(true);
    for (const state of ['COMPLETED', 'FAILED', 'CANCELLED'] as const) expect(isRunActive(aRun({ state }))).toBe(false);
    expect(isRunActive(null)).toBe(false);
  });

  it('is a preview, a first pass from a start time, or the cutover pass that resumes from a cursor', () => {
    expect(runKind(aRun({ dryRun: true }))).toBe('preview');
    expect(runKind(aRun())).toBe('import');
    expect(runKind(aRun({ start: { kind: 'CURSOR' } }))).toBe('cutover');
  });
});

describe('what each step of the wizard says of itself', () => {
  const NOT_SAVED = { ...SETUP, complete: false };
  const FINISHED = { ...SETUP, finishedAt: '2026-10-24T09:00:00.000Z' };
  const OVER = { finishedAt: '2026-10-23T13:00:00.000Z' };

  it('names what each step waits for before anything is connected', () => {
    const statuses = stepStatuses(facts({ connection: null, setup: null }));

    expect(statuses.connect).toEqual({ kind: 'open', reason: 'notConnected' });
    expect(statuses.map).toEqual({ kind: 'waiting', reason: 'needsConnection' });
    expect(statuses.preview).toEqual({ kind: 'waiting', reason: 'needsConnection' });
    expect(statuses.import).toEqual({ kind: 'waiting', reason: 'needsConnection' });
    expect(statuses.cutover).toEqual({ kind: 'waiting', reason: 'needsConnection' });
    expect(statuses.finish).toEqual({ kind: 'waiting', reason: 'needsConnection' });
  });

  it('asks for the connection first on the runs of a disconnected account, whatever it did before', () => {
    const done = aRun({ state: 'COMPLETED', ...OVER });

    const statuses = stepStatuses(facts({ connection: null, run: done, hasCompletedImport: true }), { runs: [done] });

    for (const step of ['map', 'preview', 'import', 'cutover', 'finish'] as const) expect(statuses[step]).toEqual({ kind: 'waiting', reason: 'needsConnection' });
  });

  // DisconnectZendesk does not refuse during a run, which stays active until its next batch fails with CONNECTION_UNAVAILABLE: the step says so, though the wizard no longer offers it.
  it('keeps saying a run is under way when the account is disconnected meanwhile, on that step only', () => {
    const statuses = stepStatuses(facts({ connection: null, run: aRun() }));

    expect(availableSteps(facts({ connection: null, run: aRun() }))).toEqual(['connect']);
    expect(statuses.import).toEqual({ kind: 'running', reason: 'running' });
    expect(statuses.preview).toEqual({ kind: 'waiting', reason: 'needsConnection' });
    expect(statuses.cutover).toEqual({ kind: 'waiting', reason: 'needsConnection' });
    expect(statuses.finish).toEqual({ kind: 'waiting', reason: 'needsConnection' });
    expect(stepStatuses(facts({ connection: null, run: aRun({ state: 'QUEUED', dryRun: true }) })).preview).toEqual({ kind: 'running', reason: 'running' });
    expect(stepStatuses(facts({ connection: null, run: aRun({ start: { kind: 'CURSOR' } }) })).cutover).toEqual({ kind: 'running', reason: 'running' });
  });

  it('keeps saying a run is under way when the mapping stops being complete meanwhile', () => {
    expect(stepStatuses(facts({ setup: NOT_SAVED, run: aRun() })).import).toEqual({ kind: 'running', reason: 'running' });
  });

  it('names the mapping, then the import, as what the runs wait for once connected', () => {
    const statuses = stepStatuses(facts({ setup: null }));

    expect(statuses.preview).toEqual({ kind: 'waiting', reason: 'needsMapping' });
    expect(statuses.import).toEqual({ kind: 'waiting', reason: 'needsMapping' });
    expect(statuses.cutover).toEqual({ kind: 'waiting', reason: 'needsImport' });
  });

  it('says the connection is done, and that the finish stays open, while the mapping is not saved', () => {
    const statuses = stepStatuses(facts({ setup: NOT_SAVED }));

    expect(statuses.connect).toEqual({ kind: 'done', reason: 'done' });
    expect(statuses.map).toEqual({ kind: 'open', reason: 'notSaved' });
    expect(statuses.preview.kind).toBe('waiting');
    expect(statuses.finish).toEqual({ kind: 'open', reason: 'available' });
  });

  it('does not call a connection done when its last test failed', () => {
    const statuses = stepStatuses(facts({ connection: aConnection({ lastTest: { at: '2026-10-23T10:00:00.000Z', outcome: 'UNAUTHORIZED' } }) }));

    expect(statuses.connect).toEqual({ kind: 'attention', reason: 'connectionFailed' });
  });

  it('counts the unmapped brands while the mapping is open, whether it is saved or not', () => {
    expect(stepStatuses(facts({ setup: NOT_SAVED }), { unmappedBrands: 3 }).map).toEqual({ kind: 'attention', reason: 'unmappedBrands', count: 3 });
    expect(stepStatuses(facts(), { unmappedBrands: 1 }).map).toEqual({ kind: 'attention', reason: 'unmappedBrands', count: 1 });
    expect(stepStatuses(facts(), { unmappedBrands: 0 }).map).toEqual({ kind: 'done', reason: 'done' });
    expect(stepStatuses(facts()).map).toEqual({ kind: 'done', reason: 'done' });
  });

  it('offers the runs of a saved mapping, and waits for an import before the cutover', () => {
    const statuses = stepStatuses(facts());

    expect(statuses.preview).toEqual({ kind: 'open', reason: 'available' });
    expect(statuses.import).toEqual({ kind: 'open', reason: 'available' });
    expect(statuses.cutover).toEqual({ kind: 'waiting', reason: 'needsImport' });
  });

  it('says a run is in progress on its own step, and that the finish waits for it', () => {
    const statuses = stepStatuses(facts({ run: aRun() }));

    expect(statuses.import).toEqual({ kind: 'running', reason: 'running' });
    expect(statuses.preview).toEqual({ kind: 'open', reason: 'available' });
    expect(statuses.finish).toEqual({ kind: 'waiting', reason: 'runActive' });
    expect(stepStatuses(facts({ run: aRun({ state: 'QUEUED', dryRun: true }) })).preview).toEqual({ kind: 'running', reason: 'running' });
  });

  it('reads the done, failed and cancelled runs of each kind from the newest one', () => {
    const import_ = aRun({ id: 'import', state: 'COMPLETED', ...OVER });
    const preview = aRun({ id: 'preview', state: 'FAILED', dryRun: true, ...OVER });
    const cutover = aRun({ id: 'cutover', state: 'CANCELLED', start: { kind: 'CURSOR' }, ...OVER });

    const statuses = stepStatuses(facts({ run: cutover, hasCompletedImport: true }), { runs: [cutover, preview, import_] });

    expect(statuses.import).toEqual({ kind: 'done', reason: 'done' });
    expect(statuses.preview).toEqual({ kind: 'attention', reason: 'failed' });
    expect(statuses.cutover).toEqual({ kind: 'open', reason: 'cancelled' });
  });

  it('keeps the first pass done when a later attempt was cancelled, and offers the cutover after it', () => {
    const later = aRun({ id: 'later', state: 'CANCELLED', ...OVER });
    const first = aRun({ id: 'first', state: 'COMPLETED', ...OVER });

    const statuses = stepStatuses(facts({ run: later, hasCompletedImport: true }), { runs: [later, first] });

    expect(statuses.import).toEqual({ kind: 'done', reason: 'done' });
    expect(statuses.cutover).toEqual({ kind: 'open', reason: 'available' });
  });

  it('no longer calls a preview done once the mapping was saved after it, while a real import stays done', () => {
    const preview = aRun({ id: 'preview', state: 'COMPLETED', dryRun: true, finishedAt: '2026-10-23T13:00:00.000Z' });
    const imported = aRun({ id: 'import', state: 'COMPLETED', finishedAt: '2026-10-23T14:00:00.000Z' });
    const before = { ...SETUP, updatedAt: '2026-10-23T12:00:00.000Z' };
    const after = { ...SETUP, updatedAt: '2026-10-23T15:00:00.000Z' };

    expect(stepStatuses(facts({ setup: before, run: preview }), { runs: [preview] }).preview).toEqual({ kind: 'done', reason: 'done' });
    const changed = stepStatuses(facts({ setup: after, run: imported, hasCompletedImport: true }), { runs: [imported, preview] });
    expect(changed.preview).toEqual({ kind: 'attention', reason: 'mappingChanged' });
    expect(changed.import).toEqual({ kind: 'done', reason: 'done' });
  });

  it('no longer calls a preview done when the mapping was saved while it ran, since the API allows that', () => {
    const preview = aRun({ state: 'COMPLETED', dryRun: true, queuedAt: '2026-10-23T12:00:00.000Z', finishedAt: '2026-10-23T13:00:00.000Z' });

    const during = stepStatuses(facts({ setup: { ...SETUP, updatedAt: '2026-10-23T12:30:00.000Z' }, run: preview }), { runs: [preview] });
    const before = stepStatuses(facts({ setup: { ...SETUP, updatedAt: '2026-10-23T11:59:00.000Z' }, run: preview }), { runs: [preview] });

    expect(during.preview).toEqual({ kind: 'attention', reason: 'mappingChanged' });
    expect(before.preview).toEqual({ kind: 'done', reason: 'done' });
  });

  it('closes every step but the summary and a new connection once the migration finished', () => {
    const statuses = stepStatuses(facts({ connection: null, setup: FINISHED, hasCompletedImport: true }));

    expect(statuses.connect).toEqual({ kind: 'open', reason: 'available' });
    expect(statuses.finish).toEqual({ kind: 'done', reason: 'done' });
    for (const step of ['map', 'preview', 'import', 'cutover'] as const) expect(statuses[step]).toEqual({ kind: 'waiting', reason: 'migrationFinished' });
  });

  it('never calls a step open that the wizard does not offer', () => {
    const done = aRun({ state: 'COMPLETED', ...OVER });
    const cases = [facts({ connection: null, setup: null }), facts({ connection: null, run: done, hasCompletedImport: true }), facts({ setup: NOT_SAVED }), facts({ run: aRun() }), facts(), facts({ connection: null, setup: FINISHED })];
    for (const state of cases) {
      const statuses = stepStatuses(state);
      const offered = availableSteps(state);
      for (const step of ['connect', 'map', 'preview', 'import', 'cutover', 'finish'] as const) {
        if (!offered.includes(step)) expect(statuses[step].kind, step).toBe('waiting');
      }
    }
  });
});

describe('the steps of the wizard (ADR-0079 §1)', () => {
  it('offer only the connection until Zendesk is connected', () => {
    expect(availableSteps(facts({ connection: null, setup: null }))).toEqual(['connect']);
  });

  it('offer the mapping once connected, and the runs and the finish once a mapping with a brand is saved', () => {
    expect(availableSteps(facts({ setup: null }))).toEqual(['connect', 'map', 'finish']);
    expect(availableSteps(facts({ setup: { ...SETUP, complete: false } }))).toEqual(['connect', 'map', 'finish']);
    expect(availableSteps(facts())).toEqual(['connect', 'map', 'preview', 'import', 'cutover', 'finish']);
  });

  it('do not offer the finish while a run is active', () => {
    expect(availableSteps(facts({ run: aRun() }))).not.toContain('finish');
  });

  it('offer the read-only summary and a new connection once the migration finished, and the whole wizard again once connected anew', () => {
    const finished = { ...SETUP, finishedAt: '2026-10-24T09:00:00.000Z' };
    expect(availableSteps(facts({ connection: null, setup: finished }))).toEqual(['connect', 'finish']);
    expect(isMigrationFinished(facts({ connection: aConnection({ connectedAt: '2026-10-24T09:00:00.000Z' }), setup: finished }))).toBe(true);
    const reconnected = facts({ connection: aConnection({ connectedAt: '2026-10-25T08:00:00.000Z' }), setup: finished });
    expect(isMigrationFinished(reconnected)).toBe(false);
    expect(availableSteps(reconnected)).toEqual(['connect', 'map', 'preview', 'import', 'cutover', 'finish']);
  });
});

describe('the step the wizard opens on (ADR-0079 §5: the progress lives in the database)', () => {
  it('opens on the connection, then the mapping, then the preview', () => {
    expect(initialStep(facts({ connection: null, setup: null }))).toBe('connect');
    expect(initialStep(facts({ setup: null }))).toBe('map');
    expect(initialStep(facts())).toBe('preview');
  });

  it('opens on the step of the run that is active, whoever started it and wherever', () => {
    expect(initialStep(facts({ run: aRun({ dryRun: true }) }))).toBe('preview');
    expect(initialStep(facts({ run: aRun() }))).toBe('import');
    expect(initialStep(facts({ run: aRun({ start: { kind: 'CURSOR' } }) }))).toBe('cutover');
  });

  it('opens after the last run: the import after a preview stays on the preview, a completed import moves on to the cutover', () => {
    expect(initialStep(facts({ run: aRun({ dryRun: true, state: 'COMPLETED' }) }))).toBe('preview');
    expect(initialStep(facts({ run: aRun({ state: 'FAILED' }) }))).toBe('import');
    expect(initialStep(facts({ run: aRun({ state: 'COMPLETED' }), hasCompletedImport: true }))).toBe('cutover');
  });

  it('opens on the summary once the migration finished', () => {
    expect(initialStep(facts({ connection: null, setup: { ...SETUP, finishedAt: '2026-10-24T09:00:00.000Z' } }))).toBe('finish');
  });
});

describe('the sentence of a refusal', () => {
  const t = i18n.global.t as unknown as (key: string, params?: Record<string, unknown>) => string;
  const te = (key: string): boolean => i18n.global.te(key);
  const problem = (data: Record<string, unknown>): unknown => ({ data: { data: data } });

  it('says why Zendesk refused the credentials, by the reason of the problem', () => {
    expect(zendeskProblemText(problem({ code: 'ZENDESK_CONNECTION_REFUSED', field: 'apiToken', reason: 'NOT_ADMIN' }), t, te)).toBe(t('zendeskImport.errors.ZENDESK_CONNECTION_REFUSED.NOT_ADMIN'));
    expect(zendeskProblemText(problem({ code: 'ZENDESK_CONNECTION_REFUSED', field: 'subdomain', reason: 'NOT_FOUND' }), t, te)).toBe(t('zendeskImport.errors.ZENDESK_CONNECTION_REFUSED.NOT_FOUND'));
    expect(zendeskProblemText(problem({ code: 'ZENDESK_CONNECTION_REFUSED' }), t, te)).toBe(t('zendeskImport.errors.ZENDESK_CONNECTION_REFUSED.default'));
  });

  it('names the section of the mapping Tasuke refused and why', () => {
    const text = zendeskProblemText(problem({ code: 'ZENDESK_IMPORT_SETUP_REFUSED', field: 'brands', reason: 'MAILBOX_NOT_CONNECTED' }), t, te);
    expect(text).toBe(t('zendeskImport.errors.ZENDESK_IMPORT_SETUP_REFUSED.MAILBOX_NOT_CONNECTED', { section: t('zendeskImport.sections.brands') }));
    expect(text).toContain(t('zendeskImport.sections.brands'));
  });

  it('has words of the import for its own codes, then the panel’s, then the generic ones', () => {
    expect(zendeskProblemText(problem({ code: 'SECRET_SEALING_NOT_CONFIGURED' }), t, te)).toBe(t('zendeskImport.errors.SECRET_SEALING_NOT_CONFIGURED'));
    expect(zendeskProblemText(problem({ code: 'ZENDESK_IMPORT_RUN_ALREADY_ACTIVE' }), t, te)).toBe(t('zendeskImport.errors.ZENDESK_IMPORT_RUN_ALREADY_ACTIVE'));
    expect(zendeskProblemText(problem({ code: 'INSUFFICIENT_ROLE' }), t, te)).toBe(t('errors.INSUFFICIENT_ROLE'));
    expect(zendeskProblemText(new Error('boom'), t, te)).toBe(t('errors.UNKNOWN'));
  });
});

// P5 review: the reads that follow an action ran outside its error handling: one that failed escaped as a rejection after the success was already said.
describe('an action of the wizard', () => {
  it('says the success, then runs the reads that follow it, and answers true', async () => {
    const said: string[] = [];
    const done = await runZendeskAction(() => Promise.resolve(7), { success: (answer) => said.push(`ok ${answer}`), failure: () => said.push('failed'), after: () => Promise.resolve(said.push('read')) });

    expect(done).toBe(true);
    expect(said).toEqual(['ok 7', 'read']);
  });

  it('says the failure and runs no read when the action is refused', async () => {
    const said: string[] = [];
    const done = await runZendeskAction(() => Promise.reject(new Error('refused')), { success: () => said.push('ok'), failure: () => said.push('failed'), after: () => Promise.resolve(said.push('read')) });

    expect(done).toBe(false);
    expect(said).toEqual(['failed']);
  });

  it('keeps a read that fails after a done action inside: no rejection, no failure said (the read shows its own state)', async () => {
    const said: string[] = [];
    const done = await runZendeskAction(() => Promise.resolve(1), { success: () => said.push('ok'), failure: () => said.push('failed'), after: () => Promise.reject(new Error('offline')) });

    expect(done).toBe(true);
    expect(said).toEqual(['ok']);
  });
});
