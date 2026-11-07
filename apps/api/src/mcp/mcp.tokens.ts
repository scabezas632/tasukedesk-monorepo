/** `McpToolServer`: the common read-only tool layer (ADR-0103 §1), for the gates of slices 2 and 3c to hand calls to. */
export const MCP_TOOL_SERVER = Symbol('McpToolServer');
/** `TicketFactsReader` (ADR-0103 §1): the shared reader of ticket facts, on the ticketing side. */
export const TICKET_FACTS_READER = Symbol('TicketFactsReader');
