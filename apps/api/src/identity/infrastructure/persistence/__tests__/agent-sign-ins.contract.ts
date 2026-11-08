import { beforeEach, describe, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { AgentSignIns, IdentitySignIn } from '../../../application/ports/agent-sign-ins.js';

const ADA = '00000000-0000-7000-8000-0000000000a1';
const GRACE = '00000000-0000-7000-8000-0000000000a2';
const NOBODY = '00000000-0000-7000-8000-0000000000a9';
const at = (minute: number): Date => new Date(Date.UTC(2026, 10, 7, 12, minute));
/** The adapters answer in no particular order: the tests read them by provider, then subject. */
const sorted = (rows: readonly IdentitySignIn[]): IdentitySignIn[] =>
  [...rows].sort((a, b) => a.provider.localeCompare(b.provider) || a.subject.localeCompare(b.subject));

/** What every adapter of `AgentSignIns` does (ADR-0102 §4.2), run against each one. */
export function agentSignInsContract(make: () => Promise<{ readonly signIns: AgentSignIns; readonly reset: () => Promise<void> }>): void {
  describe('the AgentSignIns contract', () => {
    let signIns: AgentSignIns;
    beforeEach(async () => {
      const made = await make();
      await made.reset();
      signIns = made.signIns;
    });

    it('answers the last sign-in of each identity of the agent, and none of another agent', async () => {
      await signIns.record(ADA, { provider: 'google', subject: 'g-1' }, at(1));
      await signIns.record(ADA, { provider: 'acme-sso', subject: 's-1' }, at(2));
      await signIns.record(GRACE, { provider: 'google', subject: 'g-2' }, at(3));
      expect(sorted(await signIns.of(ADA))).toEqual([
        { provider: 'acme-sso', subject: 's-1', at: at(2) },
        { provider: 'google', subject: 'g-1', at: at(1) },
      ]);
      expect(await signIns.of(NOBODY)).toEqual([]);
    });

    it('keeps one row per identity with the latest instant, whatever the order the sign-ins are noted in', async () => {
      await signIns.record(ADA, { provider: 'google', subject: 'g-1' }, at(5));
      await signIns.record(ADA, { provider: 'google', subject: 'g-1' }, at(9));
      await signIns.record(ADA, { provider: 'google', subject: 'g-1' }, at(7)); // a slower write of an earlier sign-in arrives last
      expect(await signIns.of(ADA)).toEqual([{ provider: 'google', subject: 'g-1', at: at(9) }]);
    });

    it('keeps two accounts of the agent at one provider apart by their subject', async () => {
      await signIns.record(ADA, { provider: 'google', subject: 'g-1' }, at(1));
      await signIns.record(ADA, { provider: 'google', subject: 'g-2' }, at(4));
      expect(sorted(await signIns.of(ADA))).toEqual([
        { provider: 'google', subject: 'g-1', at: at(1) },
        { provider: 'google', subject: 'g-2', at: at(4) },
      ]);
    });

    it('forgets the rows of the identities named and keeps the others; forgetting one without a row, or none, is no error', async () => {
      await signIns.record(ADA, { provider: 'google', subject: 'g-1' }, at(1));
      await signIns.record(ADA, { provider: 'acme-sso', subject: 's-1' }, at(2));
      await signIns.record(GRACE, { provider: 'google', subject: 'g-1' }, at(3));
      await signIns.forget(ADA, [{ provider: 'google', subject: 'g-1' }, { provider: 'gone', subject: 'x' }]);
      await signIns.forget(ADA, []);
      expect(await signIns.of(ADA)).toEqual([{ provider: 'acme-sso', subject: 's-1', at: at(2) }]);
      expect(await signIns.of(GRACE)).toEqual([{ provider: 'google', subject: 'g-1', at: at(3) }]);
    });

    it('keeps each organization to its own rows (ADR-0030)', async () => {
      await inTenant(OTHER_TENANT_ID, () => signIns.record(GRACE, { provider: 'google', subject: 'g-2' }, at(6)));
      expect(await signIns.of(GRACE)).toEqual([]);
      await signIns.forget(GRACE, [{ provider: 'google', subject: 'g-2' }]);
      expect(await inTenant(OTHER_TENANT_ID, () => signIns.of(GRACE))).toEqual([{ provider: 'google', subject: 'g-2', at: at(6) }]);
    });
  });
}
