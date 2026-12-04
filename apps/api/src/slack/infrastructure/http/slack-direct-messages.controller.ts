import { Controller, Get, Header, UseGuards } from '@nestjs/common';
import { slackDirectMessagesAvailabilitySchema } from '@tasuke/contracts';
import type { SlackDirectMessagesAvailability } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetMySlackDirectMessages } from '../../application/slack-direct-message-availability.js';

/**
 * ADR-0140 §3, §5: whether the signed-in agent can receive the direct messages of their notices (the panel disables the Slack column of their profile when not, with the
 * reason). About the agent themself only, so any signed-in agent asks; 503 `SLACK_UNAVAILABLE` when Slack cannot be reached. Never cached by a client: it follows Slack.
 */
@Controller({ path: 'me/slack-direct-messages', version: '1' })
@UseGuards(AgentAuthGuard)
export class SlackDirectMessagesController {
  constructor(private readonly availability: GetMySlackDirectMessages) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOk(slackDirectMessagesAvailabilitySchema, { description: 'Whether the agent can receive direct messages of Slack: AVAILABLE, ORGANIZATION_OFF (the organization has no Slack app or did not turn them on) or NO_SLACK_USER (no Slack user has their e-mail)' })
  @ApiProblems(401, 403, 500, 503)
  async read(@CurrentActor() actor: AgentActorRef): Promise<SlackDirectMessagesAvailability> {
    return orProblem(await this.availability.execute({ actor }));
  }
}
