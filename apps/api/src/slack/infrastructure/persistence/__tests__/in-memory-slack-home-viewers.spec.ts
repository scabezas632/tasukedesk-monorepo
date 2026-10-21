import { describe } from 'vitest';
import { InMemorySlackHomeViewers } from '../../../../../test/in-memory/in-memory-slack-home-viewers.js';
import { slackHomeViewersContract } from './slack-home-viewers.contract.js';

describe('InMemorySlackHomeViewers', () => slackHomeViewersContract(() => Promise.resolve(new InMemorySlackHomeViewers())));
