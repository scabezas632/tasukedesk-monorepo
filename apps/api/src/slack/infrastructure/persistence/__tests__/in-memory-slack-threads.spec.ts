import { describe } from 'vitest';
import { InMemorySlackThreads } from '../../../../../test/in-memory/in-memory-slack-threads.js';
import { slackThreadsContract } from './slack-threads.contract.js';

describe('InMemorySlackThreads', () => slackThreadsContract(() => Promise.resolve(new InMemorySlackThreads())));
