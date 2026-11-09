import { Controller, Header, Post, UseGuards } from '@nestjs/common';
import { mcpSigningKeyRotationSchema } from '@tasuke/contracts';
import type { McpSigningKeyRotation } from '@tasuke/contracts';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOperation } from '@nestjs/swagger';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { RotateMcpSigningKey } from '../../application/rotate-mcp-signing-key.js';

/**
 * ADR-0103 §3 (Firma), decided 2026-11-07: the organization's administration rotates the key ring the MCP signs its access tokens with. Manual, a TENANT_ADMIN's,
 * audited; no automatic period for now. The panel button comes later.
 */
@Controller({ path: 'mcp-signing-keys', version: '1' })
@UseGuards(AgentAuthGuard)
export class McpSigningKeysController {
  constructor(private readonly rotateKey: RotateMcpSigningKey) {}

  /**
   * A new key signs once its grace ends (10 minutes); the current one keeps signing meanwhile and verifying after, so no token in flight breaks. Asked during the
   * grace of a previous rotation, it generates nothing and answers the key that is waiting. 409 without a master key for secrets (SECRET_SEALING_KEYS), and 409
   * when another rotation wrote the ring first (asked again, it answers the key that one made).
   */
  @Post('rotation')
  @ApiOperation({
    summary: 'Rotate the MCP signing key ring of the organization',
    description:
      '409 SECRET_SEALING_NOT_CONFIGURED when the installation has no master key for secrets. 409 CONCURRENT_MODIFICATION when another rotation wrote the ring at the same time: asking again answers the key that rotation made.',
  })
  @Header('Cache-Control', 'no-store')
  @ApiOk(mcpSigningKeyRotationSchema, { status: 201, description: 'The key that signs next, and from when' })
  @ApiProblems(401, 403, 409, 500)
  async rotate(@CurrentActor() actor: AgentActorRef): Promise<McpSigningKeyRotation> {
    const rotated = orProblem(await this.rotateKey.execute({ actor }));
    return { kid: rotated.kid, signsFrom: rotated.signsFrom.toISOString() };
  }
}
