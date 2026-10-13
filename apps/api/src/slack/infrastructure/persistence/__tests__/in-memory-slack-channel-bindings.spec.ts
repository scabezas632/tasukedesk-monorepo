import { describe } from 'vitest';
import { InMemorySlackChannelBindings } from '../../../../../test/in-memory/in-memory-slack-channel-bindings.js';
import { slackChannelBindingsContract } from './slack-channel-bindings.contract.js';

describe('InMemorySlackChannelBindings', () => slackChannelBindingsContract(() => Promise.resolve(new InMemorySlackChannelBindings())));
