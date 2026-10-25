import { Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { agentNotificationListSchema, listMyNotificationsQuerySchema, unreadNotificationCountSchema } from '@tasuke/contracts';
import type { AgentNotificationList, ListMyNotificationsQuery as WireListMyNotificationsQuery, UnreadNotificationCount } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { CountMyUnreadNotifications, ListMyNotifications, MarkAllNotificationsRead, MarkNotificationRead } from '../../application/my-notifications.js';

/** The id of a notice in a path. Any text up to a bound: what is not a notice's id is "not found" (404), the same as an id that does not exist. */
const notificationPath = z.object({ id: z.string().min(1).max(100) });
type NotificationPath = z.infer<typeof notificationPath>;

/**
 * The personal notices of the agent who asks (SP-17), under `/v1/me`: the panel's bell. An adapter like the others (golden rule 3): the agent guard authenticates and
 * builds the actor, the use cases decide (golden rule 9): an agent only ever reads and marks their own notices, and only those of tickets they may still see.
 * Customers, API keys and no credentials are a 401.
 */
@Controller({ path: 'me/notifications', version: '1' })
@UseGuards(AgentAuthGuard)
export class MyNotificationsController {
  constructor(
    private readonly listMyNotifications: ListMyNotifications,
    private readonly countMyUnread: CountMyUnreadNotifications,
    private readonly markNotificationRead: MarkNotificationRead,
    private readonly markAllNotificationsRead: MarkAllNotificationsRead,
  ) {}

  /** The agent's notices, newest first, a page at a time (limit 1 to 100, 25 by default, and the cursor the previous page answered), with every unread one counted. */
  @Get()
  @ApiOk(agentNotificationListSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Query({ schema: listMyNotificationsQuerySchema }) query: WireListMyNotificationsQuery, @CurrentActor() actor: AgentActorRef): Promise<AgentNotificationList> {
    const page = orProblem(
      await this.listMyNotifications.execute({
        actor,
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
      }),
    );
    return {
      // `automation` only on an AUTOMATION_NOTICE (ADR-0085 §3): every other notice keeps the shape it had.
      items: page.items.map(({ automation, ...row }) => ({ ...row, ...(automation === null ? {} : { automation }), createdAt: row.createdAt.toISOString(), readAt: row.readAt === null ? null : row.readAt.toISOString() })),
      nextCursor: page.nextCursor,
      unreadCount: page.unreadCount,
    };
  }

  /** How many unread notices the agent has: what the bell polls while the panel is open. */
  @Get('unread-count')
  @ApiOk(unreadNotificationCountSchema)
  @ApiProblems(401, 403, 500)
  async unreadCount(@CurrentActor() actor: AgentActorRef): Promise<UnreadNotificationCount> {
    return orProblem(await this.countMyUnread.execute({ actor }));
  }

  /** One notice read. Idempotent. Another agent's notice, one of a ticket the agent no longer sees and an unknown id are a 404. */
  @Post(':id/read')
  @ApiNoContent({ description: 'The notification is read' })
  @ApiProblems(401, 403, 404, 422, 500)
  async markRead(@Param({ schema: notificationPath }) path: NotificationPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.markNotificationRead.execute({ actor, notificationId: path.id }));
  }

  /** Every notice of the agent read. Idempotent. */
  @Post('read-all')
  @ApiNoContent({ description: 'Every notification of the agent is read' })
  @ApiProblems(401, 403, 500)
  async markAllRead(@CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.markAllNotificationsRead.execute({ actor }));
  }
}
