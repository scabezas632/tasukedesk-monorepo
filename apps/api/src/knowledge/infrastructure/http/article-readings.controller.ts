import { Controller, Delete, Get, HttpCode, Param, UseGuards } from '@nestjs/common';
import { readerDataListSchema, ticketArticleReadingListSchema } from '@tasuke/contracts';
import type { ReaderDataList, TicketArticleReadingList } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { EraseReader, ListReaderData, ListTicketReadings } from '../../application/article-readings.js';

const pathId = z.string().min(1).max(100);
const ticketPath = z.object({ ticketId: pathId });
type TicketPath = z.infer<typeof ticketPath>;
const readerPath = z.object({ contactId: pathId });
type ReaderPath = z.infer<typeof readerPath>;
const productReaderPath = z.object({ productId: pathId, contactId: pathId });
type ProductReaderPath = z.infer<typeof productReaderPath>;

/** What the customers read of the academy over HTTP (ADR-0170 §4, §10). Agents only: never a customer token nor a product API key. */
@Controller({ path: 'knowledge', version: '1' })
export class ArticleReadingsController {
  constructor(
    private readonly listReadings: ListTicketReadings,
    private readonly listData: ListReaderData,
    private readonly eraseReader: EraseReader,
  ) {}

  /**
   * The articles the customer opened in the day before the ticket, the last one first, for whoever reads the ticket: anybody with a role in Desk in its product. Empty for any other ticket,
   * one that does not exist included. A ticket learns of them a moment after it opens.
   */
  @Get('tickets/:ticketId/readings')
  @UseGuards(AgentAuthGuard)
  @ApiOk(ticketArticleReadingListSchema)
  @ApiProblems(401, 403, 500)
  async ofTicket(@Param({ schema: ticketPath }) path: TicketPath, @CurrentActor() actor: AgentActorRef): Promise<TicketArticleReadingList> {
    return { items: (await this.listReadings.execute({ actor, ticketId: path.ticketId })).map((reading) => ({ ...reading, readAt: reading.readAt.toISOString() })) };
  }

  /** How much the academy keeps of a customer in each product the caller administers. Empty when it keeps nothing, and for whoever administers none. */
  @Get('readers/:contactId')
  @UseGuards(AgentAuthGuard)
  @ApiOk(readerDataListSchema)
  @ApiProblems(401, 403, 500)
  async reader(@Param({ schema: readerPath }) path: ReaderPath, @CurrentActor() actor: AgentActorRef): Promise<ReaderDataList> {
    return { items: (await this.listData.execute({ actor, contactId: path.contactId })).map((data) => ({ ...data })) };
  }

  /** Erases, for good, everything the academy of the product keeps of a customer. Whoever administers the product; nothing to erase is the same 204. */
  @Delete('products/:productId/readers/:contactId')
  @HttpCode(204)
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The academy of the product keeps nothing of the customer' })
  @ApiProblems(401, 403, 500)
  async erase(@Param({ schema: productReaderPath }) path: ProductReaderPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.eraseReader.execute({ actor, productId: path.productId, contactId: path.contactId }));
  }
}
