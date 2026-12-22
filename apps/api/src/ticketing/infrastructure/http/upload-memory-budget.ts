import type { EventEmitter } from 'node:events';

/** The bytes of customers' files one replica reads and stores at once. The largest file they may send (50 MB) fits twice; the small ones hardly ever wait. */
const UPLOAD_MEMORY_BYTES = 100 * 1024 * 1024;

/** How long an upload waits for its turn: under the minute after which proxies usually drop a connection where nothing moves. */
export const UPLOAD_WAIT_MS = 30_000;

/** The room an upload holds until it is stored or refused; giving it back twice counts once. */
export interface UploadHold {
  release(): void;
}

interface Waiting {
  readonly bytes: number;
  enter(): void;
}

/**
 * ADR-0162 §4: what a customer uploads is read whole in memory, so each upload takes its size from one budget BEFORE a byte of it is read. While there is no room
 * it waits its turn, in order and unread (the sender's connection just stops), and after `waitMs` it is refused. One larger than the budget enters alone.
 * It bounds one process: each replica has its own memory, and its own budget.
 */
export class UploadMemoryBudget {
  private used = 0;
  private readonly queue: Waiting[] = [];

  constructor(
    private readonly capacity = UPLOAD_MEMORY_BYTES,
    private readonly waitMs = UPLOAD_WAIT_MS,
  ) {}

  /** `undefined` when there was no room in time, or `connection` closed meanwhile. A connection that closes gives back what it held, whatever became of its request. */
  reserve(size: number, connection: Pick<EventEmitter, 'once' | 'off'>): Promise<UploadHold | undefined> {
    const bytes = Math.min(size, this.capacity);
    return new Promise((resolve) => {
      let holding = false;
      const release = (): void => {
        connection.off('close', leave);
        if (!holding) return;
        holding = false;
        this.used -= bytes;
        this.admit();
      };
      const waiting: Waiting = {
        bytes,
        enter: () => {
          clearTimeout(timer);
          holding = true;
          this.used += bytes;
          resolve({ release });
        },
      };
      const leave = (): void => {
        clearTimeout(timer);
        const place = this.queue.indexOf(waiting);
        if (place === -1) {
          release();
          return;
        }
        this.queue.splice(place, 1);
        connection.off('close', leave);
        resolve(undefined);
        this.admit(); // the ones behind it may fit
      };
      const timer = setTimeout(leave, this.waitMs);
      connection.once('close', leave);
      this.queue.push(waiting);
      this.admit();
    });
  }

  private admit(): void {
    for (let next = this.queue[0]; next !== undefined && this.used + next.bytes <= this.capacity; next = this.queue[0]) {
      this.queue.shift();
      next.enter();
    }
  }
}

/** What a request may put in memory: its declared length, never over `max`, where its reading stops; `max` when it declares none. */
export function uploadSizeOf(contentLength: string | undefined, max: number): number {
  const declared = Number(contentLength);
  return contentLength === undefined || !Number.isInteger(declared) || declared < 0 ? max : Math.min(declared, max);
}
