import { z } from 'zod';

const id = z.uuid();
const groupFacts = z.strictObject({ componentGroupId: id });
/** `componentGroupId`: the group the component is in, `null` for one without a group. */
const componentFacts = z.strictObject({ componentId: id, componentGroupId: id.nullable() });

/**
 * Payload contract of the bulletins events (outbox, ADR-0021, ADR-0173 §9). Ids and closed facts only: never the name nor the description of a group or a component, which a
 * strict object refuses. Who changed it is the envelope's actor.
 */
export const bulletinsEventSchemas = {
  'bulletins.component-group-created': groupFacts,
  'bulletins.component-group-changed': groupFacts,
  'bulletins.component-group-deleted': groupFacts,
  'bulletins.component-created': componentFacts,
  'bulletins.component-changed': componentFacts,
  'bulletins.component-deleted': componentFacts,
  /** Where a group or a component (one of the two) is seen now, from its creation on: every widget, or the products and product groups of those it is. */
  'bulletins.visibility-changed': z
    .strictObject({ componentGroupId: id.optional(), componentId: id.optional(), visibility: z.enum(['ALL', 'SOME']), widgetIds: z.array(id) })
    .refine(({ componentGroupId, componentId }) => (componentGroupId === undefined) !== (componentId === undefined)),
} as const;

export type BulletinsEventType = keyof typeof bulletinsEventSchemas;
