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
const TASKS = 'scheduled_tasks';
const ROLLOUT_TASK = 'automations.finish-notice-rule-rollout';
/** See `FINISH_NOTICE_RULE_ROLLOUT_DELAY_MS`: frozen here with the migration. */
const ROLLOUT_DELAY_MS = 3_600_000;
type Language = 'es' | 'en';
const SUGGESTED_MOVE_NOTICE: Readonly<Record<Language, string>> = {
  es: 'Hola {{contact.firstName}}: tu consulta {{ticket.previousNumber}} ahora la atiende el equipo de {{product.name}} con el número {{ticket.number}}. Si quieres agregar algo, responde a este correo.',
  en: 'Hello {{contact.firstName}}, your request {{ticket.previousNumber}} is now handled by the {{product.name}} team as ticket {{ticket.number}}. To add anything, reply to this email.',
};
const SUGGESTED_SPLIT_NOTICE: Readonly<Record<Language, string>> = {
  es: 'Hola {{contact.firstName}}: lo que nos contaste en tu consulta {{ticket.previousNumber}} lo atiende ahora el equipo de {{product.name}} con el número {{ticket.number}}. Tu consulta {{ticket.previousNumber}} sigue abierta.',
  en: 'Hello {{contact.firstName}}, what you told us in your request {{ticket.previousNumber}} is now handled by the {{product.name}} team as ticket {{ticket.number}}. Your request {{ticket.previousNumber}} stays open.',
};
const MOVE_NOTICE = { name: 'Aviso al mover', trigger: { type: 'EVENT', event: 'TICKET_CREATED_BY_MOVE' }, conditions: { all: [], any: [] }, stopProcessing: false };
const SPLIT_NOTICE = { name: 'Aviso al dividir', trigger: { type: 'EVENT', event: 'TICKET_CREATED_BY_SPLIT_TO_PRODUCT' }, conditions: { all: [], any: [] }, stopProcessing: false };

interface ProductRow {
  _id: Binary;
  tenantId: Binary;
  replySettings?: { customerLanguage?: string } | null;
}

interface SeedRow {
  _id: Binary;
  tenantId: Binary;
  acknowledgementRuleId: Binary;
  escalationNoticeRuleId: Binary;
  seededAt: Date | null;
  moveNoticeRuleId?: Binary;
  splitNoticeRuleId?: Binary;
  productChangeSeededAt?: Date | null;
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
 * Puts the rules right after the last of `anchors` the list holds (the acknowledgement and the escalation notice), in their order, or first when it holds
 * neither, a new version of the list. A list that already holds them all is left alone, so a rerun changes nothing; one that holds only some gets them all
 * together, wherever the ones it held were.
 */
async function insertIntoOrder(db: MigrationDb, product: ProductRow, anchors: Binary[], ruleIds: Binary[]): Promise<void> {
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
    const others = order.ruleIds.filter((held) => !ours(held));
    const at = others.reduce((last, held, index) => (anchors.some((anchor) => sameId(anchor, held)) ? index + 1 : last), 0);
    const reordered = [...others.slice(0, at), ...ruleIds, ...others.slice(at)];
    const { matchedCount } = await orders.updateOne({ _id: product._id, version: order.version }, { $set: { ruleIds: reordered }, $inc: { version: 1 } });
    if (matchedCount === 1) return;
  }
}

/**
 * ADR-0095 sections 6 and 10: every product that got its pre-created notice rules (ADR-0085 §9, a finished mark in `automation_notice_rule_seeds`) also gets
 * «Aviso al mover» («Ticket creado por un movimiento → aviso al cliente») and «Aviso al dividir» («Ticket creado por una división desde otro producto → aviso
 * al cliente»), ON, with the suggested text in its customer's language, right after its escalation notice. They are plain enabled rules: the previous release
 * never records their triggers, so nothing waits for the rolling update. A new product gets them from `SeedExampleRules`, which also adds their ids to the same
 * mark; the mark outlives the rules, so a rerun adds nothing and a rule the admin deleted never comes back. The ids are written to the mark first, with no
 * `productChangeSeededAt`, so a run that dies half way leaves a mark the next run finishes with the same rules. A product without a finished mark is left to
 * the post-rollout step. No event is recorded for the rules, as for every migration.
 *
 * Forward only. Each organization of the location gets the post-rollout step (`FinishNoticeRuleRollout`) an hour later again: it seeds, from the same marks,
 * the products a process of the previous release created meanwhile.
 */
export const automationProductChangeNoticeRules: Migration = {
  id: '2026-11-14-001-automation-product-change-notice-rules',
  target: 'organization',
  async up(db: MigrationDb, context?: MigrationContext): Promise<void> {
    const seeds = db.collection<SeedRow>(SEEDS);
    const rules = db.collection(RULES);
    const ids = new UuidV7IdGenerator();
    const tenants = new Map<string, Binary>();
    for (const tenantId of context?.tenantIds ?? []) if (isUuidBinary(tenantId)) tenants.set(Buffer.from(tenantId.buffer).toString('hex'), tenantId);
    for await (const product of db.collection<ProductRow>(PRODUCTS).find({}, { projection: { _id: 1, tenantId: 1, replySettings: 1 } })) {
      tenants.set(Buffer.from(product.tenantId.buffer).toString('hex'), product.tenantId);
      await seeds.updateOne(
        { _id: product._id, seededAt: { $ne: null }, moveNoticeRuleId: { $exists: false } },
        { $set: { moveNoticeRuleId: toBinary(ids.next()), splitNoticeRuleId: toBinary(ids.next()), productChangeSeededAt: null } },
      );
      const seed = await seeds.findOne({ _id: product._id });
      if (seed === null || seed.moveNoticeRuleId === undefined || seed.splitNoticeRuleId === undefined || seed.productChangeSeededAt !== null) continue;
      const now = new Date();
      const language: Language = product.replySettings?.customerLanguage === 'en' ? 'en' : 'es';
      const written = [
        { _id: seed.moveNoticeRuleId, ...MOVE_NOTICE, enabled: true, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: SUGGESTED_MOVE_NOTICE[language] }] },
        { _id: seed.splitNoticeRuleId, ...SPLIT_NOTICE, enabled: true, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: SUGGESTED_SPLIT_NOTICE[language] }] },
      ];
      for (const { _id, ...rule } of written) {
        await rules.updateOne({ _id }, { $setOnInsert: { version: 1, tenantId: product.tenantId, productId: product._id, ...rule, createdAt: now, updatedAt: now } }, { upsert: true });
      }
      await insertIntoOrder(db, product, [seed.acknowledgementRuleId, seed.escalationNoticeRuleId], [seed.moveNoticeRuleId, seed.splitNoticeRuleId]);
      await seeds.updateOne({ _id: product._id }, { $set: { productChangeSeededAt: now } });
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
