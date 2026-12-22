import type { EventEmitter } from 'node:events';
import type { IncomingMessage, ServerResponse } from 'node:http';

/** The bytes of customers' files one replica reads and stores at once. The largest file they may send (50 MB) fits twice; the small ones hardly ever wait. */
const UPLOAD_MEMORY_BYTES = 100 * 1024 * 1024;

/** What is smaller never waits nor counts: a photo or a form without files is not what fills the memory, and must not queue behind large uploads on slow connections. */
const SMALL_UPLOAD_BYTES = 1024 * 1024;

/** How long an upload waits for its turn: under the minute after which proxies usually drop a connection where nothing moves. */
export const UPLOAD_WAIT_MS = 30_000;

/** How long a client may send nothing in the middle of its upload: the room it holds is everybody's. */
const UPLOAD_IDLE_MS = 20_000;

/** The room an upload holds until it is stored or refused. */
export interface UploadHold {
  /** The whole body is in memory: from now on only `release` gives the room back, not the end of the connection. `false` when the connection had closed already. */
  received(): boolean;
  /** Giving it back twice counts once. */
  release(): void;
}

type Connection = Pick<EventEmitter, 'once' | 'off'> & { readonly destroyed: boolean };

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
    private readonly idleMs = UPLOAD_IDLE_MS,
  ) {}

  /**
   * Reads a body of at most `max` bytes with `read` once there is room for it. The caller releases the room when it is done with what was read. `undefined` when
   * there was no room in time (nothing was read) or the client left; a client that stops sending is cut.
   */
  async read(request: IncomingMessage, response: ServerResponse, max: number, read: () => Promise<unknown>): Promise<UploadHold | undefined> {
    const hold = await this.reserve(uploadSizeOf(request.headers['content-length'], max), response);
    if (hold === undefined) return undefined;
    request.setTimeout(this.idleMs, () => request.destroy());
    try {
      await read();
      return hold.received() ? hold : undefined;
    } catch (error) {
      hold.release();
      throw error;
    } finally {
      request.setTimeout(0);
    }
  }

  /** `undefined` when there was no room in time, or `connection` closed before or meanwhile. One that closes before all was `received` gives back what it held. */
  reserve(size: number, connection: Connection): Promise<UploadHold | undefined> {
    if (connection.destroyed) return Promise.resolve(undefined); // its `close` was already heard: nothing would give the room back
    const small = size < SMALL_UPLOAD_BYTES;
    const bytes = small ? 0 : Math.min(size, this.capacity);
    return new Promise((resolve) => {
      let holding = false;
      const release = (): void => {
        connection.off('close', leave);
        if (!holding) return;
        holding = false;
        this.used -= bytes;
        this.admit();
      };
      const received = (): boolean => {
        connection.off('close', leave);
        return holding;
      };
      const waiting: Waiting = {
        bytes,
        enter: () => {
          clearTimeout(timer);
          holding = true;
          this.used += bytes;
          resolve({ release, received });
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
      if (small) {
        waiting.enter();
        return;
      }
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
function uploadSizeOf(contentLength: string | undefined, max: number): number {
  const declared = Number(contentLength);
  return contentLength === undefined || !Number.isInteger(declared) || declared < 0 ? max : Math.min(declared, max);
}
