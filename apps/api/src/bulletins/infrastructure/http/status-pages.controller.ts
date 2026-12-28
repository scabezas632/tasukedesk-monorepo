import { Body, Controller, Get, Header, Headers, HttpCode, Param, Patch, Put, UseGuards } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { changeStatusPageAddressRequestSchema, configureStatusPagesRequestSchema, statusPagesSchema, switchStatusPageRequestSchema } from '@tasuke/contracts';
import type { ChangeStatusPageAddressRequest, ConfigureStatusPagesRequest, StatusPages, SwitchStatusPageRequest } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { PublicPageHeaders } from '../../../shared/infrastructure/http/public-page-headers.js';
import { ChangeStatusPageAddress, ConfigureStatusPages, SwitchStatusPage } from '../../application/status-pages-administration.js';
import { GetStatusPages, PreviewStatusPage } from '../../application/status-pages-reading.js';
import { renderStatusPage, renderUnavailableStatusPage } from './status-page.js';

/** A page in a path: `general`, or the id of its group. Any text up to a bound: what is neither is "not found" (404). */
const pagePath = z.object({ page: z.string().min(1).max(100) });
type PagePath = z.infer<typeof pagePath>;
const groupIdOf = ({ page }: PagePath): string | null => (page === 'general' ? null : page);

/**
 * The public status pages of Shirase, for the panel (ADR-0173 §8, §9): an adapter that translates a request into a command with an identified actor (golden rule 3) and an `Err` into a
 * problem. Every route is an agent's; the use case decides who may (golden rule 9). What anybody reads of them is `PublicStatusPagesController`.
 */
@Controller({ path: 'status-pages', version: '1' })
@UseGuards(AgentAuthGuard)
export class StatusPagesController {
  constructor(
    private readonly getPages: GetStatusPages,
    private readonly previewPage: PreviewStatusPage,
    private readonly switchPage: SwitchStatusPage,
    private readonly changeAddress: ChangeStatusPageAddress,
    private readonly configurePages: ConfigureStatusPages,
  ) {}

  /** The general page and that of each group, on or not, with what each one shows or would: for any role in Desk, a Publicador and the administrator. */
  @Get()
  @ApiOk(statusPagesSchema)
  @ApiProblems(401, 403, 500)
  async read(@CurrentActor() actor: AgentActorRef): Promise<StatusPages> {
    // The schema serializes: it strips what it does not declare, and copies what it reads.
    return orProblem(await this.getPages.execute({ actor })) as unknown as StatusPages;
  }

  /** The administrator of the organization changes what all the pages share. Only what is sent changes. */
  @Patch('settings')
  @HttpCode(204)
  @ApiNoContent({ description: 'The settings sent are in force' })
  @ApiProblems(401, 403, 409, 422, 500)
  async configure(@Body({ schema: configureStatusPagesRequestSchema }) body: ConfigureStatusPagesRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.configurePages.execute({ actor, ...body }));
  }

  /** The administrator of the organization turns a page on, for anybody who has its link, or off. `page`: `general`, or the id of a group. */
  @Put(':page/switch')
  @HttpCode(204)
  @ApiNoContent({ description: 'The page is on, or off, as sent' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async turn(@Param({ schema: pagePath }) path: PagePath, @Body({ schema: switchStatusPageRequestSchema }) body: SwitchStatusPageRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.switchPage.execute({ actor, groupId: groupIdOf(path), on: body.on, timeZone: body.timeZone }));
  }

  /** Where a page answers: at one of the `domains`, for itself or with an ending, or without any. The address it had goes on leading to it while the page is on. 409 `STATUS_PAGE_ADDRESS_TAKEN` when another page is there. */
  @Put(':page/address')
  @HttpCode(204)
  @ApiNoContent({ description: 'The page has that address' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async move(@Param({ schema: pagePath }) path: PagePath, @Body({ schema: changeStatusPageAddressRequestSchema }) body: ChangeStatusPageAddressRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.changeAddress.execute({ actor, groupId: groupIdOf(path), domain: body.domain, slug: body.slug }));
  }

  /** The HTML of a page as anybody would see it, on or not. Without a component to show it is the page of what is not available, which is what they would see. */
  @Get(':page/preview')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @PublicPageHeaders()
  @ApiResponse({ status: 200, description: 'The page, HTML', content: { 'text/html': { schema: { type: 'string' } } } })
  @ApiProblems(401, 403, 404, 500)
  async preview(@Param({ schema: pagePath }) path: PagePath, @Headers('accept-language') acceptLanguage: string | undefined, @CurrentActor() actor: AgentActorRef): Promise<string> {
    const { locale, shown } = orProblem(await this.previewPage.execute({ actor, groupId: groupIdOf(path), acceptLanguage }));
    return shown === undefined ? renderUnavailableStatusPage(locale) : renderStatusPage(shown);
  }
}
