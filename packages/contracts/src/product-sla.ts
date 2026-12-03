import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

/** ADR-0058 §8: no SLA target is longer than a year of minutes (the domain refuses it too, INVALID_SLA_SETTINGS). */
export const MAX_SLA_TARGET_MINUTES = 525_600;
/** Rows of level targets a product may keep: more than any support chain has. */
export const MAX_SLA_LEVEL_ROWS = 20;
/** Opening intervals of one weekday. */
export const MAX_SLA_INTERVALS_PER_DAY = 12;
/** Holidays a product may keep: a few years of them. */
export const MAX_SLA_HOLIDAYS = 400;

/** Whole business minutes, from 1 to a year. */
const minutes = z.number().int().min(1).max(MAX_SLA_TARGET_MINUTES);
/** Local `HH:MM`; whether it is a real time (and `24:00` only as an end) is the domain's to say. */
const localTime = z.string().regex(/^\d{2}:\d{2}$/);
const interval = z.strictObject({ start: localTime, end: localTime });
const day = z.array(interval).max(MAX_SLA_INTERVALS_PER_DAY);

const priorities = <T extends z.ZodType>(target: T) => z.strictObject({ URGENT: target, HIGH: target, NORMAL: target, LOW: target });
const customerTargets = priorities(z.strictObject({ firstResponseMinutes: minutes, resolutionMinutes: minutes }));
const levelTargets = priorities(z.strictObject({ takeMinutes: minutes, resolveMinutes: minutes }));
const levelRows = z.array(z.strictObject({ level: z.number().int().min(2), targets: levelTargets })).max(MAX_SLA_LEVEL_ROWS);
const timeZone = z.string().min(1).max(64);
const holidays = z.array(z.iso.date()).max(MAX_SLA_HOLIDAYS);
/** ADR-0136 §5: the escalated teams that do not measure the time to take; more than any product has. The domain checks each is an escalated team of the product. */
export const MAX_SLA_UNMEASURED_TAKE_TEAMS = 200;
const teamIds = z.array(z.uuid()).max(MAX_SLA_UNMEASURED_TAKE_TEAMS);

/**
 * `GET /v1/products/:productId/sla` (ADR-0058): whether the product's SLA clocks run, the ON_HOLD pause (§3), its business calendar (§2: IANA zone, the
 * opening intervals of every weekday, holidays as local dates), the customer's targets per priority (§1) and the escalation targets per level (§6: a default for
 * every level from 2 and rows for the levels that differ), all in business minutes, and whether the first-response clock runs (`measureFirstResponse`, ADR-0135: on by default). A product created before ADR-0058 reads as off over a UTC placeholder.
 * Read by every agent with a role in the product (ADR-0038). Configuration, not personal data.
 */
export const productSlaSchema = z
  .object({
    enabled: z.boolean(),
    pauseOnHold: z.boolean(),
    measureFirstResponse: z.boolean(),
    /** ADR-0136 §1: the escalated teams of the product that do not measure the time to take; always present, empty by default. */
    unmeasuredTakeTeamIds: teamIds,
    calendar: z.object({
      timeZone,
      weeklySchedule: z.object({ MONDAY: day, TUESDAY: day, WEDNESDAY: day, THURSDAY: day, FRIDAY: day, SATURDAY: day, SUNDAY: day }),
      holidays,
    }),
    customerTargets,
    defaultLevelTargets: levelTargets,
    levelTargets: levelRows,
  })
  .meta({ id: 'ProductSla' });
export type ProductSla = z.infer<typeof productSlaSchema>;

/**
 * `PUT /v1/products/:productId/sla`: the PRODUCT_ADMIN replaces the whole SLA of the product. STRICT. A weekday left out is closed. Whether the calendar holds
 * (a known zone, real times, no overlap, some opening hours, real dates) and whether each level is used once are the domain's to say (422
 * `INVALID_SLA_SETTINGS`, naming the field and the kind of problem, never the value).
 */
export const updateProductSlaRequestSchema = z
  .strictObject({
    enabled: z.boolean(),
    pauseOnHold: z.boolean(),
    /** ADR-0135 §1: optional, on when left out, so a caller that predates it keeps working. */
    measureFirstResponse: z.boolean().default(true),
    /**
     * ADR-0136 §5: optional, empty when left out. Only escalated teams of the product: its help desk or another product's team is 422 `INVALID_SLA_SETTINGS`; an id
     * that is no team any more is dropped.
     */
    unmeasuredTakeTeamIds: teamIds.default([]),
    calendar: z.strictObject({
      timeZone,
      weeklySchedule: z.strictObject({
        MONDAY: day.optional(),
        TUESDAY: day.optional(),
        WEDNESDAY: day.optional(),
        THURSDAY: day.optional(),
        FRIDAY: day.optional(),
        SATURDAY: day.optional(),
        SUNDAY: day.optional(),
      }),
      holidays,
    }),
    customerTargets,
    defaultLevelTargets: levelTargets,
    levelTargets: levelRows,
  })
  .meta({ id: 'UpdateProductSlaRequest' });
export type UpdateProductSlaRequest = z.infer<typeof updateProductSlaRequestSchema>;

/** ADR-0060 §8.4: a policy name has 1 to 60 characters once trimmed (the domain trims and counts; 422 `INVALID_SLA_POLICY_NAME`). The wire bounds the text. */
export const MAX_SLA_POLICY_NAME = 60;
const policyName = z.string().min(1).max(200);
/** An id that arrives in a body: what is not a policy of the product is a 404, as an id that does not exist. */
const policyId = z.string().min(1).max(100);

/** ADR-0060 §2: what a policy owns: the targets, with the shape of the SLA of ADR-0058 (customer per priority, a default for every level from 2, rows for the levels that differ). */
const policyTargets = { customerTargets, defaultLevelTargets: levelTargets, levelTargets: levelRows };

/** One SLA policy of a product (ADR-0060): its id, its name, whether it is the default one, and its targets in business minutes. Configuration, not personal data. */
export const slaPolicySchema = z.object({ id: z.string(), name: z.string(), isDefault: z.boolean(), ...policyTargets }).meta({ id: 'SlaPolicy' });
export type SlaPolicy = z.infer<typeof slaPolicySchema>;

/** `GET /v1/products/:productId/sla/policies`: the policies of the product in the order they were created (at most 20) and the default one. Read by its members (ADR-0038). */
export const slaPolicyListSchema = z.object({ defaultPolicyId: z.string(), items: z.array(slaPolicySchema) }).meta({ id: 'SlaPolicyList' });
export type SlaPolicyList = z.infer<typeof slaPolicyListSchema>;

/**
 * `POST /v1/products/:productId/sla/policies` (201) and `PUT .../policies/:policyId` (204): the PRODUCT_ADMIN sets the name and the whole targets of a policy. STRICT. A name
 * another policy of the product has is 409 `SLA_POLICY_NAME_TAKEN`; a 21st policy is 409 `SLA_POLICY_LIMIT_REACHED`; targets the SLA cannot keep are 422 `INVALID_SLA_SETTINGS`.
 */
export const createSlaPolicyRequestSchema = z.strictObject({ name: policyName, ...policyTargets }).meta({ id: 'CreateSlaPolicyRequest' });
export type CreateSlaPolicyRequest = z.infer<typeof createSlaPolicyRequestSchema>;
export const updateSlaPolicyRequestSchema = z.strictObject({ name: policyName, ...policyTargets }).meta({ id: 'UpdateSlaPolicyRequest' });
export type UpdateSlaPolicyRequest = z.infer<typeof updateSlaPolicyRequestSchema>;

/** The answer of a creation: the id of the new policy. */
export const slaPolicyCreatedSchema = z.object({ id: z.string() }).meta({ id: 'SlaPolicyCreated' });
export type SlaPolicyCreated = z.infer<typeof slaPolicyCreatedSchema>;

/** `PUT /v1/products/:productId/sla/default-policy`: the policy that becomes the default one (§8.7: for the companies without an assignment). STRICT. */
export const setDefaultSlaPolicyRequestSchema = z.strictObject({ policyId }).meta({ id: 'SetDefaultSlaPolicyRequest' });
export type SetDefaultSlaPolicyRequest = z.infer<typeof setDefaultSlaPolicyRequestSchema>;

/** `PUT /v1/products/:productId/sla/companies/:companyId`: the policy of the product the company gets, or `null` to clear its assignment (the default applies). STRICT. */
export const assignCompanySlaPolicyRequestSchema = z.strictObject({ policyId: policyId.nullable() }).meta({ id: 'AssignCompanySlaPolicyRequest' });
export type AssignCompanySlaPolicyRequest = z.infer<typeof assignCompanySlaPolicyRequestSchema>;

export const listCompanySlaAssignmentsQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema }); // expanded into query parameters
export type ListCompanySlaAssignmentsQuery = z.infer<typeof listCompanySlaAssignmentsQuerySchema>;

/** `GET /v1/products/:productId/sla/companies`: a page of the companies assigned a policy of the product, newest company first. Company names are not personal data (§7). */
export const companySlaAssignmentListSchema = z
  .object({ items: z.array(z.object({ companyId: z.string(), companyName: z.string(), policyId: z.string(), policyName: z.string() })), nextCursor: z.string().nullable() })
  .meta({ id: 'CompanySlaAssignmentList' });
export type CompanySlaAssignmentList = z.infer<typeof companySlaAssignmentListSchema>;

/** `GET /v1/companies/:companyId/sla-policies` (§6): the policy the company has in each product the caller is a member of; `assigned` false is the product's default. */
export const companySlaPoliciesSchema = z
  .object({ items: z.array(z.object({ productId: z.string(), productName: z.string(), policyId: z.string(), policyName: z.string(), assigned: z.boolean() })) })
  .meta({ id: 'CompanySlaPolicies' });
export type CompanySlaPolicies = z.infer<typeof companySlaPoliciesSchema>;
