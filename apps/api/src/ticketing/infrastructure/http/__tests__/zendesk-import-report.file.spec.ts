import { Controller, Get, Header, Param } from '@nestjs/common';
import type { StreamableFile } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import type { ZendeskImportItem } from '../../../application/ports/zendesk-import-item.repository.js';
import type { ZendeskImportReportSource } from '../../../application/zendesk-import-runs.js';
import { EMPTY_ZENDESK_IMPORT_RUN_COUNTERS } from '../../../domain/zendesk-import-run.js';
import type { ZendeskImportRunSnapshot } from '../../../domain/zendesk-import-run.js';
import { zendeskImportReportFile } from '../zendesk-import-report.file.js';

const RUN_ID = '0192f0a0-0000-7000-8000-0000000000a1';
const run: ZendeskImportRunSnapshot = {
  id: RUN_ID,
  version: 3,
  dryRun: false,
  includeClosed: false,
  start: { kind: 'START_TIME', startTime: new Date(0) },
  createdSince: null,
  cursor: null,
  state: 'COMPLETED',
  phase: 'IMPORTING',
  counters: EMPTY_ZENDESK_IMPORT_RUN_COUNTERS,
  startedBy: { kind: 'SYSTEM' },
  cancelRequested: false,
  queuedAt: new Date('2026-10-23T12:00:00Z'),
  startedAt: new Date('2026-10-23T12:00:00Z'),
  finishedAt: new Date('2026-10-23T12:05:00Z'),
  lastProgressAt: new Date('2026-10-23T12:05:00Z'),
  failureReason: null,
};
const item = (zendeskId: string): ZendeskImportItem => ({
  runId: RUN_ID,
  zendeskId,
  createdAt: new Date('2026-09-01T00:00:00Z'),
  zendeskStatus: 'open',
  onlyIfImported: false,
  outcome: 'imported',
  number: `IBU-${zendeskId}`,
  attachmentsSkipped: [],
}) as unknown as ZendeskImportItem;

/** A report whose items can be read a page at a time until `failAfter` pages, when the store goes away. */
const sourceOf = (failAfter: number | undefined): ZendeskImportReportSource => ({
  run,
  async *pages(): AsyncIterable<readonly ZendeskImportItem[]> {
    for (let page = 0; page < 3; page += 1) {
      await Promise.resolve(); // a read of the store
      if (page === failAfter) throw new Error('connection to mongo lost at 10.0.0.7');
      yield [item(String(page + 1))];
    }
  },
});

/** P4 review: an error after the first chunk of a report must not end the download as a complete-looking 200. */
describe('zendeskImportReportFile', () => {
  let app: NestExpressApplication | undefined;
  let lines: Array<[string, Record<string, unknown> | undefined]>;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  const serve = async (failAfter: number | undefined, format: 'json' | 'csv'): Promise<NestExpressApplication> => {
    lines = [];
    const logger = { info: () => undefined, warn: (event: string, fields?: Record<string, unknown>) => void lines.push([event, fields]), error: () => undefined };
    @Controller('report')
    class ReportController {
      @Get(':fail')
      @Header('Content-Type', 'text/plain; charset=utf-8')
      report(@Param('fail') fail: string): StreamableFile {
        return zendeskImportReportFile(sourceOf(fail === 'none' ? failAfter : Number(fail)), format, logger);
      }
    }
    const moduleRef = await Test.createTestingModule({ controllers: [ReportController] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    await app.init();
    return app;
  };

  it.each(['json', 'csv'] as const)('streams a whole %s report when every page is read', async (format) => {
    const res = await request((await serve(undefined, format)).getHttpServer()).get('/report/none').expect(200);

    expect(res.text).toContain('IBU-3');
    expect(lines).toEqual([]);
  });

  it.each(['json', 'csv'] as const)('aborts a %s report that fails after its first chunk, and logs the run and the class of the fault only', async (format) => {
    const server = (await serve(undefined, format)).getHttpServer();

    await expect(request(server).get('/report/1')).rejects.toThrow();

    expect(lines).toEqual([['zendesk_import_report_aborted', { runId: RUN_ID, reason: 'Error' }]]);
    expect(JSON.stringify(lines)).not.toContain('10.0.0.7');
  });

  // Review advisory: a fault on the very first page comes before anything was sent, so it is answered as a proper error, not a destroyed half response.
  it.each(['json', 'csv'] as const)('answers a %s report whose first page fails with a generic 500 problem, and logs the class of the fault only', async (format) => {
    const server = (await serve(undefined, format)).getHttpServer();

    const res = await request(server).get('/report/0').expect(500);

    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.headers['content-disposition']).toBeUndefined();
    expect(res.body).toMatchObject({ type: 'about:blank', status: 500, instance: '/report/0' });
    expect(res.text).not.toContain('10.0.0.7');
    expect(lines).toEqual([['zendesk_import_report_aborted', { runId: RUN_ID, reason: 'Error' }]]);
  });
});
