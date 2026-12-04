import { z } from 'zod';

/** ADR-0140 §1: what an agent can follow, a contact or a company. */
export const subscriptionTargetSchema = z.enum(['CONTACT', 'COMPANY']).meta({ id: 'SubscriptionTarget' });
export type SubscriptionTarget = z.infer<typeof subscriptionTargetSchema>;

/**
 * One subscription of the agent who asks (`GET /v1/me/subscriptions`). `name` and `companyName` are `null` when the agent can no longer read the target, so the
 * subscription can still be removed; `companyName` is only ever set for a contact that has a company.
 */
export const mySubscriptionSchema = z.strictObject({
  target: subscriptionTargetSchema,
  targetId: z.uuid(),
  name: z.string().nullable(),
  companyName: z.string().nullable(),
  createdAt: z.iso.datetime(),
}).meta({ id: 'MySubscription' });
export type MySubscription = z.infer<typeof mySubscriptionSchema>;

export const mySubscriptionListSchema = z.strictObject({ items: z.array(mySubscriptionSchema) }).meta({ id: 'MySubscriptionList' });
export type MySubscriptionList = z.infer<typeof mySubscriptionListSchema>;

/** The id of a contact or a company in the path of a subscription. Any text up to a bound: what is not an id is "not found" (404), like an id that does not exist. */
export const subscriptionPathSchema = z.object({ id: z.string().min(1).max(100) });
export type SubscriptionPath = z.infer<typeof subscriptionPathSchema>;
