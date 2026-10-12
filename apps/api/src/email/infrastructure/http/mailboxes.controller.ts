import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import {
  completeMailboxConnectionRequestSchema,
  mailboxAuthorizationSchema,
  mailboxConnectedSchema,
  mailboxCreatedSchema,
  mailboxListSchema,
  registerMailboxRequestSchema,
  updateMailboxRequestSchema,
} from '@tasuke/contracts';
import type { CompleteMailboxConnectionRequest, MailboxAuthorization, MailboxConnected, MailboxCreated, MailboxList, RegisterMailboxRequest, UpdateMailboxRequest } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ListMailboxes } from '../../application/list-mailboxes.js';
import { CompleteMailboxConnection, DisconnectMailbox, StartMailboxConnection } from '../../application/mailbox-connection.js';
import { RegisterMailbox } from '../../application/register-mailbox.js';
import { UpdateMailbox } from '../../application/update-mailbox.js';

/** The id of a mailbox in a path: any text up to a bound; what is not a mailbox's id is "not found" (404). */
const mailboxPath = z.object({ id: z.string().min(1).max(100) });
type MailboxPath = z.infer<typeof mailboxPath>;

const iso = (value: Date | null): string | null => (value === null ? null : value.toISOString());

/**
 * The support mailboxes of the organization over HTTP (ADR-0048 §2-3): the organization's administrator and the `PRODUCT_ADMIN` of a mailbox's product register
 * it, change it, connect it by the mailbox's own consent at Google and disconnect it. The guard only authenticates an agent; the use cases decide who may
 * (golden rule 9). The refresh token never leaves the API.
 */
@Controller({ version: '1' })
@UseGuards(AgentAuthGuard)
export class MailboxesController {
  constructor(
    private readonly listMailboxes: ListMailboxes,
    private readonly registerMailbox: RegisterMailbox,
    private readonly updateMailbox: UpdateMailbox,
    private readonly startConnection: StartMailboxConnection,
    private readonly completeConnection: CompleteMailboxConnection,
    private readonly disconnectMailbox: DisconnectMailbox,
  ) {}

  /** The mailboxes the agent manages, oldest first: every one for the organization's administrator, those of its products for a PRODUCT_ADMIN. */
  @Get('mailboxes')
  @ApiOk(mailboxListSchema)
  @ApiProblems(401, 403, 500)
  async list(@CurrentActor() actor: AgentActorRef): Promise<MailboxList> {
    const rows = orProblem(await this.listMailboxes.execute({ actor }));
    return { items: rows.map((row) => ({ ...row, aliases: [...row.aliases], connectedAt: iso(row.connectedAt), disconnectedAt: iso(row.disconnectedAt), lastSyncAt: iso(row.lastSyncAt) })) };
  }

  /**
   * Registers a mailbox, not connected yet: the mailbox of a product (one per product) or the default mailbox of the organization (`productId: null`, its mail
   * goes to triage). Its address and aliases must be free in the whole installation (409 `MAILBOX_ADDRESS_TAKEN`).
   */
  @Post('mailboxes')
  @ApiOk(mailboxCreatedSchema, { status: 201, description: 'The mailbox was registered, not connected yet' })
  @ApiProblems(401, 403, 409, 422, 500)
  async register(@Body({ schema: registerMailboxRequestSchema }) body: RegisterMailboxRequest, @CurrentActor() actor: AgentActorRef): Promise<MailboxCreated> {
    const { mailboxId } = orProblem(await this.registerMailbox.execute({ actor, address: body.address, productId: body.productId, ...(body.aliases === undefined ? {} : { aliases: body.aliases }), ...(body.plusAddressing === undefined ? {} : { plusAddressing: body.plusAddressing }), ...(body.mode === undefined ? {} : { mode: body.mode }) }));
    return { id: mailboxId };
  }

  /** Replaces the aliases of a mailbox and its subaddress option. The address never changes. */
  @Put('mailboxes/:id')
  @ApiNoContent({ description: 'The settings are the ones sent' })
  @ApiProblems(401, 404, 409, 422, 500)
  async update(@Param({ schema: mailboxPath }) path: MailboxPath, @Body({ schema: updateMailboxRequestSchema }) body: UpdateMailboxRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.updateMailbox.execute({ actor, mailboxId: path.id, aliases: body.aliases, plusAddressing: body.plusAddressing, ...(body.mode === undefined ? {} : { mode: body.mode }) }));
  }

  /**
   * Starts connecting a mailbox: where the panel sends the browser to consent AS THE MAILBOX at Google (scope `gmail.modify` only). Google comes back to the
   * installation's redirect URI (the panel's callback), which finishes with `POST /v1/mailbox-connections`. 409 when the installation has no OAuth client or no
   * master key to seal the token.
   */
  @Post('mailboxes/:id/connection')
  @HttpCode(200)
  @ApiOk(mailboxAuthorizationSchema)
  @ApiProblems(401, 404, 409, 500)
  async start(@Param({ schema: mailboxPath }) path: MailboxPath, @CurrentActor() actor: AgentActorRef): Promise<MailboxAuthorization> {
    const started = orProblem(await this.startConnection.execute({ actor, mailboxId: path.id }));
    return { authorizationUrl: started.authorizationUrl, expiresAt: started.expiresAt.toISOString() };
  }

  /**
   * Finishes connecting a mailbox with what Google sent back to the panel. The account that consented must be the mailbox (422 `MAILBOX_CONNECTION_FAILED`
   * otherwise, its grant revoked); a Google that cannot answer is 503. Intake starts from now.
   */
  @Post('mailbox-connections')
  @HttpCode(200)
  @ApiOk(mailboxConnectedSchema)
  @ApiProblems(401, 404, 409, 422, 503, 500)
  async complete(@Body({ schema: completeMailboxConnectionRequestSchema }) body: CompleteMailboxConnectionRequest, @CurrentActor() actor: AgentActorRef): Promise<MailboxConnected> {
    return orProblem(await this.completeConnection.execute({ actor, state: body.state, code: body.code }));
  }

  /** Disconnects a mailbox: the grant is revoked at Google, intake stops and replies wait until it is connected again. Idempotent. */
  @Delete('mailboxes/:id/connection')
  @ApiNoContent({ description: 'The mailbox is disconnected' })
  @ApiProblems(401, 404, 409, 500)
  async disconnect(@Param({ schema: mailboxPath }) path: MailboxPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.disconnectMailbox.execute({ actor, mailboxId: path.id }));
  }
}
