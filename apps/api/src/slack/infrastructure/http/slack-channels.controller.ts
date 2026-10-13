import { Body, Controller, Get, Header, Param, Put, UseGuards } from '@nestjs/common';
import { chooseSlackChannelRequestSchema, chosenSlackChannelSchema, slackChannelListSchema } from '@tasuke/contracts';
import type { ChooseSlackChannelRequest, ChosenSlackChannel, SlackChannelList } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { SingleModeGuard } from '../../../installation/infrastructure/http/single-mode.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ChooseSlackChannel, GetSlackChannel, ListSlackChannels } from '../../application/slack-channels.js';

const productPath = z.object({ productId: z.string().min(1).max(100) });
const teamPath = z.object({ teamId: z.string().min(1).max(100) });

/**
 * The Slack channels of the organization (docs/06, ADR-0054 §8): the ones to choose from, and the one chosen for each product (a thread per ticket), each
 * team (a thread per escalation) and the triage queue. Who reads and who chooses is decided by the use cases (golden rule 9); 422
 * `SLACK_CHANNEL_NOT_AVAILABLE` for a channel the bot is not in, 409 `SLACK_NOT_CONNECTED` without a Slack app, 503 `SLACK_UNAVAILABLE`.
 */
@Controller({ version: '1' })
@UseGuards(AgentAuthGuard)
export class SlackChannelsController {
  constructor(
    private readonly listSlackChannels: ListSlackChannels,
    private readonly getSlackChannel: GetSlackChannel,
    private readonly chooseSlackChannel: ChooseSlackChannel,
  ) {}

  /** The public and private channels the bot was invited to, Slack Connect ones flagged `external`; none while Slack is not connected. */
  @Get('slack/channels')
  @Header('Cache-Control', 'no-store')
  @ApiOk(slackChannelListSchema, { description: 'The channels the bot is a member of, to choose from' })
  @ApiProblems(401, 403, 500, 503)
  async channels(@CurrentActor() actor: AgentActorRef): Promise<SlackChannelList> {
    const view = orProblem(await this.listSlackChannels.execute({ actor }));
    return { connected: view.connected, channels: [...view.channels] };
  }

  /** The channel of the product, where each of its tickets gets a thread. Read by its members. */
  @Get('products/:productId/slack-channel')
  @ApiOk(chosenSlackChannelSchema, { description: 'The Slack channel of the product, or null' })
  @ApiProblems(401, 403, 500)
  async productChannel(@Param({ schema: productPath }) path: z.infer<typeof productPath>, @CurrentActor() actor: AgentActorRef): Promise<ChosenSlackChannel> {
    return orProblem(await this.getSlackChannel.execute({ actor, target: { kind: 'PRODUCT', productId: path.productId } }));
  }

  /** Chooses (or with `null` clears) the channel of the product. Its PRODUCT_ADMIN only. */
  @Put('products/:productId/slack-channel')
  @ApiOk(chosenSlackChannelSchema, { description: 'The Slack channel of the product from now on' })
  @ApiProblems(401, 403, 409, 422, 500, 503)
  async chooseProductChannel(@Param({ schema: productPath }) path: z.infer<typeof productPath>, @Body({ schema: chooseSlackChannelRequestSchema }) body: ChooseSlackChannelRequest, @CurrentActor() actor: AgentActorRef): Promise<ChosenSlackChannel> {
    return orProblem(await this.chooseSlackChannel.execute({ actor, target: { kind: 'PRODUCT', productId: path.productId }, channelId: body.channelId }));
  }

  /** The channel of the team, where each escalation to it gets a thread. Read by the members of its product. */
  @Get('teams/:teamId/slack-channel')
  @ApiOk(chosenSlackChannelSchema, { description: 'The Slack channel of the team, or null' })
  @ApiProblems(401, 403, 404, 500)
  async teamChannel(@Param({ schema: teamPath }) path: z.infer<typeof teamPath>, @CurrentActor() actor: AgentActorRef): Promise<ChosenSlackChannel> {
    return orProblem(await this.getSlackChannel.execute({ actor, target: { kind: 'TEAM', teamId: path.teamId } }));
  }

  /** Chooses (or with `null` clears) the channel of the team. The PRODUCT_ADMIN of its product only. */
  @Put('teams/:teamId/slack-channel')
  @ApiOk(chosenSlackChannelSchema, { description: 'The Slack channel of the team from now on' })
  @ApiProblems(401, 403, 404, 409, 422, 500, 503)
  async chooseTeamChannel(@Param({ schema: teamPath }) path: z.infer<typeof teamPath>, @Body({ schema: chooseSlackChannelRequestSchema }) body: ChooseSlackChannelRequest, @CurrentActor() actor: AgentActorRef): Promise<ChosenSlackChannel> {
    return orProblem(await this.chooseSlackChannel.execute({ actor, target: { kind: 'TEAM', teamId: path.teamId }, channelId: body.channelId }));
  }
}

/** The triage channel (docs/06, ADR-0018), a platform setting of the «Instalación» page: the organization administrator's, single mode only. */
@Controller({ path: 'installation/slack/triage-channel', version: '1' })
@UseGuards(SingleModeGuard, AgentAuthGuard)
export class SlackTriageChannelController {
  constructor(
    private readonly getSlackChannel: GetSlackChannel,
    private readonly chooseSlackChannel: ChooseSlackChannel,
  ) {}

  @Get()
  @ApiOk(chosenSlackChannelSchema, { description: 'The Slack channel where tickets in triage are announced, or null' })
  @ApiProblems(401, 403, 404, 500)
  async get(@CurrentActor() actor: AgentActorRef): Promise<ChosenSlackChannel> {
    return orProblem(await this.getSlackChannel.execute({ actor, target: { kind: 'TRIAGE' } }));
  }

  @Put()
  @ApiOk(chosenSlackChannelSchema, { description: 'The triage channel from now on' })
  @ApiProblems(401, 403, 404, 409, 422, 500, 503)
  async choose(@Body({ schema: chooseSlackChannelRequestSchema }) body: ChooseSlackChannelRequest, @CurrentActor() actor: AgentActorRef): Promise<ChosenSlackChannel> {
    return orProblem(await this.chooseSlackChannel.execute({ actor, target: { kind: 'TRIAGE' }, channelId: body.channelId }));
  }
}
