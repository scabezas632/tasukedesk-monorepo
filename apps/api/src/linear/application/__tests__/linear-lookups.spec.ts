import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeLinearAccessTokens, FakeLinearDirectory } from '../../../../test/fakes/in-memory-linear.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductMembership } from '../../../shared/kernel/actor-ref.js';
import { ProductAdministrationNotAllowedError } from '../../../shared/kernel/product-access.errors.js';
import { Err } from '../../../shared/kernel/result.js';
import { LinearConnectionRevokedError, LinearLookupTooLargeError, LinearNotConnectedError, LinearUnavailableError, LinearUnexpectedResponseError } from '../../domain/linear.errors.js';
import { ListLinearProjects, ListLinearTeams, ListLinearWorkflowStates } from '../linear-lookups.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const TEAM = '5d1e0c4a-1b2c-4d3e-8f4a-5b6c7d8e9f01';
const agent = (memberships: ProductMembership[], tenantAdmin = false): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin, memberships, teamIds: [] });
const productAdmin = agent([{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }]);
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' };

/** ADR-0124 §1, §6: what the panel offers a product administrator to link a product: the teams, a team's projects and its workflow states. */
describe('Linear lookups', () => {
  let tokens: FakeLinearAccessTokens;
  let directory: FakeLinearDirectory;
  const clock = new FakeClock(new Date('2026-11-26T12:00:00.000Z'));
  const deps = () => ({ accessTokens: tokens, directory, clock });

  beforeEach(() => {
    tokens = new FakeLinearAccessTokens();
    directory = new FakeLinearDirectory().withTeams([
      { id: TEAM, name: 'Engineering', key: 'ENG', projects: [{ id: 'p-2', name: 'Platform' }, { id: 'p-1', name: 'Billing' }], states: [{ id: 's-2', name: 'Done', type: 'completed', position: 3 }, { id: 's-1', name: 'Todo', type: 'unstarted', position: 1 }] },
      { id: 'team-2', name: 'Design', key: 'DES' },
    ]);
  });

  it('lists the teams of the workspace by name, read with the organization access token', async () => {
    const teams = expectOk(await new ListLinearTeams(deps()).execute({ actor: productAdmin }));

    expect(teams.map((team) => team.key)).toEqual(['DES', 'ENG']);
    expect(tokens.asked).toEqual([TEST_TENANT_ID]);
    expect(directory.lookups).toEqual([{ kind: 'teams', accessToken: 'access-1' }]);
  });

  it("lists a team's projects by name and its workflow states by position", async () => {
    expect(expectOk(await new ListLinearProjects(deps()).execute({ actor: productAdmin, teamId: TEAM })).map((project) => project.name)).toEqual(['Billing', 'Platform']);
    expect(expectOk(await new ListLinearWorkflowStates(deps()).execute({ actor: productAdmin, teamId: TEAM })).map((state) => state.name)).toEqual(['Todo', 'Done']);
  });

  it('answers nothing for a team id that is no Linear id, without asking Linear', async () => {
    expect(expectOk(await new ListLinearProjects(deps()).execute({ actor: productAdmin, teamId: 'not an id; drop' }))).toEqual([]);
    expect(expectOk(await new ListLinearWorkflowStates(deps()).execute({ actor: productAdmin, teamId: 'not an id; drop' }))).toEqual([]);
    expect(expectOk(await new ListLinearWorkflowStates(deps()).execute({ actor: productAdmin, teamId: 'x'.repeat(65) }))).toEqual([]);
    expect(directory.lookups).toEqual([]);
    expect(tokens.asked).toEqual([]);
  });

  it('answers a list longer than Linear is read for as too large, never a part of it as the whole', async () => {
    directory.teamsAnswer = { kind: 'TOO_MANY' };
    expectErr(await new ListLinearTeams(deps()).execute({ actor: productAdmin }), LinearLookupTooLargeError);

    directory.projects.set(TEAM, { kind: 'TOO_MANY' });
    expectErr(await new ListLinearProjects(deps()).execute({ actor: productAdmin, teamId: TEAM }), LinearLookupTooLargeError);
  });

  it.each([
    ['an organization administrator', agent([], true), 'allowed'],
    ['a product administrator', productAdmin, 'allowed'],
    ['a supervisor', agent([{ productId: PRODUCT, role: 'SUPERVISOR' }]), 'refused'],
    ['an agent without products', agent([]), 'refused'],
    ['the system', system, 'refused'],
  ])('looks up for %s: %s', async (_, actor, expected) => {
    const listed = await new ListLinearTeams(deps()).execute({ actor });

    if (expected === 'allowed') expectOk(listed);
    else {
      expectErr(listed, ProductAdministrationNotAllowedError);
      expect(tokens.asked).toEqual([]);
    }
  });

  it('answers why the organization cannot be read: no connection, or a revoked one', async () => {
    tokens.answer = Err(new LinearNotConnectedError());
    expectErr(await new ListLinearTeams(deps()).execute({ actor: productAdmin }), LinearNotConnectedError);

    tokens.answer = Err(new LinearConnectionRevokedError());
    expectErr(await new ListLinearWorkflowStates(deps()).execute({ actor: productAdmin, teamId: TEAM }), LinearConnectionRevokedError);
  });

  it('answers a token Linear refuses as a revoked connection, a rate limit as unavailable until when it said, and an unreadable answer as unexpected', async () => {
    directory.teamsAnswer = { kind: 'REJECTED' };
    expectErr(await new ListLinearTeams(deps()).execute({ actor: productAdmin }), LinearConnectionRevokedError);

    const retryAt = new Date('2026-11-26T12:00:30.000Z');
    directory.teamsAnswer = { kind: 'UNAVAILABLE', retryAt };
    expect(expectErr(await new ListLinearTeams(deps()).execute({ actor: productAdmin }), LinearUnavailableError).retryAt).toEqual(retryAt);

    directory.states.set(TEAM, { kind: 'UNEXPECTED' });
    expectErr(await new ListLinearWorkflowStates(deps()).execute({ actor: productAdmin, teamId: TEAM }), LinearUnexpectedResponseError);
  });

  it('leaves out a row whose id is no Linear id, so it can never be linked', async () => {
    directory.withTeams([{ id: TEAM, name: 'Engineering', key: 'ENG' }, { id: '<script>', name: 'Bad', key: 'BAD' }]);

    expect(expectOk(await new ListLinearTeams(deps()).execute({ actor: productAdmin })).map((team) => team.id)).toEqual([TEAM]);
  });
});
