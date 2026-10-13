import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import { ProductNotFoundError } from '../../../products/domain/product.errors.js';
import { TeamNotFoundError } from '../../../products/domain/team.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { ProductAdministrationNotAllowedError } from '../../../shared/kernel/product-access.errors.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { SlackChannelAdministrationNotAllowedError, SlackChannelNotAvailableError, SlackNotConnectedError, SlackUnavailableError } from '../../domain/slack.errors.js';
import { InMemorySlackChannelBindings } from '../../../../test/in-memory/in-memory-slack-channel-bindings.js';
import type { SlackChannel, SlackChannelDirectory, SlackTargetDirectory } from '../ports/slack-channels.js';
import { ChooseSlackChannel, GetSlackChannel, ListSlackChannels } from '../slack-channels.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000a2';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const NOW = new Date('2026-10-13T12:00:00.000Z');
const agentOf = (overrides: Partial<Extract<ActorRef, { type: 'AGENT' }>>): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: false, memberships: [], teamIds: [], ...overrides });
const tenantAdmin = agentOf({ tenantAdmin: true });
const productAdmin = agentOf({ agentId: '00000000-0000-7000-8000-00000000ad02', memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] });
const productAgent = agentOf({ agentId: '00000000-0000-7000-8000-00000000ad03', memberships: [{ productId: PRODUCT, role: 'AGENT' }] });
const otherAdmin = agentOf({ agentId: '00000000-0000-7000-8000-00000000ad04', memberships: [{ productId: OTHER_PRODUCT, role: 'PRODUCT_ADMIN' }] });

const SUPPORT: SlackChannel = { id: 'C0SUPPORT', name: 'soporte-ibu', isPrivate: false, external: false };
const PRIVATE: SlackChannel = { id: 'G0TECH', name: 'tecnologia', isPrivate: true, external: false };
const SHARED: SlackChannel = { id: 'C0SHARED', name: 'acme-compartido', isPrivate: false, external: true };

class FakeDirectory implements SlackChannelDirectory {
  connected = true;
  unavailable = false;
  channels: SlackChannel[] = [SUPPORT, PRIVATE, SHARED];
  private refusal(): Err<SlackNotConnectedError | SlackUnavailableError> | undefined {
    if (!this.connected) return Err(new SlackNotConnectedError());
    if (this.unavailable) return Err(new SlackUnavailableError());
    return undefined;
  }
  memberChannels(): Promise<Result<readonly SlackChannel[], SlackNotConnectedError | SlackUnavailableError>> {
    return Promise.resolve(this.refusal() ?? Ok(this.channels));
  }
  memberChannel(id: string): Promise<Result<Option<SlackChannel>, SlackNotConnectedError | SlackUnavailableError>> {
    const found = this.channels.find((channel) => channel.id === id);
    return Promise.resolve(this.refusal() ?? Ok(found === undefined ? None : Some(found)));
  }
}

const teams: SlackTargetDirectory = {
  productOf: (teamId) => Promise.resolve(teamId === TEAM ? PRODUCT : undefined),
  productExists: (productId) => Promise.resolve(productId === PRODUCT || productId === OTHER_PRODUCT),
};

/** ADR-0054 §8, docs/06: the Slack channel of each product, of each team and of the triage queue, chosen from the channels the bot was invited to. */
describe('choosing Slack channels', () => {
  let directory: FakeDirectory;
  let bindings: InMemorySlackChannelBindings;
  let list: ListSlackChannels;
  let get: GetSlackChannel;
  let choose: ChooseSlackChannel;

  beforeEach(() => {
    directory = new FakeDirectory();
    bindings = new InMemorySlackChannelBindings();
    list = new ListSlackChannels(directory);
    get = new GetSlackChannel(bindings, teams);
    choose = new ChooseSlackChannel(bindings, directory, teams, new FakeClock(NOW));
  });

  describe('the channels to choose from', () => {
    it('are the ones the bot is a member of, public and private, the shared ones flagged external', async () => {
      expect(expectOk(await list.execute({ actor: productAdmin }))).toEqual({ connected: true, channels: [SHARED, SUPPORT, PRIVATE].sort((a, b) => a.name.localeCompare(b.name)) });
    });

    it('are none, without an error, while Slack is not connected (ADR-0037)', async () => {
      directory.connected = false;

      expect(expectOk(await list.execute({ actor: tenantAdmin }))).toEqual({ connected: false, channels: [] });
    });

    it('cannot be read while Slack does not answer', async () => {
      directory.unavailable = true;

      expectErr(await list.execute({ actor: tenantAdmin }), SlackUnavailableError);
    });

    it('are for whoever chooses a channel: the organization administrator or a product administrator', async () => {
      expectErr(await list.execute({ actor: productAgent }), SlackChannelAdministrationNotAllowedError);
      expectOk(await list.execute({ actor: otherAdmin }));
    });
  });

  describe('the channel of a product', () => {
    const target = { kind: 'PRODUCT', productId: PRODUCT } as const;

    it('is chosen by its product administrator, with the name and the external flag Slack gives', async () => {
      const chosen = expectOk(await choose.execute({ actor: productAdmin, target, channelId: SHARED.id }));

      expect(chosen).toEqual({ channel: { id: SHARED.id, name: SHARED.name, external: true } });
      expect(expectOk(await get.execute({ actor: productAgent, target }))).toEqual(chosen);
      expect(bindings.all()).toEqual([{ key: `PRODUCT:${PRODUCT}`, channelId: SHARED.id, channelName: SHARED.name, external: true, updatedAt: NOW }]);
    });

    it('reads as none before one is chosen', async () => {
      expect(expectOk(await get.execute({ actor: productAgent, target }))).toEqual({ channel: null });
    });

    it('is cleared with null, even while Slack is disconnected', async () => {
      expectOk(await choose.execute({ actor: productAdmin, target, channelId: SUPPORT.id }));
      directory.connected = false;

      expect(expectOk(await choose.execute({ actor: productAdmin, target, channelId: null }))).toEqual({ channel: null });
      expect(bindings.all()).toEqual([]);
    });

    it.each([
      ['a channel the bot was not invited to', 'C0NOTMEMBER'],
      ['something that is not a channel id', 'soporte-ibu'],
      ['a direct message', 'D0DIRECT'],
    ])('refuses %s', async (_, channelId) => {
      expectErr(await choose.execute({ actor: productAdmin, target, channelId }), SlackChannelNotAvailableError);
      expect(bindings.all()).toEqual([]);
    });

    it('cannot choose one while Slack is not connected', async () => {
      directory.connected = false;

      expectErr(await choose.execute({ actor: productAdmin, target, channelId: SUPPORT.id }), SlackNotConnectedError);
    });

    it.each([
      ['an agent of the product', productAgent],
      ['the administrator of another product', otherAdmin],
      ['the organization administrator without a role in it (ADR-0017)', tenantAdmin],
    ])('is refused to %s', async (_, actor) => {
      expectErr(await choose.execute({ actor, target, channelId: SUPPORT.id }), ProductAdministrationNotAllowedError);
    });

    it('says nothing of a product the organization does not have, even to whoever claims a role in it', async () => {
      const ghost = '00000000-0000-7000-8000-0000000000ff';
      const claimant = agentOf({ memberships: [{ productId: ghost, role: 'PRODUCT_ADMIN' }] });

      expectErr(await get.execute({ actor: claimant, target: { kind: 'PRODUCT', productId: ghost } }), ProductNotFoundError);
      expectErr(await choose.execute({ actor: claimant, target: { kind: 'PRODUCT', productId: ghost }, channelId: SUPPORT.id }), ProductNotFoundError);
      expect(bindings.all()).toEqual([]);
    });

    it('is read by the members of the product only', async () => {
      expectErr(await get.execute({ actor: otherAdmin, target }), ProductAdministrationNotAllowedError);
    });
  });

  describe('the channel of a team', () => {
    const target = { kind: 'TEAM', teamId: TEAM } as const;

    it('is chosen by the administrator of the team\'s product', async () => {
      expectOk(await choose.execute({ actor: productAdmin, target, channelId: PRIVATE.id }));

      expect(expectOk(await get.execute({ actor: productAgent, target }))).toEqual({ channel: { id: PRIVATE.id, name: PRIVATE.name, external: false } });
      expect(bindings.all()[0]?.key).toBe(`TEAM:${TEAM}`);
    });

    it('is refused to the administrator of another product, and says nothing of a team that does not exist', async () => {
      expectErr(await choose.execute({ actor: otherAdmin, target, channelId: PRIVATE.id }), ProductAdministrationNotAllowedError);
      expectErr(await choose.execute({ actor: productAdmin, target: { kind: 'TEAM', teamId: '00000000-0000-7000-8000-0000000000ff' }, channelId: PRIVATE.id }), TeamNotFoundError);
      expectErr(await get.execute({ actor: productAdmin, target: { kind: 'TEAM', teamId: 'not-an-id' } }), TeamNotFoundError);
    });
  });

  describe('the triage channel', () => {
    const target = { kind: 'TRIAGE' } as const;

    it('is the organization administrator\'s (a platform setting, docs/06)', async () => {
      expectOk(await choose.execute({ actor: tenantAdmin, target, channelId: SUPPORT.id }));

      expect(expectOk(await get.execute({ actor: tenantAdmin, target }))).toEqual({ channel: { id: SUPPORT.id, name: SUPPORT.name, external: false } });
      expectErr(await choose.execute({ actor: productAdmin, target, channelId: SUPPORT.id }), InsufficientRoleError);
      expectErr(await get.execute({ actor: productAdmin, target }), InsufficientRoleError);
    });
  });
});
