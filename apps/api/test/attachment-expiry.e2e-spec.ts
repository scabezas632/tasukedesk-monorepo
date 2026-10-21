import { attachmentSchema, ticketActivityPageSchema } from '@tasuke/contracts';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { FILES } from './support/files.js';
import { SECRET_BODY, ticketingWorld } from './support/ticketing-world.js';

const RETENTION = '/v1/installation/attachment-retention';
const DAY_MS = 86_400_000;

/** ADR-0072 §7-§10 through the real app: the retention saved by the administrator, the daily task that deletes, what is left and what the history tells. */
describe('the expiry of attachments: ticketing.expire-attachments', () => {
  const w = ticketingWorld({ scheduler: { enabled: false } });
  let runner: ScheduledTaskRunner;

  beforeAll(() => {
    runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
  });

  beforeEach(async () => {
    await Promise.all(['retention_settings', 'attachments', 'scheduled_tasks'].map((name) => w.connection.collection(name).deleteMany({})));
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.root) }, { $set: { tenantAdmin: true } });
  });

  /** A ticket of product A with one file on a note, uploaded eight days ago (moved in the store: an agent's token would not outlive a jump of the clock). */
  const ticketWithOldFile = async (): Promise<{ ticketId: string; file: string }> => {
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    const file = attachmentSchema.parse((await w.as(w.http.post(`/v1/tickets/${ticketId}/attachments`), w.agent(w.ada)).attach('file', FILES.pdf, 'Jane Canary - RUT.pdf').expect(201)).body).id;
    await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: '', attachmentIds: [file] }).expect(201);
    await w.connection.collection('attachments').updateOne({ _id: toBinary(file) }, { $set: { uploadedAt: new Date(w.clock.now().getTime() - 8 * DAY_MS) } });
    return { ticketId, file };
  };
  const download = (ticketId: string, file: string) => w.as(w.http.get(`/v1/tickets/${ticketId}/attachments/${file}`), w.agent(w.ada));

  it('only reports while nobody saved the retention: the file is kept', async () => {
    const { ticketId, file } = await ticketWithOldFile();

    await runner.runDue();

    expect(await w.count('attachments', { state: 'LINKED' })).toBe(1);
    await download(ticketId, file).expect(200);
    expect(await w.count('outbox', { type: 'ticketing.attachments-expired' })).toBe(0);
  });

  it('deletes a due file at the run the save brings forward: the download answers 410 and the history tells how many, never the name', async () => {
    const { ticketId, file } = await ticketWithOldFile();
    await w.as(w.http.put(RETENTION), w.agent(w.root)).send({ days: 7, startsFrom: 'UPLOADED', confirmedCount: 1 }).expect(200);
    await w.dispatcher.drain(); // the save schedules the run of the organization at its instant

    await runner.runDue();
    await w.dispatcher.drain();

    expect(await w.count('attachments', { state: 'EXPIRED' })).toBe(1);
    expect(w.problem(await download(ticketId, file).expect(410)).code).toBe('ATTACHMENT_EXPIRED');
    const events = await w.connection.collection('outbox').find({ type: 'ticketing.attachments-expired' }).toArray();
    expect(events.map((event): unknown => event.payload)).toEqual([{ ticketId, attachmentIds: [file], count: 1, bytes: FILES.pdf.length, startsFrom: 'UPLOADED' }]);
    expect(JSON.stringify(events)).not.toContain('Canary');
    const activity = ticketActivityPageSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}/activity`), w.agent(w.ada)).expect(200)).body);
    expect(activity.items.filter((item) => item.type === 'ATTACHMENTS_EXPIRED')).toEqual([expect.objectContaining({ type: 'ATTACHMENTS_EXPIRED', count: 1, actor: { type: 'SYSTEM', id: null } })]);
    const task = await w.connection.collection('scheduled_tasks').findOne({ type: 'ticketing.expire-attachments', status: 'PENDING' });
    expect(task?.runAt).toEqual(new Date(w.clock.now().getTime() + DAY_MS)); // daily from then on
  });
});
