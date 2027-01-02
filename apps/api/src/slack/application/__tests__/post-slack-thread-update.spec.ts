import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { InMemorySlackChannelBindings } from '../../../../test/in-memory/in-memory-slack-channel-bindings.js';
import { InMemorySlackNoteEchoes } from '../../../../test/in-memory/in-memory-slack-note-echoes.js';
import { InMemorySlackThreads } from '../../../../test/in-memory/in-memory-slack-threads.js';
import type { SlackChannelBinding } from '../../domain/slack-channel-binding.js';
import type { ChannelAudiences, ChannelPace, EscalationNoteDigest, EscalationStepDigest, EscalationStep, EscalationStepRef, IntegrationContent, MessageDigest, ParentSearch, SharedFieldDigest, SlackBlock, SlackPoster, SlackPostOutcome, SlackPostRequest, SlackUpdateRequest, TicketDigest, SlackAudience, TicketDigests, TicketSharedFields, ThreadComposer, ThreadParentView, ThreadReplyView } from '../ports/slack-threads.js';
import { PostSlackThreadUpdate } from '../post-slack-thread-update.js';
import type { SlackThreadUpdate } from '../post-slack-thread-update.js';

const NOW = new Date('2026-10-13T12:00:00.000Z');
const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const ESCALATION = '00000000-0000-7000-8000-0000000000e1';
const NOTE = '00000000-0000-7000-8000-0000000000d2';
const OPENING = '00000000-0000-7000-8000-0000000000d0';
const REQUEST = '00000000-0000-7000-8000-0000000000d3';
const binding = (key: SlackChannelBinding['key'], channelId: string, external = false): SlackChannelBinding => ({ key, channelId, channelName: channelId.toLowerCase(), external, updatedAt: NOW });

const aTicket = (overrides: Partial<TicketDigest> = {}): TicketDigest => ({
  id: TICKET,
  excerptAsSubject: false,
  number: 'AAA-7',
  productId: PRODUCT,
  productName: 'Product A',
  subject: 'Cannot sign in',
  contactName: 'Jane Customer',
  companyName: 'Acme',
  assigneeName: 'Ada Lovelace',
  statusCategory: 'OPEN',
  ...overrides,
});

class FakeDigests implements TicketDigests {
  ticket: TicketDigest | undefined = aTicket();
  messages = new Map<string, MessageDigest>([[MESSAGE, { ticketId: TICKET, visibility: 'PUBLIC', author: 'CUSTOMER', authorName: 'Jane Customer', body: 'CANARY-BODY: it fails again', attachments: 1 }]]);
  ticketOf = (): Promise<TicketDigest | undefined> => Promise.resolve(this.ticket);
  /** ADR-0138: the message that opened the ticket; none unless a test says so (the other tests are about the thread, not its first reply). */
  openingMessageId: string | undefined = undefined;
  readonly openingReads: string[] = [];
  openingMessageIdOf = (ticketId: string): Promise<string | undefined> => {
    this.openingReads.push(ticketId);
    return Promise.resolve(this.openingMessageId);
  };
  messageOf = (id: string): Promise<MessageDigest | undefined> => Promise.resolve(this.messages.get(id));
  escalationNotes = new Map<string, EscalationNoteDigest>([[`${ESCALATION}:${NOTE}`, { ticketIds: [TICKET], authorName: 'Grace Hopper', body: 'CANARY-NOTE: checked the logs' }]]);
  escalationNoteOf = (escalationId: string, noteId: string): Promise<EscalationNoteDigest | undefined> => Promise.resolve(this.escalationNotes.get(`${escalationId}:${noteId}`));
  readonly nameReads: string[] = [];
  attachmentNamesOf = (messageId: string): Promise<readonly string[]> => {
    this.nameReads.push(messageId);
    return Promise.resolve(['CANARY-FILE.pdf']);
  };
  readonly stepReads: string[] = [];
  escalationSteps = new Map<string, EscalationStepDigest>([
    [`${ESCALATION}:OPENED`, { ticketIds: [TICKET], text: { kind: 'REASON_AND_SUMMARY', reason: 'CANARY-REASON', summary: 'CANARY-SUMMARY' } }],
    [`${ESCALATION}:RESOLVED`, { ticketIds: [TICKET], text: { kind: 'TEXT', text: 'CANARY-CLOSURE: fixed in 4.2' } }],
    [`${ESCALATION}:INFORMATION_REQUESTED:${REQUEST}`, { ticketIds: [TICKET], text: { kind: 'TEXT', text: 'CANARY-QUESTION: which build?' } }],
    [`${ESCALATION}:INFORMATION_PROVIDED:${REQUEST}`, { ticketIds: [TICKET], text: { kind: 'TEXT', text: 'CANARY-ANSWER: 4.1' } }],
    [`${ESCALATION}:REDIRECTED:1`, { ticketIds: [TICKET], text: { kind: 'TEXT', text: 'CANARY-REDIRECT: billing owns it' } }],
  ]);
  escalationStepOf = (escalationId: string, step: EscalationStep, exact: EscalationStepRef = {}): Promise<EscalationStepDigest | undefined> => {
    const ref = [exact.requestId, exact.leg].filter((part) => part !== undefined).join(':');
    const key = `${escalationId}:${step}${ref === '' ? '' : `:${ref}`}`;
    this.stepReads.push(key);
    return Promise.resolve(this.escalationSteps.get(key));
  };
}

/** ADR-0118 §12: the shared custom field values of the ticket, as the ticketing and products contexts answer them; records each read. */
class FakeSharedFields implements TicketSharedFields {
  fields: SharedFieldDigest[] = [];
  readonly reads: string[] = [];
  sharedFieldsOf = (ticketId: string): Promise<readonly SharedFieldDigest[]> => {
    this.reads.push(ticketId);
    return Promise.resolve(this.fields);
  };
}

/** ADR-0070: the organization's «Mostrar el contenido de los mensajes en las integraciones», read at each post. */
class FakeIntegrationContent implements IntegrationContent {
  on = false;
  reads = 0;
  isOn = (): Promise<boolean> => {
    this.reads += 1;
    return Promise.resolve(this.on);
  };
}

/** Records what reaches the composer: what an audience is shown is decided before it, and a test reads it here. */
class SpyComposer implements ThreadComposer {
  readonly parents: ThreadParentView[] = [];
  readonly replies: ThreadReplyView[] = [];
  parent(view: ThreadParentView): string {
    this.parents.push(view);
    return `parent:${view.number}`;
  }
  reply(view: ThreadReplyView): string {
    this.replies.push(view);
    return `reply:${view.kind}`;
  }
  parentBlocks(view: ThreadParentView): readonly SlackBlock[] | undefined {
    return view.audience === 'INTERNAL' && view.actions !== undefined ? [{ actions: view.actions }] : undefined;
  }
  replyBlocks(view: ThreadReplyView): readonly SlackBlock[] | undefined {
    return view.kind === 'ESCALATION' && view.actions !== undefined ? [{ actions: view.actions }] : undefined;
  }
}

/** `LANDED`: Slack posted it but the answer never came (a timeout), so the poster says `UNCERTAIN`. */
class FakePoster implements SlackPoster {
  readonly posts: Array<SlackPostRequest & { readonly ts: string }> = [];
  next: Array<SlackPostOutcome | 'LANDED'> = [];
  searchFails = false;
  /** Where each search of an unanswered parent started reading the channel. */
  readonly searchedSince: Date[] = [];
  /** Runs while a post is in flight (another run acting meanwhile). */
  during: (() => Promise<unknown>) | undefined;
  private sequence = 0;
  async post(request: SlackPostRequest): Promise<SlackPostOutcome> {
    const outcome = this.next.shift();
    if (this.during !== undefined) await this.during();
    if (outcome !== undefined && outcome !== 'LANDED' && outcome.kind !== 'POSTED') return outcome;
    this.sequence += 1;
    const ts = `1760000000.00000${this.sequence}`;
    this.posts.push({ ...request, ts });
    return outcome === 'LANDED' ? { kind: 'UNCERTAIN' } : { kind: 'POSTED', ts };
  }
  /** ADR-0118 §12: every parent edited (`chat.update`), in order; `nextUpdate` answers the next ones before they land. */
  readonly updates: SlackUpdateRequest[] = [];
  nextUpdate: SlackPostOutcome[] = [];
  update(request: SlackUpdateRequest): Promise<SlackPostOutcome> {
    const outcome = this.nextUpdate.shift();
    if (outcome !== undefined && outcome.kind !== 'POSTED') return Promise.resolve(outcome);
    this.updates.push(request);
    return Promise.resolve({ kind: 'POSTED', ts: request.ts });
  }
  findParent(channelId: string, ticketId: string, since: Date): Promise<ParentSearch> {
    this.searchedSince.push(since);
    if (this.searchFails) return Promise.resolve({ kind: 'UNAVAILABLE' });
    const found = this.posts.find((posted) => posted.channelId === channelId && posted.ticketId === ticketId && posted.threadTs === undefined);
    return Promise.resolve(found === undefined ? { kind: 'ABSENT' } : { kind: 'FOUND', ts: found.ts });
  }
}
/** What was posted, without the ts the fake gave it. */
const sent = (poster: FakePoster): SlackPostRequest[] => poster.posts.map((posted) => ({ ticketId: posted.ticketId, channelId: posted.channelId, threadTs: posted.threadTs, text: posted.text }));

/** What Slack says of a channel now: internal unless a test shares it (Slack Connect) or makes Slack unable to tell. */
class FakeAudiences implements ChannelAudiences {
  readonly now = new Map<string, SlackAudience | undefined>();
  audienceOf(channelId: string): Promise<SlackAudience | undefined> {
    return Promise.resolve(this.now.has(channelId) ? this.now.get(channelId) : 'INTERNAL');
  }
}

class FakePace implements ChannelPace {
  waitUntil: Date | undefined;
  /** Answers the next reservations before `waitUntil` does (`undefined`: post now). */
  queue: Array<Date | undefined> = [];
  readonly holders: string[] = [];
  reserve(_channelId: string, _now: Date, holder: string): Date | undefined {
    this.holders.push(holder);
    return this.queue.length > 0 ? this.queue.shift() : this.waitUntil;
  }
}

/** docs/06, ADR-0054 §8: a thread per ticket in the product's channel (the triage channel while in triage), its updates as replies, internal content never to an external channel. */
describe('posting a ticket update to its Slack thread', () => {
  let clock: FakeClock;
  let digests: FakeDigests;
  let bindings: InMemorySlackChannelBindings;
  let threads: InMemorySlackThreads;
  let composer: SpyComposer;
  let poster: FakePoster;
  let pace: FakePace;
  let audiences: FakeAudiences;
  let connected: boolean;
  let logger: FakeAppLogger;
  let echoes: InMemorySlackNoteEchoes;
  let content: FakeIntegrationContent;
  let fields: FakeSharedFields;
  let post: PostSlackThreadUpdate;
  const run = (update: SlackThreadUpdate, claimant = 'task-1') => post.execute(update, claimant);

  beforeEach(async () => {
    clock = new FakeClock(NOW);
    digests = new FakeDigests();
    bindings = new InMemorySlackChannelBindings();
    threads = new InMemorySlackThreads();
    composer = new SpyComposer();
    poster = new FakePoster();
    pace = new FakePace();
    audiences = new FakeAudiences();
    connected = true;
    logger = new FakeAppLogger();
    echoes = new InMemorySlackNoteEchoes();
    content = new FakeIntegrationContent();
    fields = new FakeSharedFields();
    post = new PostSlackThreadUpdate({ connected: () => connected, tickets: digests, fields, bindings, threads, poster, pace, audiences, composer, echoes, content, clock, logger, postTimeoutMs: 10_000 });
    await bindings.put(binding(`PRODUCT:${PRODUCT}`, 'C0PRODUCT'));
    await bindings.put(binding('TRIAGE', 'C0TRIAGE'));
  });

  describe('a new ticket', () => {
    it('opens its thread in the product channel with the minimal data, and keeps its ts', async () => {
      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });

      expect(sent(poster)).toEqual([{ ticketId: TICKET, channelId: 'C0PRODUCT', threadTs: undefined, text: 'parent:AAA-7' }]);
      expect(composer.parents).toEqual([
        { audience: 'INTERNAL', ticketId: TICKET, number: 'AAA-7', inTriage: false, statusCategory: 'OPEN', subject: 'Cannot sign in', contactName: 'Jane Customer', companyName: 'Acme', actions: { kind: 'TICKET' } },
      ]);
      expect(poster.posts[0]?.blocks).toEqual([{ actions: { kind: 'TICKET' } }]);
      expect(await threads.find(TICKET, 'C0PRODUCT')).toBe('1760000000.000001');
    });

    it('opens it in the triage channel while the ticket has no product', async () => {
      digests.ticket = aTicket({ productId: null, productName: null, number: 'TRI-3', statusCategory: null });

      await run({ kind: 'OPENED', ticketId: TICKET });

      expect(poster.posts.map((posted) => posted.channelId)).toEqual(['C0TRIAGE']);
      expect(composer.parents[0]).toMatchObject({ inTriage: true, number: 'TRI-3' });
      // SP-19: a ticket in triage takes no action from Slack (no product, no help desk yet): its parent has no buttons.
      expect(composer.parents[0]).not.toHaveProperty('actions');
      expect(poster.posts[0]?.blocks).toBeUndefined();
    });

    it('opens only one thread when the same update runs twice', async () => {
      await run({ kind: 'OPENED', ticketId: TICKET });
      await run({ kind: 'OPENED', ticketId: TICKET }, 'task-2');

      expect(poster.posts).toHaveLength(1);
    });

    it.each([
      ['Slack is not connected (ADR-0037)', () => (connected = false)],
      ['the product has no channel', () => void bindings.remove(`PRODUCT:${PRODUCT}`)],
      ['the ticket is gone', () => (digests.ticket = undefined)],
    ])('posts nothing when %s', async (_, arrange) => {
      arrange();

      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });
      expect(poster.posts).toEqual([]);
    });
  });

  describe('an update of the ticket', () => {
    it('is a reply in its thread', async () => {
      await run({ kind: 'OPENED', ticketId: TICKET });

      await run({ kind: 'STATUS_CHANGED', ticketId: TICKET, to: 'WAITING_CUSTOMER' });

      expect(sent(poster)[1]).toEqual({ ticketId: TICKET, channelId: 'C0PRODUCT', threadTs: '1760000000.000001', text: 'reply:STATUS_CHANGED' });
      expect(composer.replies).toEqual([{ kind: 'STATUS_CHANGED', to: 'WAITING_CUSTOMER' }]);
    });

    it('opens the thread first when the ticket has none yet (opened before Slack was connected)', async () => {
      await run({ kind: 'ASSIGNED', ticketId: TICKET });

      expect(poster.posts.map((posted) => [posted.channelId, posted.threadTs ?? null])).toEqual([
        ['C0PRODUCT', null],
        ['C0PRODUCT', '1760000000.000001'],
      ]);
      expect(composer.replies).toEqual([{ kind: 'ASSIGNED', assigneeName: 'Ada Lovelace' }]);
    });

    it('mirrors a customer message, an internal note and a reply sent to the customer with their text', async () => {
      digests.messages.set('note', { ticketId: TICKET, visibility: 'INTERNAL', author: 'AGENT', authorName: 'Ada Lovelace', body: 'CANARY-NOTE', attachments: 0 });
      digests.messages.set('reply', { ticketId: TICKET, visibility: 'PUBLIC', author: 'AGENT', authorName: 'Ada Lovelace', body: 'CANARY-REPLY', attachments: 0 });

      await run({ kind: 'CUSTOMER_MESSAGE', ticketId: TICKET, messageId: MESSAGE });
      await run({ kind: 'INTERNAL_NOTE', ticketId: TICKET, messageId: 'note' });
      await run({ kind: 'REPLY_SENT', ticketId: TICKET, messageId: 'reply' });

      expect(composer.replies).toEqual([
        { kind: 'CUSTOMER_MESSAGE', authorName: 'Jane Customer', body: 'CANARY-BODY: it fails again', attachments: 1 },
        { kind: 'INTERNAL_NOTE', authorName: 'Ada Lovelace', body: 'CANARY-NOTE', attachments: 0 },
        { kind: 'REPLY_SENT', authorName: 'Ada Lovelace', body: 'CANARY-REPLY', attachments: 0 },
      ]);
    });

    it('does not mirror a note back into the channel it was written in from Slack (SP-19), only into the others', async () => {
      digests.messages.set('note', { ticketId: TICKET, visibility: 'INTERNAL', author: 'AGENT', authorName: 'Ada Lovelace', body: 'CANARY-NOTE', attachments: 0 });
      await run({ kind: 'OPENED', ticketId: TICKET });
      await echoes.remember('note', 'C0PRODUCT', NOW);

      expect(await run({ kind: 'INTERNAL_NOTE', ticketId: TICKET, messageId: 'note' })).toEqual({ kind: 'DONE' });
      expect(poster.posts).toHaveLength(1);
      expect(composer.replies).toEqual([]);
    });

    it('mirrors into the product thread a note written from Slack in another channel (a team\'s thread)', async () => {
      digests.messages.set('note', { ticketId: TICKET, visibility: 'INTERNAL', author: 'AGENT', authorName: 'Ada Lovelace', body: 'CANARY-NOTE', attachments: 0 });
      await run({ kind: 'OPENED', ticketId: TICKET });
      await echoes.remember('note', 'G0TEAM', NOW);

      expect(await run({ kind: 'INTERNAL_NOTE', ticketId: TICKET, messageId: 'note' })).toEqual({ kind: 'DONE' });
      expect(poster.posts.at(-1)).toMatchObject({ channelId: 'C0PRODUCT', threadTs: '1760000000.000001' });
      expect(composer.replies).toEqual([{ kind: 'INTERNAL_NOTE', authorName: 'Ada Lovelace', body: 'CANARY-NOTE', attachments: 0 }]);
    });

    it('never mirrors a message of another ticket, nor a note announced as a customer message', async () => {
      digests.messages.set('other', { ticketId: 'another-ticket', visibility: 'PUBLIC', author: 'CUSTOMER', authorName: 'Someone', body: 'x', attachments: 0 });
      digests.messages.set('note', { ticketId: TICKET, visibility: 'INTERNAL', author: 'AGENT', authorName: 'Ada', body: 'CANARY-NOTE', attachments: 0 });

      await run({ kind: 'CUSTOMER_MESSAGE', ticketId: TICKET, messageId: 'other' });
      await run({ kind: 'CUSTOMER_MESSAGE', ticketId: TICKET, messageId: 'note' });

      expect(composer.replies).toEqual([]);
    });
  });

  describe('a Slack Connect (external) channel', () => {
    beforeEach(async () => {
      await bindings.put(binding(`PRODUCT:${PRODUCT}`, 'C0SHARED', true));
    });

    it('gets a parent with the number, the status and the link only: no subject, contact or company', async () => {
      await run({ kind: 'OPENED', ticketId: TICKET });

      expect(composer.parents).toEqual([{ audience: 'EXTERNAL', ticketId: TICKET, number: 'AAA-7', inTriage: false, statusCategory: 'OPEN' }]);
    });

    it('never receives an internal note, an assignment or the text of a message (golden rule 2)', async () => {
      digests.messages.set('note', { ticketId: TICKET, visibility: 'INTERNAL', author: 'AGENT', authorName: 'Ada', body: 'CANARY-NOTE', attachments: 0 });
      digests.messages.set('reply', { ticketId: TICKET, visibility: 'PUBLIC', author: 'AGENT', authorName: 'Ada', body: 'CANARY-REPLY', attachments: 0 });
      await run({ kind: 'OPENED', ticketId: TICKET });

      await run({ kind: 'INTERNAL_NOTE', ticketId: TICKET, messageId: 'note' });
      await run({ kind: 'ASSIGNED', ticketId: TICKET });
      await run({ kind: 'CUSTOMER_MESSAGE', ticketId: TICKET, messageId: MESSAGE });
      await run({ kind: 'REPLY_SENT', ticketId: TICKET, messageId: 'reply' });
      await run({ kind: 'STATUS_CHANGED', ticketId: TICKET, to: 'SOLVED' });

      expect(composer.replies).toEqual([{ kind: 'CUSTOMER_MESSAGE' }, { kind: 'REPLY_SENT' }, { kind: 'STATUS_CHANGED', to: 'SOLVED' }]);
      expect(JSON.stringify(poster.posts)).not.toContain('CANARY');
    });

    it('never hears of an escalation: the number, the status and the link are all it gets (golden rule 2, SP-18)', async () => {
      await run({ kind: 'OPENED', ticketId: TICKET });
      await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'OPENED' });
      await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'RESOLVED' });
      expect(composer.replies).toEqual([]);
    });
  });

  describe('a channel shared with another organization after it was chosen', () => {
    beforeEach(() => {
      audiences.now.set('C0PRODUCT', 'EXTERNAL');
    });

    it('is treated as external from the next post on: Slack is asked, the binding is not trusted', async () => {
      digests.messages.set('note', { ticketId: TICKET, visibility: 'INTERNAL', author: 'AGENT', authorName: 'Ada', body: 'CANARY-NOTE', attachments: 0 });

      await run({ kind: 'OPENED', ticketId: TICKET });
      await run({ kind: 'INTERNAL_NOTE', ticketId: TICKET, messageId: 'note' });
      await run({ kind: 'CUSTOMER_MESSAGE', ticketId: TICKET, messageId: MESSAGE });

      expect(composer.parents).toEqual([{ audience: 'EXTERNAL', ticketId: TICKET, number: 'AAA-7', inTriage: false, statusCategory: 'OPEN' }]);
      expect(composer.replies).toEqual([{ kind: 'CUSTOMER_MESSAGE' }]);
      expect(JSON.stringify(poster.posts)).not.toContain('CANARY');
    });

    it('posts nothing and retries when Slack cannot tell who reads the channel', async () => {
      audiences.now.set('C0PRODUCT', undefined);

      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'RETRY' });
      expect(poster.posts).toEqual([]);
      expect(await threads.find(TICKET, 'C0PRODUCT')).toBeUndefined();
    });
  });

  describe('a ticket classified out of triage (ADR-0018)', () => {
    beforeEach(async () => {
      digests.ticket = aTicket({ productId: null, productName: null, number: 'TRI-3', statusCategory: null });
      await run({ kind: 'OPENED', ticketId: TICKET });
      digests.ticket = aTicket({ number: 'TRI-3' });
    });

    it('opens a thread in the product channel and says so in the triage thread', async () => {
      await run({ kind: 'TRIAGED', ticketId: TICKET });

      expect(poster.posts.map((posted) => [posted.channelId, posted.threadTs ?? null, posted.text])).toEqual([
        ['C0TRIAGE', null, 'parent:TRI-3'],
        ['C0PRODUCT', null, 'parent:TRI-3'],
        ['C0TRIAGE', '1760000000.000001', 'reply:TRIAGED_AWAY'],
      ]);
      expect(composer.replies).toEqual([{ kind: 'TRIAGED_AWAY', productName: 'Product A' }]);
    });

    it('says so only in the triage thread, never in the newest thread of another channel (a team escalation thread)', async () => {
      await threads.claim(TICKET, 'G0TEAM', 'escalation', NOW);
      await threads.complete(TICKET, 'G0TEAM', 'escalation', '1760000000.900000', new Date(NOW.getTime() + 60_000));
      await bindings.remove(`PRODUCT:${PRODUCT}`);

      await run({ kind: 'TRIAGED', ticketId: TICKET });

      expect(poster.posts.map((posted) => [posted.channelId, posted.threadTs ?? null])).toEqual([
        ['C0TRIAGE', null],
        ['C0TRIAGE', '1760000000.000001'],
      ]);
    });

    it('never names the product in a triage channel shared with another organization (an internal triage decision)', async () => {
      audiences.now.set('C0TRIAGE', 'EXTERNAL');

      expect(await run({ kind: 'TRIAGED', ticketId: TICKET })).toEqual({ kind: 'DONE' });

      expect(composer.replies).toEqual([]);
      expect(poster.posts.map((posted) => posted.channelId)).toEqual(['C0TRIAGE', 'C0PRODUCT']);
    });

    it('continues in the product thread afterwards', async () => {
      await run({ kind: 'TRIAGED', ticketId: TICKET });

      await run({ kind: 'STATUS_CHANGED', ticketId: TICKET, to: 'OPEN' });

      expect(sent(poster).at(-1)).toEqual({ ticketId: TICKET, channelId: 'C0PRODUCT', threadTs: '1760000000.000002', text: 'reply:STATUS_CHANGED' });
    });
  });

  describe('the pace of Slack (ADR-0054 §8)', () => {
    it('waits for the channel\'s next slot (about one message a second) instead of posting', async () => {
      pace.waitUntil = new Date(NOW.getTime() + 800);

      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'WAIT', until: new Date(NOW.getTime() + 800) });
      expect(poster.posts).toEqual([]);
    });

    it('waits until the instant a 429 asks for, and the thread is opened by the next run', async () => {
      poster.next = [{ kind: 'RATE_LIMITED', retryAfterSeconds: 30 }];

      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'WAIT', until: new Date(NOW.getTime() + 30_000) });
      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });
      expect(poster.posts).toHaveLength(1);
    });

    it('keeps each run\'s slot for that run (the task id holds it)', async () => {
      await run({ kind: 'ASSIGNED', ticketId: TICKET }, 'task-9');

      expect(pace.holders).toEqual(['task-9', 'task-9']);
    });

    it('waits out a 429 on a reply too, at least a second', async () => {
      await run({ kind: 'OPENED', ticketId: TICKET });
      poster.next = [{ kind: 'RATE_LIMITED', retryAfterSeconds: 0 }];

      expect(await run({ kind: 'REOPENED', ticketId: TICKET })).toEqual({ kind: 'WAIT', until: new Date(NOW.getTime() + 1_000) });
    });

    it('waits while another run is opening the same thread, so a ticket never gets two', async () => {
      expect(await threads.claim(TICKET, 'C0PRODUCT', 'task-0', NOW)).toEqual({ kind: 'CLAIMED' });

      expect(await run({ kind: 'STATUS_CHANGED', ticketId: TICKET, to: 'OPEN' })).toEqual({ kind: 'WAIT', until: new Date(NOW.getTime() + 2_000) });
      expect(poster.posts).toEqual([]);
    });
  });

  describe('a failure', () => {
    it('is retried when Slack does not answer, and the thread can be opened again', async () => {
      poster.next = [{ kind: 'UNAVAILABLE' }];

      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'RETRY' });
      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });
    });

    it('never posts a parent twice when Slack took the first one without answering: it is found again by its mark', async () => {
      poster.next = ['LANDED'];

      expect(await run({ kind: 'ASSIGNED', ticketId: TICKET })).toEqual({ kind: 'RETRY' });
      expect(await run({ kind: 'STATUS_CHANGED', ticketId: TICKET, to: 'OPEN' }, 'task-2')).toEqual({ kind: 'WAIT', until: new Date(NOW.getTime() + 2_000) });
      clock.advance({ seconds: 5 });
      expect(await run({ kind: 'ASSIGNED', ticketId: TICKET })).toEqual({ kind: 'DONE' });

      expect(poster.posts.map((posted) => posted.threadTs ?? null)).toEqual([null, '1760000000.000001']);
      expect(await threads.find(TICKET, 'C0PRODUCT')).toBe('1760000000.000001');
      expect(logger.warnings).toEqual([{ event: 'slack_post_uncertain', fields: { ticketId: TICKET, channelId: 'C0PRODUCT' } }]);
    });

    it('posts the parent again when Slack has no trace of the unanswered one, and waits while it cannot look', async () => {
      poster.next = [{ kind: 'UNCERTAIN' }];
      await run({ kind: 'OPENED', ticketId: TICKET });

      poster.searchFails = true;
      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'RETRY' });
      expect(poster.posts).toEqual([]);

      poster.searchFails = false;
      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });
      expect(poster.posts).toHaveLength(1);
    });

    it('looks for the unanswered parent from one client timeout (and a margin for the clocks) before the post was found unanswered', async () => {
      poster.next = [{ kind: 'UNCERTAIN' }];
      await run({ kind: 'OPENED', ticketId: TICKET });

      await run({ kind: 'OPENED', ticketId: TICKET });

      expect(poster.searchedSince).toEqual([new Date(NOW.getTime() - 15_000)]);
    });

    it('gives up looking after ten minutes it could not look, and posts the parent: one duplicate is better than a thread that never opens', async () => {
      poster.next = [{ kind: 'UNCERTAIN' }];
      await run({ kind: 'OPENED', ticketId: TICKET });
      poster.searchFails = true;

      clock.advance({ minutes: 9 });
      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'RETRY' });
      clock.advance({ minutes: 1 });
      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });

      expect(poster.posts).toHaveLength(1);
      expect(logger.warnings.at(-1)).toEqual({ event: 'slack_parent_search_expired', fields: { ticketId: TICKET, channelId: 'C0PRODUCT' } });
    });

    it('keeps the mark of an unanswered parent posted after another run took its claim over: that run looks for it before posting', async () => {
      poster.next = ['LANDED'];
      poster.during = async () => {
        poster.during = undefined;
        await threads.claim(TICKET, 'C0PRODUCT', 'task-2', new Date(NOW.getTime() + 61_000));
      };
      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'RETRY' });

      clock.advance({ seconds: 62 });
      expect(await run({ kind: 'OPENED', ticketId: TICKET }, 'task-2')).toEqual({ kind: 'DONE' });

      expect(poster.posts).toHaveLength(1);
      expect(await threads.find(TICKET, 'C0PRODUCT')).toBe('1760000000.000001');
    });

    it('never repeats a reply Slack may have taken without answering: it is dropped, with a warning', async () => {
      await run({ kind: 'OPENED', ticketId: TICKET });
      poster.next = [{ kind: 'UNCERTAIN' }];

      expect(await run({ kind: 'REOPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });
      expect(logger.warnings).toEqual([{ event: 'slack_post_uncertain', fields: { ticketId: TICKET, channelId: 'C0PRODUCT' } }]);
    });

    it('never replies in a parent it posted after another run took its claim over: it waits for the recorded thread', async () => {
      poster.during = async () => {
        poster.during = undefined;
        await threads.claim(TICKET, 'C0PRODUCT', 'task-2', new Date(NOW.getTime() + 61_000));
        await threads.complete(TICKET, 'C0PRODUCT', 'task-2', '1760000000.999999', new Date(NOW.getTime() + 62_000));
      };

      expect(await run({ kind: 'REOPENED', ticketId: TICKET })).toEqual({ kind: 'WAIT', until: new Date(NOW.getTime() + 2_000) });
      expect(composer.replies).toEqual([]);
      expect(logger.warnings).toEqual([{ event: 'slack_thread_parent_orphaned', fields: { ticketId: TICKET, channelId: 'C0PRODUCT' } }]);

      expect(await run({ kind: 'REOPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });
      expect(poster.posts.at(-1)?.threadTs).toBe('1760000000.999999');
    });

    it('drops a reply Slack refuses, and a discard in an external channel, but says a reopening there', async () => {
      await bindings.put(binding(`PRODUCT:${PRODUCT}`, 'C0SHARED', true));
      await run({ kind: 'OPENED', ticketId: TICKET });

      await run({ kind: 'DISCARDED', ticketId: TICKET });
      await run({ kind: 'REOPENED', ticketId: TICKET });
      poster.next = [{ kind: 'REFUSED', code: 'is_archived' }];
      expect(await run({ kind: 'REOPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });

      expect(composer.replies).toEqual([{ kind: 'REOPENED' }, { kind: 'REOPENED' }]);
    });

    it('drops the update when Slack refuses the channel (the bot was removed), logging the code only', async () => {
      poster.next = [{ kind: 'REFUSED', code: 'not_in_channel' }];

      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });
      expect(logger.warnings).toEqual([{ event: 'slack_post_refused', fields: { ticketId: TICKET, channelId: 'C0PRODUCT', code: 'not_in_channel' } }]);
      expect(await threads.find(TICKET, 'C0PRODUCT')).toBeUndefined();
    });
  });

  // SP-18: every step of an escalation is told in the ticket's thread of an internal channel, as a fact: never its reason, summary or notes.
  it('tells an internal channel the steps of an escalation of the ticket', async () => {
    await run({ kind: 'OPENED', ticketId: TICKET });
    await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'OPENED' });
    await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'RETURNED' });
    expect(composer.replies).toEqual([
      { kind: 'ESCALATION', event: 'OPENED', actions: { ticketId: TICKET, escalationId: ESCALATION, answer: false } },
      { kind: 'ESCALATION', event: 'RETURNED' },
    ]);
  });

  // ADR-0056 §4: the steps that leave the escalation open carry the help desk's buttons, so it never needs the team channels.
  it('gives the steps that leave an escalation open the help desk buttons, «Responder» only to a request for information', async () => {
    await run({ kind: 'OPENED', ticketId: TICKET });
    for (const event of ['OPENED', 'TAKEN', 'ASSIGNED', 'INFORMATION_REQUESTED', 'INFORMATION_PROVIDED', 'REDIRECTED', 'RELEASED', 'RESOLVED', 'RETURNED'] as const) await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event });

    const replies = poster.posts.filter((posted) => posted.threadTs !== undefined);
    expect(replies.map((posted) => posted.blocks)).toEqual([
      ...['OPENED', 'TAKEN', 'ASSIGNED'].map(() => [{ actions: { ticketId: TICKET, escalationId: ESCALATION, answer: false } }]), // ADR-0071 §5: assigned, still open
      [{ actions: { ticketId: TICKET, escalationId: ESCALATION, answer: true } }],
      ...['INFORMATION_PROVIDED', 'REDIRECTED', 'RELEASED'].map(() => [{ actions: { ticketId: TICKET, escalationId: ESCALATION, answer: false } }]), // ADR-0065: released, still open
      undefined,
      undefined,
    ]);
  });

  // ADR-0071 §5, §9: an assignment is a fact without names; a release by a person is a warning that the team must take it, with the help desk buttons.
  it('tells an assignment and a release by a person as facts, with no text whatever the content setting', async () => {
    content.on = true;
    await run({ kind: 'OPENED', ticketId: TICKET });
    await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'ASSIGNED' });
    await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'RELEASED', releasedByAgent: true });
    await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'RELEASED' });
    const actions = { ticketId: TICKET, escalationId: ESCALATION, answer: false };
    expect(composer.replies).toEqual([
      { kind: 'ESCALATION', event: 'ASSIGNED', actions },
      { kind: 'ESCALATION', event: 'RELEASED', actions, releasedByAgent: true },
      { kind: 'ESCALATION', event: 'RELEASED', actions },
    ]);
  });

  it('tells a channel shared with another organization nothing of an escalation, and offers no button there (golden rule 2)', async () => {
    await run({ kind: 'OPENED', ticketId: TICKET });
    audiences.now.set('C0PRODUCT', 'EXTERNAL');
    await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'INFORMATION_REQUESTED' });
    expect(poster.posts.filter((posted) => posted.threadTs !== undefined)).toEqual([]);
  });

  // ADR-0070 §2: with the organization's integration content on, the steps of an escalation carry their text in the ticket's thread of an internal channel.
  describe('the text of an escalation step (ADR-0070)', () => {
    beforeEach(async () => {
      await run({ kind: 'OPENED', ticketId: TICKET });
    });

    it('reads no text while the setting is off: the step is the fact, as before', async () => {
      await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'OPENED' });

      expect(composer.replies).toEqual([{ kind: 'ESCALATION', event: 'OPENED', actions: { ticketId: TICKET, escalationId: ESCALATION, answer: false } }]);
      expect(digests.stepReads).toEqual([]);
    });

    it('gives the opening its reason and summary, and a resolution its closing text, read when the post is composed', async () => {
      content.on = true;
      await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'OPENED' });
      await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'RESOLVED' });

      expect(composer.replies).toEqual([
        { kind: 'ESCALATION', event: 'OPENED', actions: { ticketId: TICKET, escalationId: ESCALATION, answer: false }, content: { ticketId: TICKET, text: { kind: 'REASON_AND_SUMMARY', reason: 'CANARY-REASON', summary: 'CANARY-SUMMARY' } } },
        { kind: 'ESCALATION', event: 'RESOLVED', content: { ticketId: TICKET, text: { kind: 'TEXT', text: 'CANARY-CLOSURE: fixed in 4.2' } } },
      ]);
    });

    it('follows the value in force when the post leaves, not when the step happened (§4)', async () => {
      content.on = true;
      await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'RESOLVED' });
      content.on = false;
      await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'RESOLVED' });

      expect(composer.replies.map((view) => view.kind === 'ESCALATION' && view.content !== undefined)).toEqual([true, false]);
    });

    it('tells the fact alone when the text is gone or the escalation is not the ticket\'s', async () => {
      content.on = true;
      digests.escalationSteps.set(`${ESCALATION}:RESOLVED`, { ticketIds: ['00000000-0000-7000-8000-0000000000ff'], text: { kind: 'TEXT', text: 'CANARY-OTHER' } });
      await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'RESOLVED' });
      await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'RETURNED' });

      expect(composer.replies).toEqual([{ kind: 'ESCALATION', event: 'RESOLVED' }, { kind: 'ESCALATION', event: 'RETURNED' }]);
    });

    it('gives a request for information its question, the answer its answer and a redirection its reason, each the exact one the update names', async () => {
      content.on = true;
      await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'INFORMATION_REQUESTED', requestId: REQUEST });
      await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'INFORMATION_PROVIDED', requestId: REQUEST });
      await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'REDIRECTED', leg: 1 });

      expect(composer.replies.map((view) => (view.kind === 'ESCALATION' ? view.content?.text : undefined))).toEqual([
        { kind: 'TEXT', text: 'CANARY-QUESTION: which build?' },
        { kind: 'TEXT', text: 'CANARY-ANSWER: 4.1' },
        { kind: 'TEXT', text: 'CANARY-REDIRECT: billing owns it' },
      ]);
      expect(composer.replies[0]).toMatchObject({ actions: { answer: true } });
    });

    it('tells an update queued before it named the request or the leg as the fact alone', async () => {
      content.on = true;
      await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'INFORMATION_REQUESTED' });
      await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'REDIRECTED' });

      expect(composer.replies.map((view) => view.kind === 'ESCALATION' && view.content !== undefined)).toEqual([false, false]);
    });

    it('asks nothing for a step without text', async () => {
      content.on = true;
      await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'TAKEN' });

      expect(digests.stepReads).toEqual([]);
    });

    it('gives a channel shared with another organization nothing, on or off (golden rule 2)', async () => {
      content.on = true;
      audiences.now.set('C0PRODUCT', 'EXTERNAL');
      await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'RESOLVED' });

      expect(poster.posts.filter((posted) => posted.threadTs !== undefined)).toEqual([]);
      expect(digests.stepReads).toEqual([]);
    });
  });

  // ADR-0070 §2: with the content on, a mirrored message lists its files by name, each linking to the ticket; off, their number as before.
  describe('the files of a mirrored message (ADR-0070)', () => {
    beforeEach(async () => {
      await run({ kind: 'OPENED', ticketId: TICKET });
    });

    it('says how many files there are while the setting is off, without reading their names', async () => {
      await run({ kind: 'CUSTOMER_MESSAGE', ticketId: TICKET, messageId: MESSAGE });

      expect(composer.replies).toEqual([{ kind: 'CUSTOMER_MESSAGE', authorName: 'Jane Customer', body: 'CANARY-BODY: it fails again', attachments: 1 }]);
      expect(digests.nameReads).toEqual([]);
    });

    it('names them, with the ticket they link to, once it is on', async () => {
      content.on = true;
      await run({ kind: 'CUSTOMER_MESSAGE', ticketId: TICKET, messageId: MESSAGE });

      expect(composer.replies).toEqual([{ kind: 'CUSTOMER_MESSAGE', authorName: 'Jane Customer', body: 'CANARY-BODY: it fails again', attachments: 1, files: { ticketId: TICKET, inTriage: false, names: ['CANARY-FILE.pdf'] } }]);
    });

    it('reads no name for a message without files, nor for a channel shared with another organization', async () => {
      content.on = true;
      digests.messages.set(MESSAGE, { ticketId: TICKET, visibility: 'PUBLIC', author: 'CUSTOMER', authorName: 'Jane Customer', body: 'no files', attachments: 0 });
      await run({ kind: 'CUSTOMER_MESSAGE', ticketId: TICKET, messageId: MESSAGE });
      audiences.now.set('C0PRODUCT', 'EXTERNAL');
      digests.messages.set(MESSAGE, { ticketId: TICKET, visibility: 'PUBLIC', author: 'CUSTOMER', authorName: 'Jane Customer', body: 'x', attachments: 2 });
      await run({ kind: 'CUSTOMER_MESSAGE', ticketId: TICKET, messageId: MESSAGE });

      expect(digests.nameReads).toEqual([]);
    });
  });

  describe('the thread of an escalation in the team channel (SP-18)', () => {
    const TEAM = '00000000-0000-7000-8000-0000000000b1';

    it('opens the ticket\'s thread in the team\'s channel once, and answers its ts', async () => {
      await bindings.put(binding(`TEAM:${TEAM}`, 'G0TEAM'));

      expect(await post.openTeamThread(TEAM, TICKET, 'task-1')).toEqual({ kind: 'DONE', threadTs: '1760000000.000001' });
      expect(await post.openTeamThread(TEAM, TICKET, 'task-2')).toEqual({ kind: 'DONE', threadTs: '1760000000.000001' });
      expect(poster.posts.map((posted) => posted.channelId)).toEqual(['G0TEAM']);
    });

    it('gives the team\'s parent the escalation buttons of that team (SP-19), and an external team channel none', async () => {
      await bindings.put(binding(`TEAM:${TEAM}`, 'G0TEAM'));
      await post.openTeamThread(TEAM, TICKET, 'task-1');
      expect(composer.parents[0]).toMatchObject({ audience: 'INTERNAL', actions: { kind: 'ESCALATION', teamId: TEAM } });

      await bindings.put(binding(`TEAM:${TEAM}`, 'G0SHARED', true));
      await post.openTeamThread(TEAM, TICKET, 'task-2');
      expect(composer.parents[1]).toEqual({ audience: 'EXTERNAL', ticketId: TICKET, number: 'AAA-7', inTriage: false, statusCategory: 'OPEN' });
      expect(poster.posts[1]?.blocks).toBeUndefined();
    });

    it('posts nothing for a team without a channel', async () => {
      expect(await post.openTeamThread(TEAM, TICKET, 'task-1')).toEqual({ kind: 'DONE' });
      expect(poster.posts).toEqual([]);
    });

    // ADR-0070 §2: with the content on, the team reads in its own thread what it needs: the opening, a redirection to it, its question and the answer.
    describe('the steps of the escalation in the team thread (ADR-0070)', () => {
      const step = (event: EscalationStep, exact: { requestId?: string; leg?: number } = {}) => ({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event, ...exact, teamId: TEAM }) as const;
      const teamReplies = () => poster.posts.filter((posted) => posted.channelId === 'G0TEAM' && posted.threadTs !== undefined);
      beforeEach(() => bindings.put(binding(`TEAM:${TEAM}`, 'G0TEAM')));

      it('posts nothing there while the setting is off, not even the thread', async () => {
        expect(await run(step('INFORMATION_REQUESTED', { requestId: REQUEST }))).toEqual({ kind: 'DONE' });
        expect(poster.posts).toEqual([]);
      });

      it('tells the opening with its reason and summary, opening the team thread when missing', async () => {
        content.on = true;
        await run(step('OPENED'));

        expect(poster.posts.map((posted) => [posted.channelId, posted.threadTs === undefined ? 'parent' : 'reply'])).toEqual([['G0TEAM', 'parent'], ['G0TEAM', 'reply']]);
        expect(composer.replies).toEqual([{ kind: 'ESCALATION', event: 'OPENED', thread: 'TEAM', content: { ticketId: TICKET, text: { kind: 'REASON_AND_SUMMARY', reason: 'CANARY-REASON', summary: 'CANARY-SUMMARY' } } }]);
        expect(teamReplies()[0]?.blocks).toBeUndefined();
      });

      // ADR-0070 §2 (clarified 2026-10-20 by the user's decision): the new team reads the escalation's reason and summary, as on an opening, and why it was
      // redirected to it.
      it('tells a redirection to the team with the escalation\'s reason and summary and the reason of that redirection', async () => {
        content.on = true;
        await run(step('REDIRECTED', { leg: 1 }));

        expect(composer.replies).toEqual([
          { kind: 'ESCALATION', event: 'REDIRECTED', thread: 'TEAM', content: { ticketId: TICKET, text: { kind: 'REASON_AND_SUMMARY', reason: 'CANARY-REASON', summary: 'CANARY-SUMMARY', redirectReason: 'CANARY-REDIRECT: billing owns it' } } },
        ]);
      });

      it('tells a redirection queued before it named its leg with the reason and summary only', async () => {
        content.on = true;
        await run(step('REDIRECTED'));

        expect(composer.replies).toEqual([{ kind: 'ESCALATION', event: 'REDIRECTED', thread: 'TEAM', content: { ticketId: TICKET, text: { kind: 'REASON_AND_SUMMARY', reason: 'CANARY-REASON', summary: 'CANARY-SUMMARY' } } }]);
      });

      it('tells the question and the answer without the help desk buttons', async () => {
        content.on = true;
        await run(step('INFORMATION_REQUESTED', { requestId: REQUEST }));
        await run(step('INFORMATION_PROVIDED', { requestId: REQUEST }));

        expect(composer.replies).toEqual([
          { kind: 'ESCALATION', event: 'INFORMATION_REQUESTED', thread: 'TEAM', content: { ticketId: TICKET, text: { kind: 'TEXT', text: 'CANARY-QUESTION: which build?' } } },
          { kind: 'ESCALATION', event: 'INFORMATION_PROVIDED', thread: 'TEAM', content: { ticketId: TICKET, text: { kind: 'TEXT', text: 'CANARY-ANSWER: 4.1' } } },
        ]);
        expect(teamReplies().map((posted) => posted.blocks)).toEqual([undefined, undefined]);
      });

      it('tells the fact alone when the text is gone, and nothing for a step the team thread does not tell', async () => {
        content.on = true;
        await run(step('INFORMATION_PROVIDED'));
        await run(step('RESOLVED'));

        expect(composer.replies).toEqual([{ kind: 'ESCALATION', event: 'INFORMATION_PROVIDED', thread: 'TEAM' }]);
      });

      // ADR-0071 §9: the team that must take it again reads it in its own thread, the setting on or off: the step has no text a person wrote.
      it.each([false, true])('tells a release by a person in the team thread, with the content setting %s, without buttons', async (on) => {
        content.on = on;
        await run({ ...step('RELEASED'), releasedByAgent: true });

        expect(composer.replies).toEqual([{ kind: 'ESCALATION', event: 'RELEASED', thread: 'TEAM', releasedByAgent: true }]);
        expect(teamReplies().map((posted) => posted.blocks)).toEqual([undefined]);
      });

      it('gives a release by a person nothing in a team channel shared with another organization (golden rule 2)', async () => {
        await bindings.put(binding(`TEAM:${TEAM}`, 'G0SHARED', true));
        await run({ ...step('RELEASED'), releasedByAgent: true });

        expect(poster.posts).toEqual([]);
      });

      it('tells the team thread nothing of an assignment, and nothing of the system\'s release', async () => {
        content.on = true;
        await run(step('ASSIGNED'));
        await run(step('RELEASED'));

        expect(poster.posts).toEqual([]);
      });

      it('gives a team channel shared with another organization nothing (golden rule 2)', async () => {
        content.on = true;
        await bindings.put(binding(`TEAM:${TEAM}`, 'G0SHARED', true));
        await run(step('OPENED'));

        expect(poster.posts).toEqual([]);
      });

      it('posts nothing for a team without a channel', async () => {
        content.on = true;
        await bindings.put(binding(`TEAM:${TEAM}`, 'G0TEAM'));
        await run({ ...step('OPENED'), teamId: '00000000-0000-7000-8000-0000000000b9' });

        expect(poster.posts).toEqual([]);
      });
    });

    // ADR-0056 §3: a note of the escalation reaches both threads, with its author and text, in internal channels only.
    describe('a note of the escalation', () => {
      const note = (teamId: string | null) => ({ kind: 'ESCALATION_NOTE', ticketId: TICKET, escalationId: ESCALATION, noteId: NOTE, teamId }) as const;
      beforeEach(() => bindings.put(binding(`TEAM:${TEAM}`, 'G0TEAM')));

      it('is posted in the ticket\'s thread of the product channel and in the one of the team channel', async () => {
        expect(await run(note(null))).toEqual({ kind: 'DONE' });
        expect(await run(note(TEAM))).toEqual({ kind: 'DONE' });

        expect(composer.replies).toEqual([
          { kind: 'ESCALATION_NOTE', authorName: 'Grace Hopper', body: 'CANARY-NOTE: checked the logs' },
          { kind: 'ESCALATION_NOTE', authorName: 'Grace Hopper', body: 'CANARY-NOTE: checked the logs' },
        ]);
        expect(poster.posts.filter((posted) => posted.threadTs !== undefined).map((posted) => [posted.channelId, posted.text])).toEqual([['C0PRODUCT', 'reply:ESCALATION_NOTE'], ['G0TEAM', 'reply:ESCALATION_NOTE']]);
      });

      it('is not posted back into the channel it was written in', async () => {
        await echoes.remember(NOTE, 'G0TEAM', NOW);
        await run(note(TEAM));
        await run(note(null));
        expect(poster.posts.filter((posted) => posted.threadTs !== undefined).map((posted) => posted.channelId)).toEqual(['C0PRODUCT']);
      });

      it('never reaches a channel shared with another organization, not even as a fact (golden rule 2)', async () => {
        audiences.now.set('C0PRODUCT', 'EXTERNAL');
        await bindings.put(binding(`TEAM:${TEAM}`, 'G0SHARED', true));
        await run(note(null));
        await run(note(TEAM));
        expect(composer.replies).toEqual([]);
        expect(poster.posts.filter((posted) => posted.threadTs !== undefined)).toEqual([]);
      });

      it('posts nothing for a note that is not of that ticket, or a team without a channel', async () => {
        digests.escalationNotes.set(`${ESCALATION}:${NOTE}`, { ticketIds: ['00000000-0000-7000-8000-0000000000c9'], authorName: null, body: 'x' });
        await run(note(null));
        await bindings.remove(`TEAM:${TEAM}`);
        digests.escalationNotes.set(`${ESCALATION}:${NOTE}`, { ticketIds: [TICKET], authorName: null, body: 'x' });
        await run(note(TEAM));
        expect(poster.posts.filter((posted) => posted.threadTs !== undefined)).toEqual([]);
      });
    });

    it('is opened by the TEAM_THREAD update an escalation schedules', async () => {
      await bindings.put(binding(`TEAM:${TEAM}`, 'G0TEAM'));
      expect(await run({ kind: 'TEAM_THREAD', ticketId: TICKET, teamId: TEAM })).toEqual({ kind: 'DONE' });
      expect(poster.posts.map((posted) => [posted.channelId, posted.threadTs])).toEqual([['G0TEAM', undefined]]);
    });
  });
  // ADR-0118 §12, Q11: the shared custom field values in the parent of the ticket's thread and of the escalation's thread in a team channel, internal channels only.
  describe('the shared custom field values of the parent (ADR-0118 §12)', () => {
    const TEAM = '00000000-0000-7000-8000-0000000000b1';
    const PROJECT = { label: 'Obra', text: 'Las Condes', writtenByPerson: false };
    const NOTES = { label: 'Notas', text: 'CANARY-FIELD-TEXT', writtenByPerson: true };

    beforeEach(() => {
      fields.fields = [PROJECT, NOTES];
    });

    it('shows the option and other values in an internal parent, and a TEXT value only while the organization shows message content', async () => {
      await run({ kind: 'OPENED', ticketId: TICKET });
      expect(composer.parents[0]).toMatchObject({ audience: 'INTERNAL', fields: [{ label: 'Obra', text: 'Las Condes' }] });

      content.on = true;
      await bindings.put(binding(`TEAM:${TEAM}`, 'G0TEAM'));
      await run({ kind: 'TEAM_THREAD', ticketId: TICKET, teamId: TEAM });
      expect(composer.parents[1]).toMatchObject({
        audience: 'INTERNAL',
        actions: { kind: 'ESCALATION', teamId: TEAM },
        fields: [
          { label: 'Obra', text: 'Las Condes' },
          { label: 'Notas', text: 'CANARY-FIELD-TEXT' },
        ],
      });
    });

    // ADR-0143 §10: a FILE field's count always travels; its names only while the organization shows message content, and never to an external channel.
    describe('a FILE field (ADR-0143 §10)', () => {
      const DRAWINGS = { label: 'Planos', text: '2 adjuntos', writtenByPerson: false, fileNames: ['CANARY-plano.png', 'CANARY-corte.pdf'] };

      it('shows only the count while the organization does not show message content, and the names linked to the ticket once it does', async () => {
        fields.fields = [PROJECT, DRAWINGS];
        await run({ kind: 'OPENED', ticketId: TICKET });
        expect(composer.parents[0]).toMatchObject({ audience: 'INTERNAL', fields: [{ label: 'Obra', text: 'Las Condes' }, { label: 'Planos', text: '2 adjuntos' }] });
        expect(JSON.stringify(composer.parents[0])).not.toContain('CANARY');
        expect(content.reads).toBe(1); // asked once for the names

        content.on = true;
        await run({ kind: 'FIELDS_CHANGED', ticketId: TICKET });
        expect(composer.parents[1]).toMatchObject({ fields: [{ label: 'Obra', text: 'Las Condes' }, { label: 'Planos', text: '2 adjuntos', fileNames: ['CANARY-plano.png', 'CANARY-corte.pdf'] }] });
      });

      it('does not ask for the content setting for a FILE field without a name', async () => {
        fields.fields = [PROJECT, { label: DRAWINGS.label, text: DRAWINGS.text, writtenByPerson: false }];
        await run({ kind: 'OPENED', ticketId: TICKET });
        expect(content.reads).toBe(0);
        expect(composer.parents[0]).toMatchObject({ fields: [{ label: 'Obra' }, { label: 'Planos', text: '2 adjuntos' }] });
      });

      it('gives an external channel neither the count nor the names (golden rule 2)', async () => {
        content.on = true;
        fields.fields = [DRAWINGS];
        await bindings.put(binding(`PRODUCT:${PRODUCT}`, 'C0SHARED', true));
        await run({ kind: 'OPENED', ticketId: TICKET });
        expect(composer.parents[0]).toMatchObject({ audience: 'EXTERNAL' });
        expect(composer.parents[0]).not.toHaveProperty('fields');
        expect(JSON.stringify(poster.posts)).not.toContain('CANARY');
      });
    });

    it('reads the content setting only for a TEXT value, when the parent is composed', async () => {
      fields.fields = [PROJECT];
      await run({ kind: 'OPENED', ticketId: TICKET });
      expect(content.reads).toBe(0);
      expect(fields.reads).toEqual([TICKET]);

      await run({ kind: 'ASSIGNED', ticketId: TICKET }); // a reply in the open thread composes no parent
      expect(fields.reads).toEqual([TICKET]);
    });

    it('leaves the parent as before when no value is shared, or every one is a TEXT while the content is off', async () => {
      fields.fields = [NOTES];
      await run({ kind: 'OPENED', ticketId: TICKET });
      expect(composer.parents[0]).not.toHaveProperty('fields');
    });

    it('never gives a value to a channel shared with another organization, not even asking for them (golden rule 2)', async () => {
      content.on = true;
      await bindings.put(binding(`PRODUCT:${PRODUCT}`, 'C0SHARED', true));
      await bindings.put(binding(`TEAM:${TEAM}`, 'G0TEAM'));
      audiences.now.set('G0TEAM', 'EXTERNAL'); // shared since it was chosen
      await run({ kind: 'OPENED', ticketId: TICKET });
      await run({ kind: 'TEAM_THREAD', ticketId: TICKET, teamId: TEAM });

      expect(composer.parents.map((parent) => parent.audience)).toEqual(['EXTERNAL', 'EXTERNAL']);
      for (const parent of composer.parents) expect(parent).not.toHaveProperty('fields');
      expect(fields.reads).toEqual([]);
      expect(JSON.stringify(poster.posts)).not.toContain('CANARY-FIELD-TEXT');
    });

    it('asks for none of a ticket in triage, which has no product and so no catalog', async () => {
      digests.ticket = aTicket({ productId: null, productName: null, number: 'TRI-3', statusCategory: null });
      await run({ kind: 'OPENED', ticketId: TICKET });
      expect(fields.reads).toEqual([]);
      expect(composer.parents[0]).not.toHaveProperty('fields');
    });
  });
  // ADR-0118 §12: a change of the values edits the parents already posted (the ticket's thread and the escalation's in a team channel), with the same rules.
  describe('refreshing the parents when the custom field values change (ADR-0118 §12)', () => {
    const TEAM = '00000000-0000-7000-8000-0000000000b1';
    const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b2';
    const PROJECT = { label: 'Obra', text: 'Las Condes', writtenByPerson: false };
    const NOTES = { label: 'Notas', text: 'CANARY-FIELD-TEXT', writtenByPerson: true };
    const changed = (): SlackThreadUpdate => ({ kind: 'FIELDS_CHANGED', ticketId: TICKET });
    const openBoth = async (): Promise<void> => {
      await bindings.put(binding(`TEAM:${TEAM}`, 'G0TEAM'));
      await run({ kind: 'OPENED', ticketId: TICKET });
      await run({ kind: 'TEAM_THREAD', ticketId: TICKET, teamId: TEAM });
    };

    it('edits the ticket parent and the team parent with the values now, keeping every other fact of each parent, and posts nothing new', async () => {
      await openBoth();
      const [productParent, teamParent] = composer.parents;
      fields.fields = [PROJECT];

      expect(await run(changed(), 'task-9')).toEqual({ kind: 'DONE' });

      expect(poster.posts).toHaveLength(2);
      expect(poster.updates.map((edit) => [edit.channelId, edit.ts])).toEqual([
        ['C0PRODUCT', '1760000000.000001'],
        ['G0TEAM', '1760000000.000002'],
      ]);
      expect(composer.parents.slice(2)).toEqual([
        { ...productParent, fields: [{ label: 'Obra', text: 'Las Condes' }] },
        { ...teamParent, fields: [{ label: 'Obra', text: 'Las Condes' }] },
      ]);
      expect(poster.updates.map((edit) => edit.text)).toEqual(['parent:AAA-7', 'parent:AAA-7']);
      expect(poster.updates.map((edit) => edit.blocks)).toEqual([[{ actions: { kind: 'TICKET' } }], [{ actions: { kind: 'ESCALATION', teamId: TEAM } }]]);
      expect(pace.holders.slice(-2)).toEqual(['task-9', 'task-9']);
    });

    it('drops a value that left, and shows a TEXT value only while the organization shows message content', async () => {
      fields.fields = [PROJECT];
      await run({ kind: 'OPENED', ticketId: TICKET });

      fields.fields = [NOTES];
      await run(changed());
      expect(composer.parents[1]).not.toHaveProperty('fields');

      content.on = true;
      await run(changed());
      expect(composer.parents[2]).toMatchObject({ fields: [{ label: 'Notas', text: 'CANARY-FIELD-TEXT' }] });
      expect(poster.updates).toHaveLength(2);
    });

    it('opens no thread: a ticket without a parent yet gets nothing', async () => {
      fields.fields = [PROJECT];
      expect(await run(changed())).toEqual({ kind: 'DONE' });
      expect(poster.posts).toEqual([]);
      expect(poster.updates).toEqual([]);
    });

    it('leaves the parent in a channel shared with another organization untouched, not even reading the values (golden rule 2)', async () => {
      await openBoth();
      audiences.now.set('G0TEAM', 'EXTERNAL'); // shared since its thread opened
      await bindings.put(binding(`PRODUCT:${PRODUCT}`, 'C0PRODUCT', true));
      const reads = fields.reads.length;
      content.on = true;
      fields.fields = [PROJECT, NOTES];

      expect(await run(changed())).toEqual({ kind: 'DONE' });
      expect(poster.updates).toEqual([]);
      expect(fields.reads).toHaveLength(reads);
    });

    it('edits nothing of a ticket in triage, nor a thread in a channel no longer chosen for the product or a team', async () => {
      await run({ kind: 'OPENED', ticketId: TICKET });
      await bindings.put(binding(`PRODUCT:${PRODUCT}`, 'C0ELSEWHERE'));
      expect(await run(changed())).toEqual({ kind: 'DONE' });

      digests.ticket = aTicket({ productId: null, productName: null, number: 'TRI-3', statusCategory: null });
      expect(await run(changed())).toEqual({ kind: 'DONE' });
      expect(poster.updates).toEqual([]);
    });

    it('leaves a parent it cannot compose again exactly: a channel chosen for several teams', async () => {
      await openBoth();
      await bindings.put(binding(`TEAM:${OTHER_TEAM}`, 'G0TEAM'));

      await run(changed());
      expect(poster.updates.map((edit) => edit.channelId)).toEqual(['C0PRODUCT']);
    });

    it('waits for the channel pace and for a 429, retries while Slack is down or cannot tell the audience, and gives up a parent Slack refuses', async () => {
      await run({ kind: 'OPENED', ticketId: TICKET });
      fields.fields = [PROJECT];

      pace.waitUntil = new Date(NOW.getTime() + 1_000);
      expect(await run(changed())).toEqual({ kind: 'WAIT', until: pace.waitUntil });
      pace.waitUntil = undefined;

      poster.nextUpdate = [{ kind: 'RATE_LIMITED', retryAfterSeconds: 3 }];
      expect(await run(changed())).toEqual({ kind: 'WAIT', until: new Date(NOW.getTime() + 3_000) });
      poster.nextUpdate = [{ kind: 'UNAVAILABLE' }];
      expect(await run(changed())).toEqual({ kind: 'RETRY' });
      poster.nextUpdate = [{ kind: 'UNCERTAIN' }];
      expect(await run(changed())).toEqual({ kind: 'RETRY' }); // an edit says the same again: repeating it is safe
      audiences.now.set('C0PRODUCT', undefined);
      expect(await run(changed())).toEqual({ kind: 'RETRY' });
      audiences.now.delete('C0PRODUCT');

      poster.nextUpdate = [{ kind: 'REFUSED', code: 'message_not_found' }];
      expect(await run(changed())).toEqual({ kind: 'DONE' });
      expect(poster.updates).toEqual([]);
      expect(logger.warnings.at(-1)).toEqual({ event: 'slack_post_refused', fields: { ticketId: TICKET, channelId: 'C0PRODUCT', code: 'message_not_found' } });
      expect(JSON.stringify(logger.lines())).not.toContain('Las Condes'); // values are never logged
    });
  });
  // ADR-0138: every thread of the product or of triage starts with the ticket's description, once, as the mirror of the message that opened the ticket.
  describe('the description of the ticket', () => {
    const descriptionOf = (body = 'CANARY-DESCRIPTION: I cannot sign in', attachments = 0): MessageDigest => ({ ticketId: TICKET, visibility: 'PUBLIC', author: 'CUSTOMER', authorName: 'Jane Customer', body, attachments });
    const mirrorOf = (message: MessageDigest): ThreadReplyView => ({ kind: 'CUSTOMER_MESSAGE', authorName: message.authorName, body: message.body, attachments: message.attachments });
    const where = (): Array<[string, string | null]> => poster.posts.map((posted) => [posted.channelId, posted.threadTs ?? null]);
    const PARENT_TS = '1760000000.000001';

    beforeEach(() => {
      digests.openingMessageId = OPENING;
      digests.messages.set(OPENING, descriptionOf());
    });

    it('is the first reply of the thread an opened ticket gets, exactly as the mirror of a customer message', async () => {
      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });

      expect(sent(poster)).toEqual([
        { ticketId: TICKET, channelId: 'C0PRODUCT', threadTs: undefined, text: 'parent:AAA-7' },
        { ticketId: TICKET, channelId: 'C0PRODUCT', threadTs: PARENT_TS, text: 'reply:CUSTOMER_MESSAGE' },
      ]);
      expect(composer.replies).toEqual([mirrorOf(descriptionOf())]);
      expect(digests.openingReads).toEqual([TICKET]);
    });

    it('reads the message through the same path as a later one: its files by name only while the organization shows the content, else their number', async () => {
      digests.messages.set(OPENING, descriptionOf('with a file', 1));
      await run({ kind: 'OPENED', ticketId: TICKET });
      expect(composer.replies[0]).toEqual({ ...mirrorOf(descriptionOf('with a file', 1)) });
      expect(digests.nameReads).toEqual([]);

      const other = '00000000-0000-7000-8000-0000000000c2';
      digests.ticket = aTicket({ id: other });
      digests.messages.set(OPENING, { ...descriptionOf('with a file', 1), ticketId: other });
      content.on = true;
      await run({ kind: 'OPENED', ticketId: other });
      expect(composer.replies[1]).toEqual({ kind: 'CUSTOMER_MESSAGE', authorName: 'Jane Customer', body: 'with a file', attachments: 1, files: { ticketId: other, inTriage: false, names: ['CANARY-FILE.pdf'] } });
      expect(digests.nameReads).toEqual([OPENING]);
    });

    it('is the same view a later customer message makes (the rules cannot separate)', async () => {
      await run({ kind: 'OPENED', ticketId: TICKET });
      await run({ kind: 'CUSTOMER_MESSAGE', ticketId: TICKET, messageId: OPENING });

      expect(composer.replies).toHaveLength(2);
      expect(composer.replies[0]).toEqual(composer.replies[1]);
    });

    it('is posted in the triage channel while the ticket has no product', async () => {
      digests.ticket = aTicket({ productId: null, productName: null, number: 'TRI-3', statusCategory: null });

      await run({ kind: 'OPENED', ticketId: TICKET });

      expect(where()).toEqual([['C0TRIAGE', null], ['C0TRIAGE', PARENT_TS]]);
      expect(composer.replies).toEqual([mirrorOf(descriptionOf())]);
    });

    it('is not posted in an external channel, nor is the fact that it exists, and never later', async () => {
      await bindings.put(binding(`PRODUCT:${PRODUCT}`, 'C0PRODUCT', true));

      await run({ kind: 'OPENED', ticketId: TICKET });
      await run({ kind: 'STATUS_CHANGED', ticketId: TICKET, to: 'OPEN' });

      expect(sent(poster).map((posted) => posted.text)).toEqual(['parent:AAA-7', 'reply:STATUS_CHANGED']);
      expect(composer.replies).toEqual([{ kind: 'STATUS_CHANGED', to: 'OPEN' }]);
      expect(digests.openingReads).toEqual([]);
    });

    it('is not posted when Slack says now that the channel is shared, even if it was internal when the thread opened', async () => {
      pace.queue = [undefined, new Date(NOW.getTime() + 1_000)];
      expect((await run({ kind: 'OPENED', ticketId: TICKET })).kind).toBe('WAIT'); // the parent is posted, the description waits
      audiences.now.set('C0PRODUCT', 'EXTERNAL');

      await run({ kind: 'STATUS_CHANGED', ticketId: TICKET, to: 'OPEN' });
      audiences.now.delete('C0PRODUCT');
      await run({ kind: 'STATUS_CHANGED', ticketId: TICKET, to: 'OPEN' });

      expect(sent(poster).map((posted) => posted.text)).toEqual(['parent:AAA-7', 'reply:STATUS_CHANGED', 'reply:STATUS_CHANGED']);
    });

    it('starts the product thread of a ticket classified from triage, after the parent and before the triage announcement', async () => {
      digests.ticket = aTicket({ productId: null, productName: null, number: 'TRI-3', statusCategory: null });
      await run({ kind: 'OPENED', ticketId: TICKET });
      poster.posts.length = 0;
      digests.ticket = aTicket();

      await run({ kind: 'TRIAGED', ticketId: TICKET });

      expect(poster.posts.map((posted) => [posted.channelId, posted.threadTs === undefined ? null : 'reply', posted.text])).toEqual([
        ['C0PRODUCT', null, 'parent:AAA-7'],
        ['C0PRODUCT', 'reply', 'reply:CUSTOMER_MESSAGE'],
        ['C0TRIAGE', 'reply', 'reply:TRIAGED_AWAY'],
      ]);
      expect(poster.posts[1]?.threadTs).toBe(poster.posts[0]?.ts);
    });

    it('starts a thread opened late (Slack was connected after the ticket): parent, description, then the reply of the update', async () => {
      await run({ kind: 'ASSIGNED', ticketId: TICKET });

      expect(where()).toEqual([['C0PRODUCT', null], ['C0PRODUCT', PARENT_TS], ['C0PRODUCT', PARENT_TS]]);
      expect(sent(poster).map((posted) => posted.text)).toEqual(['parent:AAA-7', 'reply:CUSTOMER_MESSAGE', 'reply:ASSIGNED']);
      expect(composer.replies).toEqual([mirrorOf(descriptionOf()), { kind: 'ASSIGNED', assigneeName: 'Ada Lovelace' }]);
    });

    it('starts the product thread a note of the escalation opens late: parent, description, then the note', async () => {
      expect(await run({ kind: 'ESCALATION_NOTE', ticketId: TICKET, escalationId: ESCALATION, noteId: NOTE, teamId: null })).toEqual({ kind: 'DONE' });

      expect(where()).toEqual([['C0PRODUCT', null], ['C0PRODUCT', PARENT_TS], ['C0PRODUCT', PARENT_TS]]);
      expect(sent(poster).map((posted) => posted.text)).toEqual(['parent:AAA-7', 'reply:CUSTOMER_MESSAGE', 'reply:ESCALATION_NOTE']);
      expect(composer.replies).toEqual([mirrorOf(descriptionOf()), { kind: 'ESCALATION_NOTE', authorName: 'Grace Hopper', body: 'CANARY-NOTE: checked the logs' }]);
    });

    it('goes before the mirror of a customer message that opens the thread late', async () => {
      digests.messages.set(MESSAGE, { ticketId: TICKET, visibility: 'PUBLIC', author: 'CUSTOMER', authorName: 'Jane Customer', body: 'CANARY-LATER', attachments: 0 });

      await run({ kind: 'CUSTOMER_MESSAGE', ticketId: TICKET, messageId: MESSAGE });

      expect(composer.replies.map((view) => (view.kind === 'CUSTOMER_MESSAGE' ? view.body : view.kind))).toEqual(['CANARY-DESCRIPTION: I cannot sign in', 'CANARY-LATER']);
    });

    it('is never posted to a thread that already exists (opened before it was built), whatever updates it gets', async () => {
      await threads.claim(TICKET, 'C0PRODUCT', 'old', NOW);
      await threads.complete(TICKET, 'C0PRODUCT', 'old', '1700000000.000001', NOW);

      await run({ kind: 'OPENED', ticketId: TICKET });
      await run({ kind: 'ASSIGNED', ticketId: TICKET });

      expect(poster.posts.map((posted) => [posted.threadTs, posted.text])).toEqual([['1700000000.000001', 'reply:ASSIGNED']]);
      expect(digests.openingReads).toEqual([]);
    });

    it('is not posted in the thread of a specialist team (ADR-0070 §7)', async () => {
      const TEAM = '00000000-0000-7000-8000-0000000000b1';
      await bindings.put(binding(`TEAM:${TEAM}`, 'G0TEAM'));

      await run({ kind: 'TEAM_THREAD', ticketId: TICKET, teamId: TEAM });
      content.on = true;
      await run({ kind: 'ESCALATION', ticketId: TICKET, escalationId: ESCALATION, event: 'OPENED', teamId: TEAM });

      expect(poster.posts.map((posted) => posted.channelId)).toEqual(['G0TEAM', 'G0TEAM']);
      expect(composer.replies.map((view) => view.kind)).toEqual(['ESCALATION']);
      expect(digests.openingReads).toEqual([]);
    });

    it('survives the channel pace after the parent: the next run posts it, once', async () => {
      const until = new Date(NOW.getTime() + 1_000);
      pace.queue = [undefined, until];

      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'WAIT', until });
      expect(poster.posts).toHaveLength(1);
      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });
      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });

      expect(sent(poster).map((posted) => posted.text)).toEqual(['parent:AAA-7', 'reply:CUSTOMER_MESSAGE']);
    });

    it('survives a 429 and a Slack outage on its own post: given back, then posted once', async () => {
      poster.next = [{ kind: 'POSTED', ts: 'unused' }, { kind: 'RATE_LIMITED', retryAfterSeconds: 30 }];
      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'WAIT', until: new Date(NOW.getTime() + 30_000) });
      poster.next = [{ kind: 'UNAVAILABLE' }];
      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'RETRY' });
      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });
      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });

      expect(sent(poster).map((posted) => posted.text)).toEqual(['parent:AAA-7', 'reply:CUSTOMER_MESSAGE']);
    });

    it('survives a retry of the parent: nothing is posted before the parent, and one description after it', async () => {
      poster.next = [{ kind: 'UNAVAILABLE' }];

      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'RETRY' });
      expect(poster.posts).toEqual([]);
      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });

      expect(sent(poster).map((posted) => posted.text)).toEqual(['parent:AAA-7', 'reply:CUSTOMER_MESSAGE']);
    });

    it('is dropped with a warning (ids only) when Slack may have posted it without answering, and never repeated', async () => {
      poster.next = [{ kind: 'POSTED', ts: 'unused' }, 'LANDED'];

      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });
      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });
      await run({ kind: 'ASSIGNED', ticketId: TICKET });

      expect(sent(poster).map((posted) => posted.text)).toEqual(['parent:AAA-7', 'reply:CUSTOMER_MESSAGE', 'reply:ASSIGNED']);
      expect(logger.warnings).toEqual([{ event: 'slack_post_uncertain', fields: { ticketId: TICKET, channelId: 'C0PRODUCT' } }]);
      expect(JSON.stringify(logger.lines())).not.toContain('CANARY');
    });

    it('is given up when Slack refuses it, with the refusal logged by code, and never repeated', async () => {
      poster.next = [{ kind: 'POSTED', ts: 'unused' }, { kind: 'REFUSED', code: 'is_archived' }];

      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });
      await run({ kind: 'OPENED', ticketId: TICKET });

      expect(poster.posts).toHaveLength(1);
      expect(logger.warnings).toEqual([{ event: 'slack_post_refused', fields: { ticketId: TICKET, channelId: 'C0PRODUCT', code: 'is_archived' } }]);
    });

    it('goes before the reply of another update that runs while the description still waits for its slot', async () => {
      pace.queue = [undefined, new Date(NOW.getTime() + 1_000)];
      await run({ kind: 'OPENED', ticketId: TICKET });

      await run({ kind: 'STATUS_CHANGED', ticketId: TICKET, to: 'WAITING_CUSTOMER' }, 'task-2');

      expect(sent(poster).map((posted) => posted.text)).toEqual(['parent:AAA-7', 'reply:CUSTOMER_MESSAGE', 'reply:STATUS_CHANGED']);
    });

    it('is posted by one of two runs that reach the thread together', async () => {
      pace.queue = [undefined, new Date(NOW.getTime() + 1_000)];
      await run({ kind: 'OPENED', ticketId: TICKET });
      let other: Promise<unknown> | undefined;
      poster.during = () => {
        poster.during = undefined;
        other = run({ kind: 'ASSIGNED', ticketId: TICKET }, 'task-2');
        return Promise.resolve();
      };

      await run({ kind: 'OPENED', ticketId: TICKET }, 'task-3');
      await other;

      expect(sent(poster).filter((posted) => posted.text === 'reply:CUSTOMER_MESSAGE')).toHaveLength(1);
    });

    it.each([
      ['the ticket has no opening message to read', () => (digests.openingMessageId = undefined)],
      ['the message is gone', () => digests.messages.delete(OPENING)],
      ['the message is not public', () => digests.messages.set(OPENING, { ...descriptionOf(), visibility: 'INTERNAL' })],
      ['the message is of another ticket', () => digests.messages.set(OPENING, { ...descriptionOf(), ticketId: '00000000-0000-7000-8000-0000000000c2' })],
    ])('is skipped, without retrying, when %s', async (_, arrange) => {
      arrange();

      expect(await run({ kind: 'OPENED', ticketId: TICKET })).toEqual({ kind: 'DONE' });
      await run({ kind: 'OPENED', ticketId: TICKET });

      expect(sent(poster).map((posted) => posted.text)).toEqual(['parent:AAA-7']);
    });

    it('does not change what the thread posts otherwise: the parent, a later customer message and its external twin', async () => {
      digests.messages.set(MESSAGE, { ticketId: TICKET, visibility: 'PUBLIC', author: 'CUSTOMER', authorName: 'Jane Customer', body: 'CANARY-LATER', attachments: 0 });
      await run({ kind: 'OPENED', ticketId: TICKET });
      await run({ kind: 'CUSTOMER_MESSAGE', ticketId: TICKET, messageId: MESSAGE });

      expect(composer.parents).toHaveLength(1);
      expect(composer.replies[1]).toEqual({ kind: 'CUSTOMER_MESSAGE', authorName: 'Jane Customer', body: 'CANARY-LATER', attachments: 0 });
      expect(poster.posts[2]).toMatchObject({ threadTs: PARENT_TS, text: 'reply:CUSTOMER_MESSAGE' });
    });
  });
});

/** ADR-0191 §7: the reply that carries the text of a message says which, so that it alone can be deleted; a removed thread stays removed. */
describe('what a thread keeps for its removal', () => {
  const setUp = async () => {
    const threads = new InMemorySlackThreads();
    const bindings = new InMemorySlackChannelBindings();
    const poster = new FakePoster();
    const digests = new FakeDigests();
    const audiences = new FakeAudiences();
    await bindings.put(binding(`PRODUCT:${PRODUCT}`, 'C0PRODUCT'));
    const post = new PostSlackThreadUpdate({ connected: () => true, tickets: digests, fields: new FakeSharedFields(), bindings, threads, poster, pace: new FakePace(), audiences, composer: new SpyComposer(), echoes: new InMemorySlackNoteEchoes(), content: new FakeIntegrationContent(), clock: new FakeClock(NOW), logger: new FakeAppLogger(), postTimeoutMs: 10_000 });
    return { threads, poster, digests, audiences, post };
  };
  const MESSAGE = '00000000-0000-7000-8000-0000000000e1';

  it('names the message in the reply that carries its text, the description included, and in no other reply', async () => {
    const { poster, digests, post } = await setUp();
    digests.messageOf = () => Promise.resolve({ ticketId: TICKET, visibility: 'PUBLIC', author: 'CUSTOMER', authorName: 'Jane', body: 'Help', attachments: 0 });
    digests.openingMessageIdOf = () => Promise.resolve(MESSAGE);

    await post.execute({ kind: 'OPENED', ticketId: TICKET }, 'a');
    await post.execute({ kind: 'CUSTOMER_MESSAGE', ticketId: TICKET, messageId: '00000000-0000-7000-8000-0000000000e2' }, 'b');
    await post.execute({ kind: 'STATUS_CHANGED', ticketId: TICKET, to: 'OPEN' }, 'c');

    expect(poster.posts.map((posted) => posted.messageId)).toEqual([undefined, MESSAGE, '00000000-0000-7000-8000-0000000000e2', undefined]);
  });

  it('names no message in a channel that gets no text', async () => {
    const { poster, digests, audiences, post } = await setUp();
    digests.messageOf = () => Promise.resolve({ ticketId: TICKET, visibility: 'PUBLIC', author: 'CUSTOMER', authorName: 'Jane', body: 'Help', attachments: 0 });
    audiences.now.set('C0PRODUCT', 'EXTERNAL');

    await post.execute({ kind: 'CUSTOMER_MESSAGE', ticketId: TICKET, messageId: MESSAGE }, 'a');

    expect(poster.posts.map((posted) => posted.messageId)).toEqual([undefined, undefined]);
  });

  it('neither posts nor opens a thread again once the ticket is closed', async () => {
    const { threads, poster, post } = await setUp();
    await post.execute({ kind: 'OPENED', ticketId: TICKET }, 'a');
    await threads.close(TICKET, NOW);
    const before = poster.posts.length;

    expect(await post.execute({ kind: 'OPENED', ticketId: TICKET }, 'b')).toEqual({ kind: 'DONE' });
    expect(await post.execute({ kind: 'STATUS_CHANGED', ticketId: TICKET, to: 'OPEN' }, 'c')).toEqual({ kind: 'DONE' });
    expect(await post.execute({ kind: 'FIELDS_CHANGED', ticketId: TICKET }, 'd')).toEqual({ kind: 'DONE' });

    expect(poster.posts).toHaveLength(before);
    expect(poster.updates).toEqual([]);
  });
});
