import { describe } from 'vitest';
import { InMemorySystemNoticeLog, InMemorySystemNoticeQuota } from '../../../../../test/in-memory/in-memory-system-notice.log.js';
import { systemNoticeLogContract, systemNoticeQuotaContract } from './system-notice.log.contract.js';

describe('InMemorySystemNoticeLog', () => systemNoticeLogContract(() => Promise.resolve(new InMemorySystemNoticeLog())));
describe('InMemorySystemNoticeQuota', () => systemNoticeQuotaContract((options) => new Promise((resolve) => resolve(new InMemorySystemNoticeQuota(options)))));
