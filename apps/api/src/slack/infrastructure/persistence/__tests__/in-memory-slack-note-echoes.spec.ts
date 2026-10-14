import { describe } from 'vitest';
import { InMemorySlackNoteEchoes } from '../../../../../test/in-memory/in-memory-slack-note-echoes.js';
import { slackNoteEchoesContract } from './slack-note-echoes.contract.js';

describe('InMemorySlackNoteEchoes', () => slackNoteEchoesContract(() => Promise.resolve(new InMemorySlackNoteEchoes())));
