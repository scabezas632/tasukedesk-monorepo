import { describe } from 'vitest';
import { InMemorySlackThreadOrder } from '../../../../../test/in-memory/in-memory-slack-thread-order.js';
import { slackThreadOrderContract } from './slack-thread-order.contract.js';

describe('InMemorySlackThreadOrder', () => slackThreadOrderContract(() => Promise.resolve(new InMemorySlackThreadOrder())));
