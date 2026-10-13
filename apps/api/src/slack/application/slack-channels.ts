import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import { ProductNotFoundError } from '../../products/domain/product.errors.js';
import { TeamNotFoundError } from '../../products/domain/team.errors.js';
import { hasAtLeast, isTenantAdmin, roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { ProductMemberReadPolicy } from '../../shared/kernel/product-member-read.policy.js';
import { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { SlackChannelAdministrationNotAllowedError, SlackChannelNotAvailableError } from '../domain/slack.errors.js';
import type { SlackNotConnectedError, SlackUnavailableError } from '../domain/slack.errors.js';
import { isSlackChannelId, slackChannelKeyOf } from '../domain/slack-channel-binding.js';
import type { SlackChannelBinding, SlackChannelTarget } from '../domain/slack-channel-binding.js';
import type { SlackChannel, SlackChannelBindings, SlackChannelDirectory, SlackTargetDirectory } from './ports/slack-channels.js';

const isProductAdmin = (actor: ActorRef, productId: string): boolean => actor.type === 'AGENT' && roleIn(actor, productId).map((role) => hasAtLeast(role, 'PRODUCT_ADMIN')).unwrapOr(false);
const memberRead = new ProductMemberReadPolicy();

/** The channel as the panel shows it: never more than what the picker showed. */
export interface ChosenSlackChannel {
  readonly channel: { readonly id: string; readonly name: string; readonly external: boolean } | null;
}

const viewOf = (binding: SlackChannelBinding | undefined): ChosenSlackChannel => ({ channel: binding === undefined ? null : { id: binding.channelId, name: binding.channelName, external: binding.external } });

type TargetError = ProductAdministrationNotAllowedError | InsufficientRoleError | TeamNotFoundError | ProductNotFoundError;

/**
 * Who may read and who may choose the channel of a target, and its canonical form. A product's or a team's channel is configuration of the product: read
 * by its members (ADR-0038), chosen by its PRODUCT_ADMIN (ADR-0017: the organization administrator without a role in it does not run it). The triage
 * channel is a platform setting (docs/06): the organization administrator's. Roles come from Tasuke, never from Slack (golden rule 9).
 */
async function authorize(actor: ActorRef, target: SlackChannelTarget, access: 'READ' | 'CHOOSE', teams: SlackTargetDirectory): Promise<Result<SlackChannelTarget, TargetError>> {
  if (target.kind === 'TRIAGE') return isTenantAdmin(actor) ? Ok(target) : Err(new InsufficientRoleError('TENANT_ADMIN'));
  let productId: string | undefined;
  let canonical: SlackChannelTarget;
  if (target.kind === 'PRODUCT') {
    productId = canonicalUuid(target.productId);
    if (productId === undefined) return Err(new ProductAdministrationNotAllowedError(access === 'READ' ? 'PRODUCT_MEMBER' : 'PRODUCT_ADMIN'));
    canonical = { kind: 'PRODUCT', productId };
  } else {
    const teamId = canonicalUuid(target.teamId);
    productId = teamId === undefined ? undefined : await teams.productOf(teamId);
    if (teamId === undefined || productId === undefined) return Err(new TeamNotFoundError(teamId ?? 'unknown'));
    canonical = { kind: 'TEAM', teamId };
  }
  if (access === 'READ') {
    const read = memberRead.check(actor, productId);
    if (read.isErr()) return read;
  } else if (!isProductAdmin(actor, productId)) return Err(new ProductAdministrationNotAllowedError('PRODUCT_ADMIN'));
  // After the policy, so a non-member learns nothing: a role that names a product the organization does not have (ADR-0030) reaches nothing.
  if (target.kind === 'PRODUCT' && !(await teams.productExists(productId))) return Err(new ProductNotFoundError(productId));
  return Ok(canonical);
}

/**
 * The channels the bot is a member of, to choose from (public and private, the Slack Connect ones flagged `external`), sorted by name. While Slack is not
 * connected there are none, which is not an error (ADR-0037). For whoever chooses a channel: the organization administrator or a product administrator.
 */
export class ListSlackChannels {
  constructor(private readonly directory: SlackChannelDirectory) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<{ readonly connected: boolean; readonly channels: readonly SlackChannel[] }, SlackChannelAdministrationNotAllowedError | SlackUnavailableError>> {
    const actor = query.actor;
    const chooses = isTenantAdmin(actor) || (actor.type === 'AGENT' && actor.memberships.some((membership) => hasAtLeast(membership.role, 'PRODUCT_ADMIN')));
    if (!chooses) return Err(new SlackChannelAdministrationNotAllowedError());
    const channels = await this.directory.memberChannels();
    if (channels.isErr()) {
      const error = channels.unwrapErr();
      return error.code === 'SLACK_NOT_CONNECTED' ? Ok({ connected: false, channels: [] }) : Err(error);
    }
    return Ok({ connected: true, channels: [...channels.unwrap()].sort((a, b) => a.name.localeCompare(b.name, 'en')) });
  }
}

/** The channel chosen for a product, a team or the triage queue, `null` before one is. */
export class GetSlackChannel {
  constructor(
    private readonly bindings: SlackChannelBindings,
    private readonly teams: SlackTargetDirectory,
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly target: SlackChannelTarget }): Promise<Result<ChosenSlackChannel, TargetError>> {
    const target = await authorize(query.actor, query.target, 'READ', this.teams);
    if (target.isErr()) return target;
    return Ok(viewOf(await this.bindings.find(slackChannelKeyOf(target.unwrap()))));
  }
}

export type ChooseSlackChannelError = TargetError | SlackNotConnectedError | SlackUnavailableError | SlackChannelNotAvailableError;

/**
 * Chooses the channel of a target by the id the picker gave, or clears it with `null` (always possible, connected or not). Slack is asked about the channel
 * at once: it must exist, not be archived and have the bot as a member (the manifest has no `chat:write.public`: the bot only writes where it was invited);
 * its name and whether it is shared with another organization are kept as Slack says. A shared (`external`) channel may be chosen: it receives the
 * public-safe messages only (ADR-0054 §8). Choosing again replaces the channel; threads already posted stay where they are.
 */
export class ChooseSlackChannel {
  constructor(
    private readonly bindings: SlackChannelBindings,
    private readonly directory: SlackChannelDirectory,
    private readonly teams: SlackTargetDirectory,
    private readonly clock: Clock,
  ) {}

  async execute(command: { readonly actor: ActorRef; readonly target: SlackChannelTarget; readonly channelId: string | null }): Promise<Result<ChosenSlackChannel, ChooseSlackChannelError>> {
    const target = await authorize(command.actor, command.target, 'CHOOSE', this.teams);
    if (target.isErr()) return target;
    const key = slackChannelKeyOf(target.unwrap());
    if (command.channelId === null) {
      await this.bindings.remove(key);
      return Ok({ channel: null });
    }
    if (!isSlackChannelId(command.channelId)) return Err(new SlackChannelNotAvailableError());
    const found = await this.directory.memberChannel(command.channelId);
    if (found.isErr()) return found;
    if (found.unwrap().isNone()) return Err(new SlackChannelNotAvailableError());
    const channel = found.unwrap().unwrap();
    const binding: SlackChannelBinding = { key, channelId: channel.id, channelName: channel.name, external: channel.external, updatedAt: this.clock.now() };
    await this.bindings.put(binding);
    return Ok(viewOf(binding));
  }
}
