import { Body, Controller, Delete, Get, Param, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { removeAgentAvatarRequestSchema } from '@tasuke/contracts';
import type { RemoveAgentAvatarRequest } from '@tasuke/contracts';
import { z } from 'zod';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import type { AgentActorRef } from '../../application/actor-ref.assembler.js';
import { GetAgentAvatar } from '../../application/get-agent-avatar.js';
import { RemoveAgentAvatar } from '../../application/remove-avatar.js';
import { AgentAuthGuard, CurrentActor } from './agent-auth.guard.js';

const agentPath = z.object({ id: z.string().min(1).max(100) });
type AgentPath = z.infer<typeof agentPath>;
/** The URL of an avatar (`avatarWireOf`): the size and the version it names. A version that is not the current one is a 404, never a redirect. */
const avatarQuery = z.strictObject({ size: z.enum(['64', '256']), v: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER) });
type AvatarQuery = z.infer<typeof avatarQuery>;

/** A cached image is never another: the URL names its version, and a new image takes a new one. */
const IMMUTABLE = 'private, max-age=31536000, immutable';

interface HeaderSink {
  setHeader(name: string, value: string): unknown;
}

/** ADR-0102 §2.5, §2.10: the agents' images, through the API only (never a presigned URL), for the agents of the same organization. Agent tokens only. */
@Controller({ path: 'agents', version: '1' })
@UseGuards(AgentAuthGuard)
export class AgentAvatarsController {
  constructor(
    private readonly getAgentAvatar: GetAgentAvatar,
    private readonly removeAgentAvatar: RemoveAgentAvatar,
  ) {}

  /**
   * One size of an agent's current image, as WebP, for any agent of its organization. Cacheable for a year (`private, immutable`): the URL carries the version. Another
   * version, an agent without an image and an agent of another organization are the same 404. `nosniff`, so a browser never reads it as anything else.
   */
  @Get(':id/avatar')
  @ApiResponse({ status: 200, description: 'The image', content: { 'image/webp': { schema: { type: 'string', format: 'binary' } } } })
  @ApiProblems(401, 404, 422, 500)
  async get(@Param({ schema: agentPath }) path: AgentPath, @Query({ schema: avatarQuery }) query: AvatarQuery, @CurrentActor() actor: AgentActorRef, @Res({ passthrough: true }) response: HeaderSink): Promise<StreamableFile> {
    const bytes = orProblem(await this.getAgentAvatar.execute({ actor, agentId: path.id, size: query.size === '64' ? 64 : 256, version: query.v }));
    response.setHeader('Content-Type', 'image/webp');
    response.setHeader('Content-Length', String(bytes.length));
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', IMMUTABLE);
    return new StreamableFile(Buffer.from(bytes));
  }

  /**
   * ADR-0102 §2.10: a TENANT_ADMIN removes (never replaces) another agent's image, with a reason of a closed set that goes into the audit; it may remove its own too. 403
   * `INSUFFICIENT_ROLE` for anybody else; 404 for an agent that does not exist. Idempotent: 204 with or without an image.
   */
  @Delete(':id/avatar')
  @ApiNoContent({ description: 'The agent shows its initials' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async remove(@Param({ schema: agentPath }) path: AgentPath, @Body({ schema: removeAgentAvatarRequestSchema }) body: RemoveAgentAvatarRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.removeAgentAvatar.execute({ actor, agentId: path.id, reason: body.reason }));
  }
}
