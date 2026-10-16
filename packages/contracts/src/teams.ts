import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

const id = z.uuid();
/** A level: a whole number of at least 1; 1 is the help desk (ADR-0025). The domain bounds it the same way (`apps/api/test/teams-contract-limits.spec.ts`). */
const level = z.number().int().min(1);

/**
 * What a PRODUCT_ADMIN reads of a team (ADR-0017, ADR-0019): its name, its level (1 is the help desk, ADR-0025), whether it is the help desk, and who belongs to it BY AGENT
 * ID (the names of the agents are read by platform admins only). A response schema is an allowlist: what it does not declare never leaves.
 */
export const teamSchema = z
  .object({ id, productId: id, name: z.string(), level: z.number().int(), helpDesk: z.boolean(), memberIds: z.array(id) })
  .meta({ id: 'Team' });
export type Team = z.infer<typeof teamSchema>;

/** The page of `GET /v1/products/:productId/teams`: the teams of the product, newest first. STRICT: a parameter nobody declared is refused, not ignored (the product is the path's). */
export const listTeamsQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema }); // no component of its own: the document expands the properties of a query schema into the parameters
export type ListTeamsQuery = z.infer<typeof listTeamsQuerySchema>;

/** One page of `GET /v1/products/:productId/teams`: the teams, newest first, and where the next page begins (`null` when this one was the last). */
export const teamListSchema = z.object({ items: z.array(teamSchema), nextCursor: z.string().nullable() }).meta({ id: 'TeamList' });
export type TeamList = z.infer<typeof teamListSchema>;

/**
 * `POST /v1/products/:productId/teams` (ADR-0017, ADR-0019, ADR-0025): a PRODUCT_ADMIN creates a team of the product with a name and a level: 1 is the help desk, of which a
 * product has exactly one (409 `HELP_DESK_ALREADY_EXISTS`), and 2 or more are specialists. STRICT on purpose: the product is the path's and the members are added one by one,
 * each one checked to hold a role in the product, so nothing else rides along. The name is trimmed as the domain keeps it; `apps/api/test/teams-contract-limits.spec.ts` ties
 * its limit to the domain's.
 */
export const createTeamRequestSchema = z.strictObject({ name: z.string().trim().normalize('NFC').min(1).max(100), level }).meta({ id: 'CreateTeamRequest' });
export type CreateTeamRequest = z.infer<typeof createTeamRequestSchema>;

/** What creating a team answers: its id. */
export const teamCreatedSchema = z.object({ id }).meta({ id: 'TeamCreated' });
export type TeamCreated = z.infer<typeof teamCreatedSchema>;

/**
 * `POST /v1/teams/:teamId/members` (ADR-0017): a PRODUCT_ADMIN adds an agent to the team. The agent must hold at least AGENT in the product of the team (422
 * `MEMBER_NOT_IN_PRODUCT`: an agent that does not exist or is inactive is the same answer). STRICT: the team is the path's. The id is a UUID in any letter case.
 */
export const addTeamMemberRequestSchema = z.strictObject({ agentId: id }).meta({ id: 'AddTeamMemberRequest' });
export type AddTeamMemberRequest = z.infer<typeof addTeamMemberRequestSchema>;

/**
 * `PUT /v1/teams/:teamId/level` (ADR-0025): a PRODUCT_ADMIN moves the team to another level. The level 1 is the help desk, of which a product has exactly one (409
 * `HELP_DESK_ALREADY_EXISTS`), and a help desk that owns tickets cannot leave it (409 `TEAM_OWNS_TICKETS`). The same level writes nothing. STRICT.
 */
export const changeTeamLevelRequestSchema = z.strictObject({ level }).meta({ id: 'ChangeTeamLevelRequest' });
export type ChangeTeamLevelRequest = z.infer<typeof changeTeamLevelRequestSchema>;

/**
 * `PUT /v1/teams/:teamId/name`: the PRODUCT_ADMIN of the team's product renames it, with the rules of the name at creation (trimmed, one Unicode form, 1 to 100
 * characters; `apps/api/test/teams-contract-limits.spec.ts` ties the limit to the domain's). The same name writes nothing. STRICT.
 */
export const renameTeamRequestSchema = z.strictObject({ name: z.string().trim().normalize('NFC').min(1).max(100) }).meta({ id: 'RenameTeamRequest' });
export type RenameTeamRequest = z.infer<typeof renameTeamRequestSchema>;
