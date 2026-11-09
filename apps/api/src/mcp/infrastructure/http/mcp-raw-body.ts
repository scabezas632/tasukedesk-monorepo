import type { IncomingMessage } from 'node:http';
import { SLACKBOT_MCP_PATH } from '../../../slack/application/slack-app-manifest.js';

/**
 * The body-size limit of the MCP gates (ADR-0077 §4, ADR-0103 §8: «tope de tamaño del cuerpo», no value given). 64 KiB: a JSON-RPC request of the read-only
 * tools is a few hundred bytes (a method, a tool name, closed arguments and Slack's `_meta`), so this leaves ample room and keeps a flood cheap to refuse.
 */
export const MCP_BODY_LIMIT_BYTES = 64 * 1024;

/** What the middleware leaves on the request: the raw bytes, or that they were over the limit (then none are kept). */
export interface McpRawBody {
  readonly bytes: Buffer | undefined;
  readonly tooLarge: boolean;
}

export type RequestWithMcpRawBody = IncomingMessage & { mcpRawBody?: McpRawBody };

type Next = (error?: unknown) => void;

/**
 * The hand-off to Nest's JSON parser (body-parser 2.x `read`): it skips a request that `on-finished` reports finished, that is one whose body was read to its
 * end (`complete`, no longer `readable`). The reader passes a request on only in that state, so the parser never reads, waits for or parses the MCP body; the
 * spec `mcp-raw-body.spec.ts` runs both, as main.ts mounts them.
 */
export const bodyReadToItsEnd = (req: IncomingMessage): boolean => req.complete && !req.readable;

/**
 * Reads the body of a POST as raw bytes, up to `limit`, BEFORE any parser: Slack signs the raw body (ADR-0077 §5), and nothing is parsed past the limit (the
 * review follow-up S2: `McpToolServer.handleText` has no limit of its own). Over the limit, the bytes are dropped as they arrive and the request is drained,
 * so the gate can answer (413 when open, 404 when closed). Then it hands the request on, read to its end (`bodyReadToItsEnd`), so the JSON parser skips it.
 */
export function mcpRawBody(limit: number = MCP_BODY_LIMIT_BYTES): (req: RequestWithMcpRawBody, res: unknown, next: Next) => void {
  return (req, _res, next) => {
    if (req.method !== 'POST') {
      next();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = Number(req.headers['content-length']) > limit;
    let settled = false;
    const settle = (error?: unknown): void => {
      if (settled) return;
      settled = true;
      // Never a request the JSON parser would still read: that would parse the bytes the signature covers, or wait for a body already consumed.
      if (error === undefined && !bodyReadToItsEnd(req)) error = new Error('The MCP body was handed on before it was read to its end');
      if (error === undefined) req.mcpRawBody = tooLarge ? { bytes: undefined, tooLarge: true } : { bytes: Buffer.concat(chunks), tooLarge: false };
      next(error);
    };
    req.on('data', (chunk: Buffer) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => settle());
    req.on('error', (error) => settle(error));
  };
}

/** The app the middleware is mounted on: the Express adapter's `use`, called before the app initializes, so it runs before Nest's body parser. */
interface UsesMiddleware {
  use(path: string, handler: (req: RequestWithMcpRawBody, res: unknown, next: Next) => void): unknown;
}

/** ADR-0103 §4: the OAuth gate's route, `POST /v1/mcp`. */
export const OAUTH_MCP_PATH = '/v1/mcp';

/**
 * Only the mount path itself: Express mounts by prefix, so `/v1/mcp` would also match `/v1/mcp/slack` (whose own reader ran first) and `/v1/mcp-clients` does
 * not start with `/v1/mcp/`, but the stripped path tells them apart: it is `/` for the gate alone.
 */
function atMountPathOnly(reader: ReturnType<typeof mcpRawBody>): ReturnType<typeof mcpRawBody> {
  return (req, res, next) => {
    if ((req.url ?? '').split('?')[0] !== '/') {
      next();
      return;
    }
    reader(req, res, next);
  };
}

/** Mounts the raw body reader on the MCP gates' routes; shared by main.ts and the e2e tests, before `init`. */
export function useMcpRawBodies(app: UsesMiddleware): void {
  app.use(SLACKBOT_MCP_PATH, mcpRawBody());
  app.use(OAUTH_MCP_PATH, atMountPathOnly(mcpRawBody()));
}
