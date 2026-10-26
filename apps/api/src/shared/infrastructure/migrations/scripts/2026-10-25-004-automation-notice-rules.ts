import { UuidV7IdGenerator } from '../../uuid-v7-id-generator.js';
import { isDuplicateKeyOn } from '../../persistence/mongo-errors.js';
import { toBinary } from '../../persistence/uuid-binary.js';
import type { Binary } from '../../persistence/uuid-binary.js';
import type { Migration, MigrationContext, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names, the rules and the suggested texts as they were when it was written, never imported from code that may change. */
const PRODUCTS = 'products';
const RULES = 'automation_rules';
const ORDERS = 'automation_rule_orders';
const SEEDS = 'automation_notice_rule_seeds';
const PENDING = 'PENDING';
const TASKS = 'scheduled_tasks';
const ROLLOUT_TASK = 'automations.finish-notice-rule-rollout';
/** See `FINISH_NOTICE_RULE_ROLLOUT_DELAY_MS`: frozen here with the migration. */
const ROLLOUT_DELAY_MS = 3_600_000;
type Language = 'es' | 'en';
const SUGGESTED_ACKNOWLEDGEMENT: Readonly<Record<Language, string>> = {
  es: 'Hola:\n\nRecibimos tu mensaje y lo registramos con el número {{ticket.number}}. Te responderemos lo antes posible.\n\nSi quieres agregar algo, responde a este correo.\n\nEquipo de {{product.name}}',
  en: 'Hello,\n\nWe received your message and logged it as ticket {{ticket.number}}. We will reply as soon as we can.\n\nTo add anything, reply to this email.\n\nThe {{product.name}} team',
};
const SUGGESTED_ESCALATION_NOTICE: Readonly<Record<Language, string>> = {
  es: 'Hola {{contact.firstName}}: tu consulta {{ticket.number}} necesita la revisión de otro equipo de {{product.name}}. Seguimos a cargo y te vamos a escribir en este mismo hilo cuando tengamos novedades. No hace falta que respondas este correo.',
  en: 'Hello {{contact.firstName}}, your request {{ticket.number}} needs a review by another {{product.name}} team. We are still in charge and will write to you in this same thread as soon as we have news. There is no need to reply to this email.',
};
const ACKNOWLEDGEMENT = {
  name: 'Acuse de recibo',
  trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
  // As the old acknowledgement: a follow-up of a closed ticket included, never a split. An imported ticket never triggers «ticket created».
  conditions: { all: [{ field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }, { field: 'ORIGIN', operator: 'IS_NOT', value: 'SPLIT' }], any: [] },
  stopProcessing: false,
};
const ESCALATION_NOTICE = {
  name: 'Aviso al derivar',
  trigger: { type: 'EVENT', event: 'ESCALATION_CREATED' },
  conditions: { all: [], any: [] },
  stopProcessing: false,
};

interface NoticeSetting {
  enabled: boolean;
  template?: string | null;
}

interface ProductRow {
  _id: Binary;
  tenantId: Binary;
  replySettings?: { customerLanguage?: string } | null;
  acknowledgement?: NoticeSetting | null;
  escalationNotice?: NoticeSetting | null;
}

interface SeedRow {
  _id: Binary;
  tenantId: Binary;
  acknowledgementRuleId: Binary;
  escalationNoticeRuleId: Binary;
  seededAt: Date | null;
}

interface OrderRow {
  _id: Binary;
  tenantId: Binary;
  version: number;
  ruleIds: Binary[];
}

/** A tenant id as the directory stores it (BSON UUID, ADR-0018); any other value is not one this migration can schedule for. */
const isUuidBinary = (value: unknown): value is Binary => typeof value === 'object' && value !== null && (value as { _bsontype?: unknown })._bsontype === 'Binary' && (value as { sub_type?: unknown }).sub_type === 4;
const sameId = (a: Binary, b: Binary): boolean => Buffer.from(a.buffer).equals(Buffer.from(b.buffer));

/**
 * On only with a template saved, as the old sender read it; never configured (`null`, off by default) or without a template: off, with the suggested text.
 * A rule that is on is written PENDING activation: `enabled: false`, which the previous release (v0.5.0) reads alone, so its processes, which still send the
 * old notice by its old handlers during the rolling update, never run the rule too; this release reads `activation: 'PENDING'` as enabled. The post-rollout
 * step makes it plain enabled.
 */
const ruleFieldsOf = (setting: NoticeSetting | null | undefined, suggested: string): { enabled: boolean; activation?: typeof PENDING; actions: unknown[] } => {
  const template = typeof setting?.template === 'string' ? setting.template : null;
  const on = setting?.enabled === true && template !== null;
  return { enabled: false, ...(on ? { activation: PENDING } : {}), actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: template ?? suggested }] };
};

/**
 * Puts the rules FIRST, in their order (the acknowledgement, then the escalation notice), before the rest of the list as it is, a new version of it (the
 * order is versioned for the reorders of the panel). A list that already holds them all is left alone, so a rerun changes nothing; one that holds only some
 * gets them all in that order, whatever the place of the ones it held.
 */
async function prependToOrder(db: MigrationDb, product: ProductRow, ruleIds: Binary[]): Promise<void> {
  const orders = db.collection<OrderRow>(ORDERS);
  const ours = (id: Binary): boolean => ruleIds.some((rule) => sameId(rule, id));
  for (;;) {
    const order = await orders.findOne({ _id: product._id });
    if (order === null) {
      try {
        await orders.insertOne({ _id: product._id, tenantId: product.tenantId, version: 1, ruleIds });
        return;
      } catch (error) {
        if (!isDuplicateKeyOn(error, '_id')) throw error;
        continue; // created meanwhile: read it again
      }
    }
    if (ruleIds.every((id) => order.ruleIds.some((held) => sameId(held, id)))) return;
    const reordered = [...ruleIds, ...order.ruleIds.filter((held) => !ours(held))];
    const { matchedCount } = await orders.updateOne({ _id: product._id, version: order.version }, { $set: { ruleIds: reordered }, $inc: { version: 1 } });
    if (matchedCount === 1) return;
  }
}

/**
 * ADR-0085 §9: every product that exists gets its acknowledgement (ADR-0050) and its escalation notice (ADR-0053) as pre-created rules, «Acuse de recibo» and
 * «Aviso al derivar», FIRST in its list (an earlier «stop» never blocks them), on or off and with the text it has configured; a product that never configured
 * one gets it off (both are off by default) with the suggested text in its customer's language. A new product gets them from the handler of its creation,
 * `SeedExampleRules`, with the same mark in `automation_notice_rule_seeds` (`_id` = the product), which outlives the rules: a product marked is never seeded
 * again, so a rerun adds nothing and a rule the admin deleted never comes back. The mark is written first, with the ids of the rules to write and no
 * `seededAt`, so a run that dies half way leaves a mark the next run finishes with the same rules. No event is recorded for the rules, as for every migration.
 *
 * Forward only: the old notices stop being scheduled in the same release; the rules that are on wait pending activation while processes of the previous
 * release may still run, and `SendSystemNotice` keeps one notice per occasion across an old notice and its rule. Each organization of the location gets the
 * post-rollout step an hour later (`FinishNoticeRuleRollout`): it activates them and seeds the products a process of the previous release created meanwhile.
 */
export const automationNoticeRules: Migration = {
  id: '2026-10-25-004-automation-notice-rules',
  target: 'organization',
  async up(db: MigrationDb, context?: MigrationContext): Promise<void> {
    const seeds = db.collection<SeedRow>(SEEDS);
    const rules = db.collection(RULES);
    const ids = new UuidV7IdGenerator();
    const projection = { _id: 1, tenantId: 1, replySettings: 1, acknowledgement: 1, escalationNotice: 1 };
    // Every organization of the location, as the directory records it: one without products yet still gets the step, which seeds a first product a
    // process of the previous release creates meanwhile. The products' organizations as well, should the directory miss one.
    const tenants = new Map<string, Binary>();
    for (const tenantId of context?.tenantIds ?? []) if (isUuidBinary(tenantId)) tenants.set(Buffer.from(tenantId.buffer).toString('hex'), tenantId);
    for await (const product of db.collection<ProductRow>(PRODUCTS).find({}, { projection })) {
      tenants.set(Buffer.from(product.tenantId.buffer).toString('hex'), product.tenantId);
      const now = new Date();
      await seeds.updateOne(
        { _id: product._id },
        { $setOnInsert: { tenantId: product.tenantId, acknowledgementRuleId: toBinary(ids.next()), escalationNoticeRuleId: toBinary(ids.next()), seededAt: null } },
        { upsert: true },
      );
      const seed = await seeds.findOne({ _id: product._id });
      if (seed === null || seed.seededAt !== null) continue;
      const language: Language = product.replySettings?.customerLanguage === 'en' ? 'en' : 'es';
      const written = [
        { _id: seed.acknowledgementRuleId, ...ACKNOWLEDGEMENT, ...ruleFieldsOf(product.acknowledgement, SUGGESTED_ACKNOWLEDGEMENT[language]) },
        { _id: seed.escalationNoticeRuleId, ...ESCALATION_NOTICE, ...ruleFieldsOf(product.escalationNotice, SUGGESTED_ESCALATION_NOTICE[language]) },
      ];
      for (const { _id, ...rule } of written) {
        await rules.updateOne({ _id }, { $setOnInsert: { version: 1, tenantId: product.tenantId, productId: product._id, ...rule, createdAt: now, updatedAt: now } }, { upsert: true });
      }
      await prependToOrder(db, product, [seed.acknowledgementRuleId, seed.escalationNoticeRuleId]);
      await seeds.updateOne({ _id: product._id }, { $set: { seededAt: now } });
    }
    for (const tenantId of tenants.values()) await scheduleRollout(db, tenantId, ids);
  },
};

/**
 * The post-rollout step of one organization (`automations.finish-notice-rule-rollout`, empty payload), due an hour from now, as the scheduler writes a task:
 * an upsert on its dedupe key, which an active task holds, never adds a second one, and a concurrent insert of the same task counts as scheduled.
 */
async function scheduleRollout(db: MigrationDb, tenantId: Binary, ids: UuidV7IdGenerator): Promise<void> {
  const now = new Date();
  const task = { _id: toBinary(ids.next()), type: ROLLOUT_TASK, payload: {}, runAt: new Date(now.getTime() + ROLLOUT_DELAY_MS), status: 'PENDING', attempts: 0, claimedBy: null, leaseUntil: null, lastError: null, createdAt: now, finishedAt: null };
  try {
    await db.collection(TASKS).updateOne({ tenantId, dedupeKey: ROLLOUT_TASK }, { $setOnInsert: task }, { upsert: true });
  } catch (error) {
    // The scheduler's partial unique index: a concurrent insert of the same step. A duplicate on any other index is a fault.
    if (!isDuplicateKeyOn(error, 'tenantId', 'dedupeKey')) throw error;
  }
}
