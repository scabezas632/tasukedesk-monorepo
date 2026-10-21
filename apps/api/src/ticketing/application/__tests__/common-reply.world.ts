import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeCustomerReplyChannel } from '../../../../test/fakes/fake-customer-reply-channel.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeAgentDirectory, FakeReplySettingsDirectory, FakeStatusDirectory, FakeTeamDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryAttachmentStore } from '../../../../test/in-memory/in-memory-attachment.store.js';
import { InMemoryCommonReplyRepository } from '../../../../test/in-memory/in-memory-common-reply.repository.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTicketRelationRepository } from '../../../../test/in-memory/in-memory-ticket-relation.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { AgentActors } from '../../../shared/application/agent-actors.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Attachment, AttachmentLimits, ScanStatus } from '../../domain/attachment.js';
import type { ScanStatus as ScanStatusValue } from '../../domain/attachment.js';
import { TicketRelation } from '../../domain/ticket-relation.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import type { EscalationGroup, EscalationGroupReader } from '../ports/escalation-group.reader.js';
import { CancelCommonReply } from '../cancel-common-reply.js';
import type { CancelCommonReplyDeps } from '../cancel-common-reply.js';
import { CancelReplyDelivery } from '../cancel-reply-delivery.js';
import { CommonReplyHolds } from '../common-reply-holds.js';
import type { CommonReplyHoldsDeps } from '../common-reply-holds.js';
import { DeliverReply } from '../deliver-reply.js';
import { DELIVER_REPLY_TASK } from '../reply-delivery-task.js';
import { SettleCommonReply } from '../settle-common-reply.js';
import type { SettleCommonReplyDeps } from '../settle-common-reply.js';
import { GetCommonReply } from '../get-common-reply.js';
import { ReplyToCustomer } from '../reply-to-customer.js';
import { RunCommonReply } from '../run-common-reply.js';
import type { RunCommonReplyDeps } from '../run-common-reply.js';
import { SendCommonReply } from '../send-common-reply.js';
import type { SendCommonReplyDeps } from '../send-common-reply.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

export const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
export const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
export const TEAM = '00000000-0000-7000-8000-0000000000b1';
export const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b2';
export const SPECIALISTS = '00000000-0000-7000-8000-0000000000b3';
export const OPEN = '00000000-0000-7000-8000-0000000000c1';
export const SOLVED = '00000000-0000-7000-8000-0000000000c2';
export const CLOSED = '00000000-0000-7000-8000-0000000000c3';
export const OTHER_OPEN = '00000000-0000-7000-8000-0000000000c4';
export const JANE = '00000000-0000-7000-8000-0000000000c9';
export const ADA = '00000000-0000-7000-8000-0000000000e1';
export const GRACE = '00000000-0000-7000-8000-0000000000e2';
export const ESCALATION = '00000000-0000-7000-8000-0000000000d1';
export const SECRET_BODY = 'The outage is over. Card ending 4242, jane@acme.example.com';
export const T0 = new Date('2026-10-21T12:00:00.000Z');

export const agent = (agentId: string, memberships: ReadonlyArray<readonly [string, ProductRole]>, teamIds: readonly string[]): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: memberships.map(([productId, role]) => ({ productId, role })),
  teamIds,
});
export const ada = agent(ADA, [[PRODUCT, 'AGENT']], [TEAM]);
export const grace = agent(GRACE, [[PRODUCT, 'AGENT']], [TEAM]);
export const specialist = agent(GRACE, [[PRODUCT, 'AGENT']], [SPECIALISTS]);
export const stranger = agent(GRACE, [[OTHER_PRODUCT, 'AGENT']], [OTHER_TEAM]);
export const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

/** The tickets an escalation links, set by the test. */
export class FakeEscalationGroupReader implements EscalationGroupReader {
  readonly groups = new Map<string, EscalationGroup>();
  groupOf(escalationId: string): Promise<Option<EscalationGroup>> {
    const found = this.groups.get(escalationId);
    return Promise.resolve(found === undefined ? None : Some(found));
  }
}

/** The agent each id acts as now, set by the test: absent for one that was deactivated. */
export class FakeAgentActors implements AgentActors {
  readonly actors = new Map<string, ActorRef>([
    [ADA, ada],
    [GRACE, grace],
  ]);
  actorOf(_tenantId: string, agentId: string): Promise<Option<Extract<ActorRef, { type: 'AGENT' }>>> {
    const actor = this.actors.get(agentId);
    return Promise.resolve(actor?.type === 'AGENT' ? Some(actor) : None);
  }
}

export type Place = 'OPEN' | 'SOLVED' | 'CLOSED' | 'DISCARDED' | 'TRIAGE';

/** The stores, ports and use cases of the common reply (ADR-0076 §3-5), in memory, with tickets and files the test puts in. */
export class CommonReplyWorld {
  readonly clock = new FakeClock(T0);
  readonly ids = new FakeIdGenerator();
  readonly contexts = new DefaultDomainContextFactory(this.clock, this.ids);
  readonly tickets = new InMemoryTicketRepository();
  readonly messages = new InMemoryMessageRepository();
  readonly relations = new InMemoryTicketRelationRepository();
  readonly escalationGroups = new FakeEscalationGroupReader();
  readonly statuses = new FakeStatusDirectory();
  readonly settings = new FakeReplySettingsDirectory();
  readonly teams = new FakeTeamDirectory();
  readonly agents = new FakeAgentDirectory();
  readonly access = new TicketAccessPolicy();
  readonly attachments = new InMemoryAttachmentRepository();
  readonly store = new InMemoryAttachmentStore();
  readonly limits = AttachmentLimits.DEFAULTS;
  readonly replies = new InMemoryCommonReplyRepository();
  readonly scheduler = new InMemoryScheduler(this.ids);
  readonly unitOfWork = new InMemoryUnitOfWork();
  readonly actors = new FakeAgentActors();
  readonly logger = new FakeAppLogger();
  readonly channel = new FakeCustomerReplyChannel();
  private sequence = 1041;

  constructor() {
    this.statuses.set(PRODUCT, OPEN, StatusCategory.OPEN);
    this.statuses.set(PRODUCT, SOLVED, StatusCategory.SOLVED);
    this.statuses.set(PRODUCT, CLOSED, StatusCategory.CLOSED);
    this.statuses.set(OTHER_PRODUCT, OTHER_OPEN, StatusCategory.OPEN);
    this.settings.set(PRODUCT, 'Acme Billing', { signature: '{{agent.displayName}}\n{{team.name}} · {{product.name}} · {{ticket.number}}' });
    this.teams.name(TEAM, 'Soporte Acme');
    this.agents.set(ADA, 'Ada Lovelace');
    this.agents.set(GRACE, 'Grace Hopper');
  }

  get sendDeps(): SendCommonReplyDeps {
    const { tickets, relations, escalationGroups, statuses, access, attachments, limits, replies, scheduler, unitOfWork, contexts } = this;
    return { tickets, relations, escalationGroups, statuses, access, attachments, limits, replies, scheduler, unitOfWork, contexts };
  }

  send(): SendCommonReply {
    return new SendCommonReply(this.sendDeps);
  }

  /** `ReplyToCustomer` as the app wires it: with the files of a reply. */
  replyToCustomer(): ReplyToCustomer {
    const { tickets, messages, statuses, access, settings, teams, agents, scheduler, unitOfWork, contexts, attachments, limits } = this;
    return new ReplyToCustomer({ tickets, messages, statuses, access, settings, teams, agents, scheduler, unitOfWork, contexts, attachments, limits });
  }

  runDeps(reply: RunCommonReplyDeps['reply'] = this.replyToCustomer()): RunCommonReplyDeps {
    const { replies, actors, messages, settings, attachments, store, limits, scheduler, unitOfWork, clock, logger } = this;
    return { replies, reply, actors, messages, settings, attachments, store, limits, scheduler, unitOfWork, clock, logger };
  }

  run(reply?: RunCommonReplyDeps['reply']): RunCommonReply {
    return new RunCommonReply(this.runDeps(reply));
  }

  cancelReplyDelivery(): CancelReplyDelivery {
    const { tickets, messages, access, scheduler, unitOfWork, contexts } = this;
    return new CancelReplyDelivery({ tickets, messages, access, scheduler, unitOfWork, contexts });
  }

  cancel(cancelReply: CancelCommonReplyDeps['cancelReply'] = this.cancelReplyDelivery()): CancelCommonReply {
    const { replies, messages, scheduler, unitOfWork, clock, logger } = this;
    return new CancelCommonReply({ replies, messages, cancelReply, scheduler, unitOfWork, clock, logger });
  }

  holds(overrides: Partial<CommonReplyHoldsDeps> = {}): CommonReplyHolds {
    const { replies, messages, scheduler, unitOfWork, logger } = this;
    return new CommonReplyHolds({ replies, messages, scheduler, unitOfWork, logger, ...overrides });
  }

  /** The delivery of the replies (ADR-0008), with the check of the held ones and the files, to the fake channel. */
  deliver(): DeliverReply {
    const { tickets, messages, channel, contexts, logger, attachments, store } = this;
    return new DeliverReply({ tickets, messages, channel, contexts, logger, attachments, store, holds: this.holds() });
  }

  /** Runs, as the scheduler would, the delivery of every reply whose task is pending and due now; answers what each run decided. */
  async deliverDue(): Promise<string[]> {
    const due = this.scheduler.pending().filter((task) => task.type === DELIVER_REPLY_TASK && task.runAt.getTime() <= this.clock.now().getTime());
    const outcomes: string[] = [];
    for (const task of due) {
      const outcome = await this.deliver().execute({ tenantId: TEST_TENANT_ID, messageId: task.payload['messageId'] as string, attempt: 1 });
      if (outcome.kind !== 'DEFERRED') this.scheduler.complete(task.dedupeKey as string);
      else Object.assign(task, { runAt: outcome.until }); // a pause: due again then
      outcomes.push(outcome.kind);
    }
    return outcomes;
  }

  settle(overrides: Partial<SettleCommonReplyDeps> = {}): SettleCommonReply {
    const { replies, messages, scheduler, unitOfWork, contexts, logger } = this;
    return new SettleCommonReply({ replies, messages, scheduler, unitOfWork, contexts, logger, ...overrides });
  }

  get(): GetCommonReply {
    return new GetCommonReply({ replies: this.replies, messages: this.messages });
  }

  /** A ticket of the help desk (or of another product's), in the place asked. */
  async ticket(place: Place = 'OPEN', product: 'A' | 'B' = 'A', override: Partial<TicketSnapshot> = {}): Promise<string> {
    const [productId, ownerTeamId, open] = product === 'A' ? [PRODUCT, TEAM, OPEN] : [OTHER_PRODUCT, OTHER_TEAM, OTHER_OPEN];
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', (this.sequence += 1))),
          productId,
          ownerTeamId,
          statusId: open,
          workflowVersion: 1,
          source: 'EMAIL',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: this.ids.next(),
          firstMessageBody: 'The app is down',
          subject: 'Outage',
        },
        this.contexts.create({ actor: customer }),
      ),
    );
    const placed = (statusId: string, statusCategory: StatusCategory): Partial<TicketSnapshot> => ({ state: { type: 'PRODUCT', statusId, statusCategory, workflowVersion: 1 } });
    const states: Record<Place, Partial<TicketSnapshot>> = {
      OPEN: {},
      SOLVED: placed(SOLVED, StatusCategory.SOLVED),
      CLOSED: placed(CLOSED, StatusCategory.CLOSED),
      DISCARDED: { state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-10-20T00:00:00.000Z'), previous: { statusId: OPEN, statusCategory: StatusCategory.OPEN, workflowVersion: 1 } } },
      TRIAGE: { state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null },
    };
    expectOk(await this.tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), ...states[place], ...override, version: 0 })));
    this.tickets.outbox.length = 0;
    return opened.id;
  }

  /** Relates `others` with `ticketId` directly (ADR-0076 §1). */
  async relate(ticketId: string, ...others: string[]): Promise<void> {
    for (const other of others) expectOk(await this.relations.add(expectOk(TicketRelation.relate({ ticketId, relatedTicketId: other, productId: PRODUCT }, this.contexts.create({ actor: ada })))));
    this.relations.outbox.length = 0;
  }

  /** A pending upload of `agentId` on `ticketId`, its bytes in the store. */
  async upload(ticketId: string, options: { agentId?: string; size?: number; scanStatus?: ScanStatusValue; name?: string } = {}): Promise<string> {
    const id = this.ids.next();
    const bytes = new Uint8Array(options.size ?? 1024).fill(7);
    const stored = await this.store.put({ tenantId: TEST_TENANT_ID, attachmentId: id }, [bytes], { contentType: 'application/pdf' });
    const made = Attachment.upload(
      { id, ticketId, agentId: options.agentId ?? ADA, filename: options.name ?? 'status-report.pdf', type: 'pdf', size: stored.size, sha256: stored.sha256, scanStatus: options.scanStatus ?? ScanStatus.CLEAN, uploadedAt: this.clock.now() },
      { ...this.limits, maxFileBytes: Number.MAX_SAFE_INTEGER },
    );
    await this.attachments.add(expectOk(made));
    return id;
  }
}
