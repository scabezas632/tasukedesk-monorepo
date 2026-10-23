import { expect, it } from 'vitest';
import type { TicketSearchSettings } from '../../../application/ports/ticket-search-settings.js';

const ADMIN = '00000000-0000-7000-8000-00000000ad01';
const OTHER = '00000000-0000-7000-8000-00000000ad02';
const FIRST = new Date('2026-10-23T10:00:00.000Z');
const LATER = new Date('2026-10-23T11:00:00.000Z');

/** ADR-0082 §2: what every `TicketSearchSettings` keeps of the organization's engine. `run` executes in the tenant of the test. */
export function ticketSearchSettingsContract(make: () => Promise<TicketSearchSettings>, run: <T>(work: () => Promise<T>) => Promise<T> = (work) => work()): void {
  it('has nothing for an organization that never chose (the text indexes)', async () => {
    const settings = await make();

    expect(await run(() => settings.engine())).toBeUndefined();
  });

  it('keeps the last engine chosen, its instant and its author', async () => {
    const settings = await make();

    await run(async () => {
      await settings.chooseEngine('atlas', FIRST, ADMIN);
      await settings.chooseEngine('text', LATER, OTHER);
    });

    expect(await run(() => settings.engine())).toEqual({ engine: 'text', updatedAt: LATER, updatedBy: OTHER });
  });
}
