import { z } from 'zod';

const id = z.uuid();
/** Of an incident, and of a maintenance. */
const stage = z.enum(['INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED', 'SCHEDULED', 'IN_PROGRESS', 'FINISHED']);
const groupFacts = z.strictObject({ componentGroupId: id });
/** `componentGroupId`: the group the component is in, `null` for one without a group. */
const componentFacts = z.strictObject({ componentId: id, componentGroupId: id.nullable() });
const statusPageFacts = z.strictObject({ componentGroupId: id.nullable() });
const connectionFacts = z.strictObject({ connectionId: id });
const keyPrefix = z.string().regex(/^[0-9a-f]{16}$/);
/** `componentIds`: all of them, from now on. */
const serviceFacts = z.strictObject({ monitoredServiceId: id, componentIds: z.array(id) });
/** What a published bulletin names, which companies it is for (`companyIds` with `SOME`) and, only for a maintenance, when it is and since when the customers see it. */
const bulletinFacts = {
  bulletinId: id,
  componentIds: z.array(id),
  audience: z.enum(['ALL', 'SOME']),
  companyIds: z.array(id),
  schedule: z.strictObject({ startsAt: z.iso.datetime(), endsAt: z.iso.datetime(), visibleFrom: z.iso.datetime().nullable() }).nullable(),
};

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
  /** An incident or a maintenance was told to the customers (ADR-0173 §2); never its title nor its text. */
  'bulletins.bulletin-published': z.strictObject({ ...bulletinFacts, kind: z.enum(['INCIDENT', 'MAINTENANCE']), stage }),
  'bulletins.bulletin-updated': z.strictObject({ bulletinId: id, updateId: id, stage }),
  /** The text of an update that the customers had already read. */
  'bulletins.update-corrected': z.strictObject({ bulletinId: id, updateId: id }),
  /** Its title, its components, who it is for or when it is, once published. */
  'bulletins.bulletin-changed': z.strictObject(bulletinFacts),
  'bulletins.bulletin-closed': z.strictObject({ bulletinId: id }),
  /** A monitoring tool was connected (ADR-0173 §6), with the part of its key that is no secret; never its name. */
  'bulletins.monitoring-connection-created': z.strictObject({ connectionId: id, prefix: keyPrefix }),
  /** Its name, or the label that names the service. */
  'bulletins.monitoring-connection-changed': connectionFacts,
  /** It has a new key, and the previous one is still good for a while. */
  'bulletins.monitoring-connection-key-rotated': z.strictObject({ connectionId: id, prefix: keyPrefix }),
  /** The previous key was ended before its time. */
  'bulletins.monitoring-connection-previous-key-ended': connectionFacts,
  'bulletins.monitoring-connection-revoked': connectionFacts,
  /** Which components a service of the monitoring affects (ADR-0173 §7); never how it is called. One that an alert brings was decided by nobody and has no event. */
  'bulletins.monitored-service-added': serviceFacts,
  'bulletins.monitored-service-assigned': serviceFacts,
  'bulletins.monitored-service-removed': z.strictObject({ monitoredServiceId: id }),
  /** A public status page (ADR-0173 §8): that of a group, or the general one with `null`. Never its name nor its address. */
  'bulletins.status-page-turned-on': statusPageFacts,
  'bulletins.status-page-turned-off': statusPageFacts,
  'bulletins.status-page-address-changed': statusPageFacts,
  /** What changed of all of them, and whether the general one shows the components without a group from now on. */
  'bulletins.status-pages-configured': z.strictObject({ changed: z.array(z.enum(['TIME_ZONE', 'UNGROUPED', 'HISTORY'])).min(1), showsUngrouped: z.boolean() }),
} as const;

export type BulletinsEventType = keyof typeof bulletinsEventSchemas;
