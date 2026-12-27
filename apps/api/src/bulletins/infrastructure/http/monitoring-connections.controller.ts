import { Body, Controller, Delete, Get, Header, Inject, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  changeMonitoringConnectionRequestSchema,
  createMonitoringConnectionRequestSchema,
  dropPreviousMonitoringKeyQuerySchema,
  listMonitoringConnectionsQuerySchema,
  listMonitoringSignalsQuerySchema,
  monitoringConnectionCreatedSchema,
  monitoringConnectionListSchema,
  monitoringConnectionSchema,
  monitoringKeyRotatedSchema,
  monitoringSignalPageSchema,
  rotateMonitoringKeyRequestSchema,
} from '@tasuke/contracts';
import type {
  ChangeMonitoringConnectionRequest,
  CreateMonitoringConnectionRequest,
  DropPreviousMonitoringKeyQuery,
  ListMonitoringConnectionsQuery,
  ListMonitoringSignalsQuery,
  MonitoringConnection,
  MonitoringConnectionCreated,
  MonitoringConnectionList,
  MonitoringKeyRotated,
  MonitoringSignalPage,
  RotateMonitoringKeyRequest,
} from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { ChangeMonitoringConnection, CreateMonitoringConnection, EndPreviousMonitoringKey, RevokeMonitoringConnection, RotateMonitoringKey } from '../../application/monitoring-administration.js';
import { GetMonitoringConnection, ListMonitoringConnections, ListMonitoringSignals } from '../../application/monitoring-reading.js';
import { MONITORING_SIGNALS_URL } from '../../bulletins.tokens.js';

/** The id of a connection in a path. Any text up to a bound: what is not one of them is "not found" (404). */
const connectionPath = z.object({ id: z.string().min(1).max(100) });
type ConnectionPath = z.infer<typeof connectionPath>;

const written = (instant: Date | null): string | null => instant?.toISOString() ?? null;

/**
 * The connections of Shirase with the monitoring tools over HTTP (ADR-0173 §6): who publishes reads them, and only the administrator of the organization changes them; the use
 * case decides (golden rule 9). A key in full is in the answer that makes it and nowhere else (golden rule 10): that answer is never cached, and nothing in this file logs.
 */
@Controller({ path: 'monitoring/connections', version: '1' })
@UseGuards(AgentAuthGuard)
export class MonitoringConnectionsController {
  constructor(
    private readonly listConnections: ListMonitoringConnections,
    private readonly getConnection: GetMonitoringConnection,
    private readonly listSignals: ListMonitoringSignals,
    private readonly createConnection: CreateMonitoringConnection,
    private readonly changeConnection: ChangeMonitoringConnection,
    private readonly rotateConnectionKey: RotateMonitoringKey,
    private readonly endPreviousKey: EndPreviousMonitoringKey,
    private readonly revokeConnection: RevokeMonitoringConnection,
    @Inject(MONITORING_SIGNALS_URL) private readonly signalsUrl: string | null,
  ) {}

  /** The ones in use, then the last revoked ones, with how many signals of each were ignored since `ignoredSince` (by default, in the last 24 hours). */
  @Get()
  @ApiOk(monitoringConnectionListSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Query({ schema: listMonitoringConnectionsQuerySchema }) query: ListMonitoringConnectionsQuery, @CurrentActor() actor: AgentActorRef): Promise<MonitoringConnectionList> {
    const rows = orProblem(await this.listConnections.execute({ actor, ignoredSince: query.ignoredSince === undefined ? undefined : new Date(query.ignoredSince) }));
    return { items: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString(), lastSignalAt: written(row.lastSignalAt), revokedAt: written(row.revokedAt) })) };
  }

  /**
   * Connects a tool. 201 answers the connection and its key in full, once: only its hash is stored, so a lost key is changed for another. 409
   * `MONITORING_CONNECTION_LIMIT_REACHED` with 20 in use.
   */
  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiOk(monitoringConnectionCreatedSchema, { status: 201, description: 'The tool is connected. The `key` exists ONLY in this response' })
  @ApiProblems(401, 403, 409, 422, 500)
  async create(@Body({ schema: createMonitoringConnectionRequestSchema }) body: CreateMonitoringConnectionRequest, @CurrentActor() actor: AgentActorRef): Promise<MonitoringConnectionCreated> {
    const { connectionId, key } = orProblem(await this.createConnection.execute({ actor, tool: body.tool, name: body.name, serviceLabel: body.serviceLabel }));
    return { id: connectionId, key, signalsUrl: this.signalsUrl };
  }

  @Get(':id')
  @ApiOk(monitoringConnectionSchema)
  @ApiProblems(401, 403, 404, 500)
  async read(@Param({ schema: connectionPath }) path: ConnectionPath, @CurrentActor() actor: AgentActorRef): Promise<MonitoringConnection> {
    const view = orProblem(await this.getConnection.execute({ actor, connectionId: path.id }));
    return {
      ...view,
      createdAt: view.createdAt.toISOString(),
      lastSignalAt: written(view.lastSignalAt),
      revokedAt: written(view.revokedAt),
      keyCreatedAt: view.keyCreatedAt.toISOString(),
      previousKeyValidUntil: written(view.previousKeyValidUntil),
      signalsUrl: this.signalsUrl,
    };
  }

  /** What its tool sent in the last 7 days, the newest first, with what each signal did, or only what was ignored, with the reason. A page at a time. */
  @Get(':id/signals')
  @ApiOk(monitoringSignalPageSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async signals(@Param({ schema: connectionPath }) path: ConnectionPath, @Query({ schema: listMonitoringSignalsQuerySchema }) query: ListMonitoringSignalsQuery, @CurrentActor() actor: AgentActorRef): Promise<MonitoringSignalPage> {
    const { items, nextCursor } = orProblem(await this.listSignals.execute({ actor, connectionId: path.id, ignoredOnly: query.ignored, limit: query.limit, cursor: query.cursor }));
    return { items: items.map((signal) => ({ ...signal, receivedAt: signal.receivedAt.toISOString(), services: [...signal.services] })), nextCursor };
  }

  /** Its name, and the label that names the service in Grafana and Alertmanager. 409 for a revoked connection, as every change of one. */
  @Put(':id')
  @ApiNoContent({ description: 'The connection is as sent' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async change(@Param({ schema: connectionPath }) path: ConnectionPath, @Body({ schema: changeMonitoringConnectionRequestSchema }) body: ChangeMonitoringConnectionRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.changeConnection.execute({ actor, connectionId: path.id, name: body.name, serviceLabel: body.serviceLabel }));
  }

  /**
   * A new key, in full and once, in place of the one that `keyPrefix` names, which works for 24 hours more, so the tool is changed without losing an alert; one before that stops
   * working now. 409 `CONCURRENT_MODIFICATION` when that is not its key any more, so trying again is safe.
   */
  @Post(':id/key-rotation')
  @Header('Cache-Control', 'no-store')
  @ApiOk(monitoringKeyRotatedSchema, { status: 201, description: 'The connection has a new key. The `key` exists ONLY in this response' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async rotateKey(@Param({ schema: connectionPath }) path: ConnectionPath, @Body({ schema: rotateMonitoringKeyRequestSchema }) body: RotateMonitoringKeyRequest, @CurrentActor() actor: AgentActorRef): Promise<MonitoringKeyRotated> {
    const { key, previousKeyValidUntil } = orProblem(await this.rotateConnectionKey.execute({ actor, connectionId: path.id, keyPrefix: body.keyPrefix }));
    return { key, previousKeyValidUntil: previousKeyValidUntil.toISOString() };
  }

  /**
   * For a key that leaked: the one before the key that `keyPrefix` names stops working now. 409 `CONCURRENT_MODIFICATION` when that is not its key any more: the previous one would
   * be the key that whoever asks sees. Idempotent.
   */
  @Delete(':id/previous-key')
  @ApiNoContent({ description: 'Only the current key works' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async dropPreviousKey(@Param({ schema: connectionPath }) path: ConnectionPath, @Query({ schema: dropPreviousMonitoringKeyQuerySchema }) query: DropPreviousMonitoringKeyQuery, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.endPreviousKey.execute({ actor, connectionId: path.id, keyPrefix: query.keyPrefix }));
  }

  /** Every key of it stops working at once, for good: its signals get the generic 401. It stays in the list. Idempotent. */
  @Post(':id/revocation')
  @ApiNoContent({ description: 'The connection is revoked' })
  @ApiProblems(401, 403, 404, 409, 500)
  async revoke(@Param({ schema: connectionPath }) path: ConnectionPath, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.revokeConnection.execute({ actor, connectionId: path.id }));
  }
}
