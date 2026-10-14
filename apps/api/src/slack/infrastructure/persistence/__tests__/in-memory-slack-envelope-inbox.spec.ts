import { describe } from 'vitest';
import { InMemorySlackEnvelopeInbox } from '../../../../../test/in-memory/in-memory-slack-envelope-inbox.js';
import { slackEnvelopeInboxContract } from './slack-envelope-inbox.contract.js';

describe('InMemorySlackEnvelopeInbox', () => slackEnvelopeInboxContract(() => Promise.resolve(new InMemorySlackEnvelopeInbox())));
