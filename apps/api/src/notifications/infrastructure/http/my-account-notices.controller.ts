import { Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { accountNoticeListSchema, listMyNotificationsQuerySchema, unreadNotificationCountSchema } from '@tasuke/contracts';
import type { AccountNoticeList, ListMyNotificationsQuery as WireListQuery, UnreadNotificationCount } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { CountMyUnreadAccountNotices, ListMyAccountNotices, MarkAccountNoticeRead } from '../../application/my-account-notices.js';
import type { NoticeNames } from '../../domain/agent-notification.js';

/** The id of a notice in a path. Any text up to a bound: what is not an account notice's id is "not found" (404), the same as an id that does not exist. */
const noticePath = z.object({ id: z.string().min(1).max(100) });
type NoticePath = z.infer<typeof noticePath>;
const written = ({ names, more }: NoticeNames) => ({ names: [...names], more });

/**
 * ADR-0102 §3.6: the notices without a ticket of the agent who asks (`AGENT_RENAMED`, `AGENT_AVATAR_REMOVED`, and `MAINTENANCE_DUE` and `INCIDENT_DRAFTED` of ADR-0173, and `PERSONAL_DATA_REQUEST_DUE` and `PERSONAL_DATA_ERASURE` of ADR-0191), under `/v1/me`.
 * Additive next to `/v1/me/notifications`, whose ticket fields are required: the panel's bell merges both. The agent guard authenticates and builds the actor, the use
 * cases decide (golden rule 9): an agent only ever reads and marks their own. Customers, API keys and no credentials are a 401.
 */
@Controller({ path: 'me/account-notices', version: '1' })
@UseGuards(AgentAuthGuard)
export class MyAccountNoticesController {
  constructor(
    private readonly listMyAccountNotices: ListMyAccountNotices,
    private readonly countMyUnread: CountMyUnreadAccountNotices,
    private readonly markAccountNoticeRead: MarkAccountNoticeRead,
  ) {}

  /** The agent's account notices, newest first, a page at a time (limit 1 to 100, 25 by default, and the cursor the previous page answered), with the unread ones counted up to `MAX_UNREAD_ACCOUNT_NOTICES`. */
  @Get()
  @ApiOk(accountNoticeListSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Query({ schema: listMyNotificationsQuerySchema }) query: WireListQuery, @CurrentActor() actor: AgentActorRef): Promise<AccountNoticeList> {
    const page = orProblem(
      await this.listMyAccountNotices.execute({
        actor,
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      }),
    );
    return {
      items: page.items.map(({ incident, ...row }) => ({
        ...row,
        ...(incident === undefined ? {} : { incident: { bulletinId: incident.bulletinId, components: written(incident.components), groups: written(incident.groups), since: incident.since.toISOString() } }),
        createdAt: row.createdAt.toISOString(),
        readAt: row.readAt === null ? null : row.readAt.toISOString(),
      })),
      nextCursor: page.nextCursor,
      unreadCount: page.unreadCount,
    };
  }

  /** How many unread account notices the agent has, up to `MAX_UNREAD_ACCOUNT_NOTICES`: what the bell polls next to the ticket notices' count. */
  @Get('unread-count')
  @ApiOk(unreadNotificationCountSchema)
  @ApiProblems(401, 403, 500)
  async unreadCount(@CurrentActor() actor: AgentActorRef): Promise<UnreadNotificationCount> {
    return orProblem(await this.countMyUnread.execute({ actor }));
  }

  /** One account notice read. Idempotent. Another agent's notice, a notice of a ticket and an unknown id are a 404. */
  @Post(':id/read')
  @ApiNoContent({ description: 'The account notice is read' })
  @ApiProblems(401, 403, 404, 500)
  async markRead(@Param({ schema: noticePath }) path: NoticePath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.markAccountNoticeRead.execute({ actor, notificationId: path.id }));
  }
}
