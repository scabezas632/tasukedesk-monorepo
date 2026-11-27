import { configureLinearProductLinkRequestSchema, linearProductLinkStateSchema } from '@tasuke/contracts';
import type { ConfigureLinearProductLinkRequest, LinearProductLink } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';

const OPEN = '00000000-0000-7000-8000-0000000000b1';
const SOLVED = '00000000-0000-7000-8000-0000000000b2';
const request: ConfigureLinearProductLinkRequest = {
  teamId: 'team-1',
  projectId: null,
  commentMode: 'INTERNAL_NOTE',
  content: { publicMessages: false, internalNotes: false },
  statusesFromLinear: [{ linearStateId: 'state-a', statusId: OPEN }],
  statusesToLinear: [{ statusId: OPEN, linearStateId: 'state-a' }],
};
const link: LinearProductLink = {
  workspaceId: 'org-1',
  workspaceMismatch: false,
  team: { id: 'team-1', name: 'Engineering', key: 'ENG' },
  project: null,
  commentMode: 'INTERNAL_NOTE',
  content: { publicMessages: false, internalNotes: false },
  statusesFromLinear: [],
  statusesToLinear: [],
  linkedAt: '2026-11-26T12:00:00.000Z',
  linkedBy: null,
  updatedAt: '2026-11-26T12:00:00.000Z',
  updatedBy: null,
};

/** ADR-0124 §1, §6: the wire contract of a product's Linear link holds the invariants the domain holds, so a client sees them in the schema. */
describe('the Linear product link contracts', () => {
  it('accepts status tables where each state and each status has one row', () => {
    expect(configureLinearProductLinkRequestSchema.safeParse(request).success).toBe(true);
  });

  it.each<[string, Partial<ConfigureLinearProductLinkRequest>]>([
    ['a Linear state mapped twice, Linear to Tasuke', { statusesFromLinear: [{ linearStateId: 'state-a', statusId: OPEN }, { linearStateId: 'state-a', statusId: SOLVED }] }],
    ['a Tasuke status mapped twice, Tasuke to Linear', { statusesToLinear: [{ statusId: OPEN, linearStateId: 'state-a' }, { statusId: OPEN, linearStateId: 'state-b' }] }],
    ['a Tasuke status mapped twice in two letter cases', { statusesToLinear: [{ statusId: OPEN, linearStateId: 'state-a' }, { statusId: OPEN.toUpperCase(), linearStateId: 'state-b' }] }],
  ])('refuses %s, naming the duplicate row', (_, overrides) => {
    const parsed = configureLinearProductLinkRequestSchema.safeParse({ ...request, ...overrides });

    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([[Object.keys(overrides)[0], 1]]);
  });

  it('ties the linked flag to the link', () => {
    expect(linearProductLinkStateSchema.safeParse({ linked: false, link: null }).success).toBe(true);
    expect(linearProductLinkStateSchema.safeParse({ linked: true, link }).success).toBe(true);
    expect(linearProductLinkStateSchema.safeParse({ linked: true, link: null }).success).toBe(false);
    expect(linearProductLinkStateSchema.safeParse({ linked: false, link }).success).toBe(false);
  });
});
