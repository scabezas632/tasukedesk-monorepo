import { z } from 'zod';

const id = z.uuid();
const incidentStage = z.enum(['INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED']);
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
  /** Deleted by the administrator, and kept because a bulletin names it. */
  'bulletins.component-group-archived': groupFacts,
  'bulletins.component-created': componentFacts,
  'bulletins.component-changed': componentFacts,
  'bulletins.component-deleted': componentFacts,
  'bulletins.component-archived': componentFacts,
  /** Where a group or a component (one of the two) is seen now, from its creation on: every widget, or the products and product groups of those it is. */
  'bulletins.visibility-changed': z
    .strictObject({ componentGroupId: id.optional(), componentId: id.optional(), visibility: z.enum(['ALL', 'SOME']), widgetIds: z.array(id) })
    .refine(({ componentGroupId, componentId }) => (componentGroupId === undefined) !== (componentId === undefined)),
  /** An incident reached the customers (ADR-0173 §2), with its stage and the components it names; never its title nor its text. */
  'bulletins.bulletin-published': z.strictObject({ bulletinId: id, kind: z.enum(['INCIDENT']), stage: incidentStage, componentIds: z.array(id) }),
  'bulletins.bulletin-updated': z.strictObject({ bulletinId: id, updateId: id, stage: incidentStage }),
  /** The text of an update that the customers had already read. */
  'bulletins.update-corrected': z.strictObject({ bulletinId: id, updateId: id }),
  /** Its title or its components, once published. */
  'bulletins.bulletin-changed': z.strictObject({ bulletinId: id, componentIds: z.array(id) }),
  'bulletins.bulletin-closed': z.strictObject({ bulletinId: id }),
} as const;

export type BulletinsEventType = keyof typeof bulletinsEventSchemas;
