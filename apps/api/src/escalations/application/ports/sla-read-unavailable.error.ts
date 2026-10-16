/**
 * R3 review: the one failure of a read of the level clocks (the product's SLA terms, the SLA facts of the escalated ticket) that the clocks degrade on. The
 * adapters of those ports throw it for a store or transport that cannot answer, with the original error as `cause`; any other error is a bug and surfaces.
 * Its message is fixed and never echoes the cause, which may carry data.
 */
export class SlaReadUnavailableError extends Error {
  constructor(options?: { readonly cause?: unknown }) {
    super('A read of the level SLA could not be answered by its store', options);
    this.name = 'SlaReadUnavailableError';
  }
}
