import { createContext, Script } from 'node:vm';
import EmailReplyParser from 'email-reply-parser';

type Fragment = ReturnType<ReturnType<EmailReplyParser['read']>['getFragments']>[number];

/** A quote chain of half a million characters is read in about 100 ms: only a text written to be slow reaches this. */
const READ_LIMIT_MS = 500;
const reading: { read?: () => Fragment[] } = createContext({});
const READ = new Script('read()');

/**
 * The fragments `email-reply-parser` tells apart in `text`, or none when it cannot in `READ_LIMIT_MS`. Its patterns go over the rest of the text once per empty
 * line, so one hostile e-mail would hold the whole process for minutes; the time limit of `node:vm` is what stops a pattern that is already running. Without
 * fragments no quote and no signature is folded: the message shows whole.
 */
export function replyFragmentsOf(text: string): Fragment[] {
  reading.read = () => new EmailReplyParser().read(text).getFragments();
  try {
    return READ.runInContext(reading, { timeout: READ_LIMIT_MS }) as Fragment[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') return [];
    throw error;
  } finally {
    delete reading.read;
  }
}
