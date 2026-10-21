import type { AttachmentContentKey, AttachmentStore, ByteSource, StoredAttachmentContent } from '../../application/ports/attachment.store.js';
import type { Option } from '../../../shared/kernel/result.js';
import { AttachmentStoreProbeError } from './attachment-store.probe.js';
import type { AttachmentStoreProbe } from './attachment-store.probe.js';

/** A store of the transition: it holds content and proves it works. */
export type ProbedAttachmentStore = AttachmentStore & AttachmentStoreProbe;

/** The failure of one store of the transition, saying which one: its own code and permission, its message after the store's role. */
function failureOf(role: 'current' | 'previous', error: unknown): AttachmentStoreProbeError {
  if (!(error instanceof AttachmentStoreProbeError)) return new AttachmentStoreProbeError('ATTACHMENT_STORE_UNAVAILABLE', `The ${role} attachment store failed its probe`, { cause: error });
  return new AttachmentStoreProbeError(error.code, `The ${role} attachment store failed its probe: ${error.message}`, { ...(error.permission === undefined ? {} : { permission: error.permission }), cause: error });
}

/**
 * The store during a change of store (ADR-0072 §4, step 1): new content goes to the current store only; what the current store does not have yet is read from
 * the previous one, so the attachments uploaded before the change keep downloading until `attachments copy-store` has copied them; a deletion reaches both,
 * so nothing deleted comes back from the previous store. Its probe runs on both stores, and a failure names the one that failed.
 */
export class FallbackAttachmentStore implements AttachmentStore, AttachmentStoreProbe {
  private readonly current: ProbedAttachmentStore;
  private readonly previous: ProbedAttachmentStore;

  constructor(stores: { readonly current: ProbedAttachmentStore; readonly previous: ProbedAttachmentStore }) {
    this.current = stores.current;
    this.previous = stores.previous;
  }

  put(key: AttachmentContentKey, content: ByteSource, options: { readonly contentType: string }): Promise<StoredAttachmentContent> {
    return this.current.put(key, content, options);
  }

  async open(key: AttachmentContentKey): Promise<Option<AsyncIterable<Uint8Array>>> {
    const current = await this.current.open(key);
    return current.isSome() ? current : this.previous.open(key);
  }

  async delete(key: AttachmentContentKey): Promise<void> {
    await Promise.all([this.current.delete(key), this.previous.delete(key)]);
  }

  /** Both probes run at once (one timeout covers the pair); with both failing, the current store is the one reported. */
  async probe(): Promise<void> {
    const [current, previous] = await Promise.allSettled([this.current.probe(), this.previous.probe()]);
    if (current.status === 'rejected') throw failureOf('current', current.reason);
    if (previous.status === 'rejected') throw failureOf('previous', previous.reason);
  }
}
