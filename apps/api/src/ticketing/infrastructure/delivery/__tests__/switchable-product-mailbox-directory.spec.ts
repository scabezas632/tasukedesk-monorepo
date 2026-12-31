import { describe, expect, it } from 'vitest';
import type { ProductMailboxDirectory } from '../../../application/ports/product-mailbox.directory.js';
import { SwitchableProductMailboxDirectory } from '../switchable-product-mailbox-directory.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const every: ProductMailboxDirectory = { hasConnectedMailbox: () => Promise.resolve(true), addressOf: () => Promise.resolve('soporte@acme.example.com') };

describe('SwitchableProductMailboxDirectory (the mailboxes a move asks the e-mail context about, ADR-0095 §2)', () => {
  it('fails closed until the e-mail context plugs its directory in: no product has a mailbox, so no e-mail ticket moves', async () => {
    const switchable = new SwitchableProductMailboxDirectory();
    expect(await switchable.hasConnectedMailbox(PRODUCT)).toBe(false);
    expect(await switchable.addressOf(PRODUCT)).toBeNull();
  });

  it('answers what the plugged directory answers once it is in', async () => {
    const switchable = new SwitchableProductMailboxDirectory();
    switchable.use(every);
    expect(await switchable.hasConnectedMailbox(PRODUCT)).toBe(true);
    expect(await switchable.addressOf(PRODUCT)).toBe('soporte@acme.example.com');
  });
});
