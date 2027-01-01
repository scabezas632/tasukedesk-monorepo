import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  bulletinAffectedContactPageSchema,
  bulletinBoardSchema,
  bulletinCompanyPageSchema,
  bulletinCreatedSchema,
  bulletinPageQuerySchema,
  bulletinPageSchema,
  bulletinSavedSchema,
  bulletinSchema,
  changeBulletinRequestSchema,
  correctBulletinUpdateRequestSchema,
  createBulletinRequestSchema,
  describeBulletinRequestSchema,
  joinDraftsRequestSchema,
  postBulletinUpdateRequestSchema,
  saveBulletinDraftRequestSchema,
} from '@tasuke/contracts';
import type {
  Bulletin,
  BulletinAffectedContactPage,
  BulletinAlerts,
  BulletinAlertsSummary,
  BulletinBoard,
  BulletinCompanyPage,
  BulletinCreated,
  BulletinPage,
  BulletinPageQuery,
  BulletinSaved,
  BulletinSchedule,
  BulletinSummary,
  BulletinUpdate,
  ChangeBulletinRequest,
  CorrectBulletinUpdateRequest,
  CreateBulletinRequest,
  DescribeBulletinRequest,
  JoinDraftsRequest,
  PostBulletinUpdateRequest,
  SaveBulletinDraftRequest,
} from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { withFrozenMark } from '../../../shared/infrastructure/http/frozen-mark-wire.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ListAffectedCustomers } from '../../application/affected-customers.js';
import type { BulletinAlertsRow, BulletinAlertsView } from '../../application/alert-reading.js';
import { GetBulletin, ListBulletinCompanies, ListBulletins, ListPastBulletins } from '../../application/bulletin-reading.js';
import type { BulletinRow, BulletinUpdateView } from '../../application/bulletin-reading.js';
import { ChangeBulletin, ChangeBulletinDraft, CorrectBulletinUpdate, CreateBulletinDraft, DiscardBulletinDraft, PostBulletinUpdate, PublishBulletin } from '../../application/bulletin-writing.js';
import { JoinDrafts } from '../../application/joined-drafts.js';
import type { PastBulletins } from '../../application/ports/bulletin.reader.js';
import { IgnoreSuggestedComponent } from '../../application/suggested-components.js';
import type { BulletinDraftInput } from '../../domain/bulletin.js';
import type { FewNames } from '../../domain/few-names.js';
import type { Schedule } from '../../domain/schedule.js';

/** Any text up to a bound: what is not a bulletin, or one of its updates, is "not found" (404). */
const bulletinPath = z.object({ id: z.string().min(1).max(100) });
type BulletinPath = z.infer<typeof bulletinPath>;
const updatePath = z.object({ id: z.string().min(1).max(100), updateId: z.string().min(1).max(100) });
type UpdatePath = z.infer<typeof updatePath>;
const ignoredPath = z.object({ id: z.string().min(1).max(100), componentId: z.string().min(1).max(100) });
type IgnoredPath = z.infer<typeof ignoredPath>;

const written = (instant: Date | null): string | null => instant?.toISOString() ?? null;
const instant = (text: string | null): Date | null => (text === null ? null : new Date(text));
const scheduleOf = ({ startsAt, endsAt, visibleFrom }: BulletinSchedule): Schedule => ({ startsAt: instant(startsAt), endsAt: instant(endsAt), visibleFrom: instant(visibleFrom) });

const updateOf = ({ at, editedAt, ...update }: BulletinUpdateView): BulletinUpdate => ({ ...update, at: at.toISOString(), editedAt: written(editedAt) });
const namesOf = ({ names, more }: FewNames) => ({ names: [...names], more });
const knownAlertsOf = ({ sources, firstFiredAt, recoveredAt, discardsAt, ...counts }: Omit<BulletinAlertsRow, 'services'>) => ({
  ...{ ...counts, sources: [...sources] },
  ...{ firstFiredAt: firstFiredAt.toISOString(), recoveredAt: written(recoveredAt), discardsAt: written(discardsAt) },
});
const alertsSummaryOf = ({ services, ...known }: BulletinAlertsRow): BulletinAlertsSummary => ({ ...knownAlertsOf(known), services: namesOf(services) });
const alertsOf = ({ services, suggestions, latest, ...known }: BulletinAlertsView): BulletinAlerts => ({
  ...knownAlertsOf(known),
  services: services.map(({ componentIds, since, ...service }) => ({ ...service, componentIds: [...componentIds], since: since.toISOString() })),
  suggestions: suggestions.map(({ componentId, services: named, since }) => ({ componentId, services: namesOf(named), since: since.toISOString() })),
  latest: latest.map(({ services: named, firstFiredAt, lastFiredAt, recoveredAt, ...alert }) => ({
    ...{ ...alert, services: namesOf(named) },
    ...{ firstFiredAt: firstFiredAt.toISOString(), lastFiredAt: lastFiredAt.toISOString(), recoveredAt: written(recoveredAt) },
  })),
});
const commonOf = ({ components, startedAt, schedule, createdAt, publishedAt, closedAt, discarded, ...rest }: Omit<BulletinRow, 'companyCount' | 'lastUpdate' | 'alerts'>) => ({
  ...rest,
  components: [...components],
  startedAt: written(startedAt),
  schedule: schedule === null ? null : { startsAt: written(schedule.startsAt), endsAt: written(schedule.endsAt), visibleFrom: written(schedule.visibleFrom) },
  createdAt: createdAt.toISOString(),
  publishedAt: written(publishedAt),
  closedAt: written(closedAt),
  discarded: discarded === null ? null : { ...discarded, at: discarded.at.toISOString() },
});
const summaryOf = ({ companyCount, lastUpdate, alerts, ...row }: BulletinRow): BulletinSummary => ({
  ...{ ...commonOf(row), companyCount },
  ...{ lastUpdate: lastUpdate === null ? null : updateOf(lastUpdate), alerts: alerts === null ? null : alertsSummaryOf(alerts) },
});
const draftOf = (draft: CreateBulletinRequest): BulletinDraftInput =>
  draft.kind === 'INCIDENT' ? { ...draft, startedAt: instant(draft.startedAt) } : { ...draft, schedule: scheduleOf(draft.schedule) };

/**
 * The bulletins of Shirase over HTTP for the agents (ADR-0173 §2, §9): an adapter that translates a request into a command with an identified actor (golden rule 3). The use
 * case decides who may (golden rule 9). What a customer reads has its own routes: nothing here is for them. `closed`, `discarded` and `companies` are declared before `:id`.
 */
@Controller({ path: 'bulletins', version: '1' })
@UseGuards(AgentAuthGuard)
export class BulletinsController {
  constructor(
    private readonly listBulletins: ListBulletins,
    private readonly listPast: ListPastBulletins,
    private readonly getBulletin: GetBulletin,
    private readonly createDraft: CreateBulletinDraft,
    private readonly changeDraft: ChangeBulletinDraft,
    private readonly discardDraft: DiscardBulletinDraft,
    private readonly joinDrafts: JoinDrafts,
    private readonly publishBulletin: PublishBulletin,
    private readonly changeBulletin: ChangeBulletin,
    private readonly postUpdate: PostBulletinUpdate,
    private readonly correctUpdate: CorrectBulletinUpdate,
    private readonly ignoreComponent: IgnoreSuggestedComponent,
    private readonly listCompanies: ListBulletinCompanies,
    private readonly listAffected: ListAffectedCustomers,
  ) {}

  /** The open bulletins and the drafts, newest first, and how many are closed and discarded: for any role in Desk, a Publicador and the administrator of the organization. */
  @Get()
  @ApiOk(bulletinBoardSchema)
  @ApiProblems(401, 403, 500)
  async board(@CurrentActor() actor: AgentActorRef): Promise<BulletinBoard> {
    const { open, drafts, ...counts } = orProblem(await this.listBulletins.execute({ actor }));
    return { open: open.map(summaryOf), drafts: drafts.map(summaryOf), ...counts };
  }

  /** The closed bulletins, newest first, a page at a time. */
  @Get('closed')
  @ApiOk(bulletinPageSchema)
  @ApiProblems(401, 403, 422, 500)
  closed(@Query({ schema: bulletinPageQuerySchema }) query: BulletinPageQuery, @CurrentActor() actor: AgentActorRef): Promise<BulletinPage> {
    return this.pastPage(actor, 'CLOSED', query);
  }

  /** The drafts that nobody published and were discarded, newest first, a page at a time: as they were, with who discarded each one and when. */
  @Get('discarded')
  @ApiOk(bulletinPageSchema)
  @ApiProblems(401, 403, 422, 500)
  discarded(@Query({ schema: bulletinPageQuerySchema }) query: BulletinPageQuery, @CurrentActor() actor: AgentActorRef): Promise<BulletinPage> {
    return this.pastPage(actor, 'DISCARDED', query);
  }

  /** The companies a bulletin may be for, by their name only, newest first, a page at a time: for whoever writes one. */
  @Get('companies')
  @ApiOk(bulletinCompanyPageSchema)
  @ApiProblems(401, 403, 422, 500)
  async companies(@Query({ schema: bulletinPageQuerySchema }) query: BulletinPageQuery, @CurrentActor() actor: AgentActorRef): Promise<BulletinCompanyPage> {
    const { items, nextCursor } = orProblem(await this.listCompanies.execute({ actor, ...query }));
    return { items: [...items], nextCursor };
  }

  /** A new draft, which no customer sees: any role in Desk but the Lector writes one. It needs a title only. */
  @Post()
  @ApiOk(bulletinCreatedSchema, { status: 201, description: 'The draft was created' })
  @ApiProblems(401, 403, 409, 422, 500)
  async create(@Body({ schema: createBulletinRequestSchema }) body: CreateBulletinRequest, @CurrentActor() actor: AgentActorRef): Promise<BulletinCreated> {
    const { bulletinId, version } = orProblem(await this.createDraft.execute({ actor, draft: draftOf(body) }));
    return { id: bulletinId, version };
  }

  /** The bulletin with its updates, how many tickets of each product are linked to it, the alerts of the monitoring, which of its components each widget of the organization shows and which public status pages tell it. */
  @Get(':id')
  @ApiOk(bulletinSchema)
  @ApiProblems(401, 403, 404, 500)
  async read(@Param({ schema: bulletinPath }) path: BulletinPath, @CurrentActor() actor: AgentActorRef): Promise<Bulletin> {
    const { updates, widgets, statusPages, draftText, companies, canSeeAffected, linkedProducts, alerts, ...bulletin } = orProblem(await this.getBulletin.execute({ actor, bulletinId: path.id }));
    return {
      ...commonOf(bulletin),
      companies: companies === null ? null : [...companies],
      draftText,
      updates: updates.map(updateOf),
      widgets: widgets.map((widget) => ({ ...widget, products: [...widget.products], componentIds: [...widget.componentIds] })),
      statusPages: statusPages.map((page) => ({ ...page, componentIds: [...page.componentIds] })),
      canSeeAffected,
      linkedProducts: [...linkedProducts],
      alerts: alerts === null ? null : alertsOf(alerts),
    };
  }

  /**
   * Who said «Me pasa lo mismo» of an incident, last first, a page at a time: for the help desk only, and only the customers that a product of theirs knows. `others` counts the rest.
   * They are forgotten 90 days after it is closed.
   */
  @Get(':id/affected-contacts')
  @ApiOk(bulletinAffectedContactPageSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async affectedContacts(
    @Param({ schema: bulletinPath }) path: BulletinPath,
    @Query({ schema: bulletinPageQuerySchema }) query: BulletinPageQuery,
    @CurrentActor() actor: AgentActorRef,
  ): Promise<BulletinAffectedContactPage> {
    const { items, ...page } = orProblem(await this.listAffected.execute({ actor, bulletinId: path.id, ...query }));
    return { ...page, items: items.map(({ at, ...contact }) => ({ ...withFrozenMark(contact), at: at.toISOString() })) };
  }

  /** Replaces the draft. 409 `BULLETIN_PUBLISHED` once it is published, `BULLETIN_DISCARDED` once it is discarded, `CONCURRENT_MODIFICATION` when somebody, or an alert, changed it since `expectedVersion`. */
  @Put(':id/draft')
  @ApiOk(bulletinSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async saveDraft(@Param({ schema: bulletinPath }) path: BulletinPath, @Body({ schema: saveBulletinDraftRequestSchema }) body: SaveBulletinDraftRequest, @CurrentActor() actor: AgentActorRef): Promise<BulletinSaved> {
    const { expectedVersion, ...draft } = body;
    return orProblem(await this.changeDraft.execute({ actor, bulletinId: path.id, version: expectedVersion, draft: draftOf(draft) }));
  }

  /** Takes a draft out of the way: it stays in the history as it was. What was published is never discarded: it is corrected or closed. */
  @Post(':id/discard')
  @HttpCode(204)
  @ApiNoContent({ description: 'The draft was discarded' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async discard(@Param({ schema: bulletinPath }) path: BulletinPath, @Body({ schema: changeBulletinRequestSchema }) body: ChangeBulletinRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.discardDraft.execute({ actor, bulletinId: path.id, version: body.expectedVersion }));
  }

  /**
   * Those drafts become part of this incident, a draft or a published one, with their alerts, and leave the lists. A draft adds their components to its own and keeps what a person
   * wrote; of a published one nothing changes, it only suggests what their alerts bring, and only a Publicador or the administrator does it. 409 `CONCURRENT_MODIFICATION` when one
   * of them changed since its `expectedVersion`; 422 `INVALID_BULLETIN_DATA` for one that is a maintenance, is there twice, or that a person worked on more than on the draft that stays.
   */
  @Post(':id/joined-drafts')
  @HttpCode(204)
  @ApiNoContent({ description: 'The drafts are part of the incident' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async join(@Param({ schema: bulletinPath }) path: BulletinPath, @Body({ schema: joinDraftsRequestSchema }) body: JoinDraftsRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.joinDrafts.execute({ actor, bulletinId: path.id, drafts: body.drafts.map(({ id, expectedVersion }) => ({ id, version: expectedVersion })) }));
  }

  /** From here on the customers see it, and there is no undo. A Publicador or the administrator only. 422 `BULLETIN_INCOMPLETE` names in `missing` what it lacks. */
  @Post(':id/publish')
  @HttpCode(200)
  @ApiOk(bulletinSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async publish(@Param({ schema: bulletinPath }) path: BulletinPath, @Body({ schema: changeBulletinRequestSchema }) body: ChangeBulletinRequest, @CurrentActor() actor: AgentActorRef): Promise<BulletinSaved> {
    return orProblem(await this.publishBulletin.execute({ actor, bulletinId: path.id, version: body.expectedVersion }));
  }

  /** The title, the components, the companies and, of a maintenance, the hours of an open bulletin; of a closed one, its title. */
  @Put(':id')
  @ApiOk(bulletinSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async change(@Param({ schema: bulletinPath }) path: BulletinPath, @Body({ schema: describeBulletinRequestSchema }) body: DescribeBulletinRequest, @CurrentActor() actor: AgentActorRef): Promise<BulletinSaved> {
    const description = body.kind === 'INCIDENT' ? body : { ...body, schedule: scheduleOf(body.schedule) };
    return orProblem(await this.changeBulletin.execute({ actor, bulletinId: path.id, version: body.expectedVersion, description }));
  }

  /** One more update, which sets the stage: one of an incident or of a maintenance, as the bulletin is. `RESOLVED` and `FINISHED` close it. */
  @Post(':id/updates')
  @HttpCode(200)
  @ApiOk(bulletinSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async post(@Param({ schema: bulletinPath }) path: BulletinPath, @Body({ schema: postBulletinUpdateRequestSchema }) body: PostBulletinUpdateRequest, @CurrentActor() actor: AgentActorRef): Promise<BulletinSaved> {
    const { expectedVersion, ...update } = body;
    return orProblem(await this.postUpdate.execute({ actor, bulletinId: path.id, version: expectedVersion, update }));
  }

  /** Corrects the text of an update, also once the bulletin is closed: the customers see it as edited. */
  @Put(':id/updates/:updateId')
  @ApiOk(bulletinSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async correct(@Param({ schema: updatePath }) path: UpdatePath, @Body({ schema: correctBulletinUpdateRequestSchema }) body: CorrectBulletinUpdateRequest, @CurrentActor() actor: AgentActorRef): Promise<BulletinSaved> {
    return orProblem(await this.correctUpdate.execute({ actor, bulletinId: path.id, updateId: path.updateId, version: body.expectedVersion, text: body.text }));
  }

  /**
   * Its alerts bring a component that is not part of it: they do not suggest it again. What the bulletin says stays as it was. Of a published one, a Publicador or the administrator
   * only. 404 `SERVICE_COMPONENT_NOT_FOUND` for what is not a component of the organization.
   */
  @Put(':id/ignored-components/:componentId')
  @HttpCode(204)
  @ApiNoContent({ description: 'The component is not suggested again' })
  @ApiProblems(401, 403, 404, 500)
  async ignore(@Param({ schema: ignoredPath }) path: IgnoredPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.ignoreComponent.execute({ actor, bulletinId: path.id, componentId: path.componentId }));
  }

  private async pastPage(actor: AgentActorRef, state: PastBulletins, query: BulletinPageQuery): Promise<BulletinPage> {
    const { items, nextCursor } = orProblem(await this.listPast.execute({ actor, state, ...query }));
    return { items: items.map(summaryOf), nextCursor };
  }
}
