import { describe, expect, it } from 'vitest';
import type { TicketActivityEntry } from '@tasuke/sdk';
import en from '../../../i18n/locales/en.json';
import es from '../../../i18n/locales/es.json';
import { i18n, setLocale } from '../../test-support/setup';
import { createLookup } from '../directory';
import { ACTIVITY_TYPES, DEFAULT_ACTIVITY_VIEW, activityViewKey, describeFact, mergeTimeline, readActivityView, storeActivityView } from '../ticket-activity';
import type { ActivityContext } from '../ticket-activity';

const lookup = createLookup({
  defaultNewStatusId: 's-new',
  statuses: [
    { id: 's-new', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null },
    { id: 's-prog', name: 'En progreso', category: 'OPEN', archived: false, syncRole: null },
  ],
  topics: [{ id: 't1', name: 'Acceso', archived: false, productId: 'p', parentTopicId: null, depth: 1 }],
  teams: [
    { id: 'help', name: 'Mesa de ayuda', level: 1, helpDesk: true, memberIds: ['a1'], productId: 'p' },
    { id: 'tech', name: 'Tecnología', level: 2, helpDesk: false, memberIds: ['a2'], productId: 'p' },
  ],
  agents: [
    { id: 'a1', displayName: 'Samuel', active: true },
    { id: 'a2', displayName: 'Bruno', active: true },
  ],
  companies: [{ id: 'c1', name: 'Acme', domains: [] }],
  tags: [
    { id: 'tg1', productId: 'p', name: 'Riesgo de churn', color: 'red', archived: false },
    { id: 'tg2', productId: 'p', name: 'Migración', color: null, archived: true },
  ],
});
const products: Record<string, string> = { p: 'Portal de obras' };
const context: ActivityContext = { lookup, contactId: 'ct1', contactName: 'Jane Customer', productName: (id) => products[id], t: (key, params) => i18n.global.t(key, params ?? {}) };
const at = '2026-10-18T16:40:00.000Z';
const by = { type: 'AGENT' as const, id: 'a1' };
const entry = (fact: Record<string, unknown>, actor: TicketActivityEntry['actor'] = by): TicketActivityEntry => ({ id: 'e1', occurredAt: at, actor, ...fact }) as TicketActivityEntry;
const text = (message: { key: string; params: Record<string, string> }): string => i18n.global.t(message.key, message.params);

describe('the line and the detail of each fact (ADR-0067 §2)', () => {
  it.each<[string, Record<string, unknown>, string, string]>([
    ['an opened ticket', { type: 'TICKET_OPENED', source: 'EMAIL', contactId: 'ct1', originKind: null, originTicketId: null }, 'Samuel abrió el ticket', 'Canal: correo. Contacto: Jane Customer.'],
    ['an internal request (ADR-0110 §2)', { type: 'TICKET_OPENED', source: 'INTERNAL', contactId: 'ct1', originKind: null, originTicketId: null }, 'Samuel abrió el ticket', 'Canal: solicitud interna. Contacto: Jane Customer.'],
    ['a split', { type: 'TICKET_SPLIT', newTicketId: 'tk9', messageId: 'm1' }, 'Samuel separó un mensaje en un ticket nuevo', 'El mensaje pasó a ser el primero de un ticket nuevo.'],
    ['a status change', { type: 'STATUS_CHANGED', fromStatusId: 's-new', toStatusId: 's-prog', fromCategory: 'NEW', toCategory: 'OPEN' }, 'Samuel cambió el estado a En progreso', 'Nuevo (Nuevo) → En progreso (Abierto)'],
    ['an assignment', { type: 'TICKET_ASSIGNED', fromAgentId: null, toAgentId: 'a2' }, 'Samuel asignó el ticket a Bruno', 'Sin asignar → Bruno'],
    ['an unassignment', { type: 'TICKET_UNASSIGNED', fromAgentId: 'a2' }, 'Samuel quitó la asignación del ticket', 'Bruno → Sin asignar'],
    ['a priority change', { type: 'PRIORITY_CHANGED', from: 'NORMAL', to: 'URGENT' }, 'Samuel cambió la prioridad a Urgente', 'Normal → Urgente'],
    // ADR-0142 §6: the pass to the current workflow version tells the versions, never who asked for it.
    ['a pass to another workflow version', { type: 'WORKFLOW_VERSION_CHANGED', fromVersion: 2, toVersion: 5 }, 'El flujo del ticket pasó de la versión 2 a la 5', 'Versión del flujo: 2 → 5.'],
    ['a company change', { type: 'COMPANY_CHANGED', fromCompanyId: null, toCompanyId: 'c1' }, 'Samuel cambió la empresa', 'Sin empresa → Acme'],
    ['a topic change', { type: 'TOPIC_CHANGED', fromTopicId: null, toTopicId: 't1' }, 'Samuel cambió el tema a Acceso', 'Sin tema → Acceso'],
    // ADR-0091 §7: the history keeps ids; the line names each tag by its current name, an archived one marked, one the catalog does not know as a dash.
    ['a tags change', { type: 'TAGS_CHANGED', addedTagIds: ['tg1', 'gone'], removedTagIds: ['tg2'] }, 'Samuel cambió las etiquetas', 'Agregadas: Riesgo de churn, —. Quitadas: Migración (archivada).'],
    ['a tags change that only adds', { type: 'TAGS_CHANGED', addedTagIds: ['tg1'], removedTagIds: [] }, 'Samuel cambió las etiquetas', 'Agregadas: Riesgo de churn. Quitadas: ninguna.'],
    ['a discard', { type: 'TICKET_DISCARDED', reason: 'SPAM', previousStatusId: 's-new' }, 'Samuel descartó el ticket', 'Motivo: Spam.'],
    ['a restore', { type: 'TICKET_RESTORED', statusId: 's-prog' }, 'Samuel restauró el ticket', 'Volvió al estado En progreso.'],
    ['a triage', { type: 'TICKET_TRIAGED', productId: 'p', ownerTeamId: 'help', statusId: 's-new' }, 'Samuel sacó el ticket de triage', 'Quedó en Portal de obras, en Mesa de ayuda, en el estado Nuevo.'],
    ['an escalation', { type: 'ESCALATION_OPENED', escalationId: 'x1', teamId: 'tech' }, 'Samuel derivó el ticket a Tecnología', 'Equipo: Tecnología.'],
    ['a taken escalation', { type: 'ESCALATION_TAKEN', escalationId: 'x1', teamId: 'tech', agentId: 'a2' }, 'Samuel tomó la derivación a Tecnología', 'Equipo: Tecnología. Agente: Bruno.'],
    ['an assigned escalation', { type: 'ESCALATION_ASSIGNED', escalationId: 'x1', teamId: 'tech', agentId: 'a2', previousAgentId: null }, 'Samuel asignó a Bruno la derivación a Tecnología', 'Equipo: Tecnología. Sin asignar → Bruno'],
    ['a reassigned escalation', { type: 'ESCALATION_ASSIGNED', escalationId: 'x1', teamId: 'tech', agentId: 'a1', previousAgentId: 'a2' }, 'Samuel asignó a Samuel la derivación a Tecnología', 'Equipo: Tecnología. Bruno → Samuel'],
    ['an escalation released by an agent', { type: 'ESCALATION_RELEASED', escalationId: 'x1', teamId: 'tech', agentId: 'a2', releasedBy: 'a1' }, 'Samuel soltó la derivación a Tecnología', 'Equipo: Tecnología. La tenía: Bruno.'],
    ['a redirect', { type: 'ESCALATION_REDIRECTED', escalationId: 'x1', teamId: 'tech', fromTeamId: 'help' }, 'Samuel redirigió la derivación a Tecnología', 'Mesa de ayuda → Tecnología'],
    ['a link', { type: 'TICKET_LINKED', escalationId: 'x1', teamId: 'tech' }, 'Samuel vinculó el ticket a la derivación a Tecnología', 'Equipo actual: Tecnología.'],
    ['an unlink', { type: 'TICKET_UNLINKED', escalationId: 'x1', teamId: 'tech' }, 'Samuel desvinculó el ticket de la derivación a Tecnología', 'Equipo actual: Tecnología.'],
    ['a relation', { type: 'TICKET_RELATED', relatedTicketId: 'tk7' }, 'Samuel relacionó el ticket con otro ticket', 'Los dos tickets quedaron relacionados: una respuesta común desde uno llega al otro.'],
    ['an unrelation', { type: 'TICKET_UNRELATED', relatedTicketId: 'tk7' }, 'Samuel quitó la relación con otro ticket', 'Los tickets ya no están relacionados. Las derivaciones a las que se vinculó no cambian.'],
    // ADR-0173 §5: the fact names the bulletin by id only, as the relation names the other ticket.
    ['a link with a bulletin', { type: 'BULLETIN_LINKED', bulletinId: 'b1' }, 'Samuel vinculó el ticket a un comunicado', 'El ticket cuenta entre los vinculados a ese comunicado. El cliente no recibe nada por el vínculo.'],
    ['an unlink from a bulletin', { type: 'BULLETIN_UNLINKED', bulletinId: 'b1' }, 'Samuel quitó el vínculo con un comunicado', 'El ticket ya no cuenta entre los vinculados a ese comunicado.'],
  ])('%s', (_, fact, line, detail) => {
    const described = describeFact(entry(fact), context);
    expect(text(described.summary)).toBe(line);
    expect(text(described.detail)).toBe(detail);
  });

  // ADR-0118 §3: each field by its label in the catalog (its key when the panel does not know it), with the value before and after.
  it('tells a change of custom fields by their labels and values: an option by its label, a checkbox as yes or no, an empty side as empty', () => {
    const labels: Record<string, string> = { f1: 'Obra', f2: 'Plataforma', f3: 'Urgente' };
    const withLabels: ActivityContext = { ...context, customFieldLabel: (id) => labels[id] };
    const fact = entry({
      type: 'CUSTOM_FIELDS_CHANGED',
      changes: [
        { fieldId: 'f1', key: 'projectId', from: null, to: { value: 'Las Condes' } },
        { fieldId: 'f2', key: 'platform', from: { value: 'web', label: 'Web' }, to: { value: 'app', label: 'App móvil' } },
        { fieldId: 'f3', key: 'urgent', from: { value: true }, to: null },
        { fieldId: 'f9', key: 'legacy', from: { value: 3 }, to: { value: 4 } },
      ],
    });
    const described = describeFact(fact, withLabels);
    expect(text(described.summary)).toBe('Samuel cambió campos del ticket: Obra, Plataforma, Urgente, legacy');
    expect(text(described.detail)).toBe('Obra: vacío → Las Condes; Plataforma: Web → App móvil; Urgente: Sí → vacío; legacy: 3 → 4');
    expect(text(describeFact(fact, context).summary)).toBe('Samuel cambió campos del ticket: projectId, platform, urgent, legacy');
  });

  it('tells a change of a MULTI_SELECT by the labels of its options, in their order (ADR-0118 Q8)', () => {
    const fact = entry({ type: 'CUSTOM_FIELDS_CHANGED', changes: [{ fieldId: 'f5', key: 'modules', from: { value: ['planos'], label: ['Planos'] }, to: { value: ['costos', 'planos'], label: ['Costos', 'Planos'] } }] });
    expect(text(describeFact(fact, { ...context, customFieldLabel: () => 'Módulos' }).detail)).toBe('Módulos: Planos → Costos, Planos');
  });

  // ADR-0143 §4: the files of a FILE field are told by their names, from the agent view; never an id.
  describe('a change of a FILE field (ADR-0143 §4)', () => {
    const names: Record<string, string> = { a1: 'factura.pdf', a2: 'plano.pdf', a3: 'foto.png' };
    const files: ActivityContext = { ...context, customFieldLabel: (id) => ({ f1: 'Factura', f2: 'Planos afectados' })[id], fileNamesOf: (fieldId) => (fieldId === 'f1' || fieldId === 'f2' ? (id) => names[id] : undefined) };
    const change = (fieldId: string, key: string, from: string[] | null, to: string[] | null) => entry({ type: 'CUSTOM_FIELDS_CHANGED', changes: [{ fieldId, key, from: from === null ? null : { value: from }, to: to === null ? null : { value: to } }] }, { type: 'CONTACT', id: 'ct2' });

    it('says the files added and removed with their names, by the actor', () => {
      expect(text(describeFact(change('f1', 'invoice', null, ['a1']), files).detail)).toBe('El cliente agregó factura.pdf a Factura');
      expect(text(describeFact(change('f2', 'plans', ['a2', 'a3'], ['a3']), files).detail)).toBe('El cliente quitó plano.pdf de Planos afectados');
      expect(text(describeFact(change('f2', 'plans', ['a2'], ['a3']), files).detail)).toBe('El cliente agregó foto.png a Planos afectados; El cliente quitó plano.pdf de Planos afectados');
    });

    // ADR-0145 §7: whoever has the e-mail may have used the link, so the line says where the change came from.
    it('says when the fields were completed from the link of an e-mail', () => {
      const changed = { type: 'CUSTOM_FIELDS_CHANGED', changes: [{ fieldId: 'f1', key: 'invoice', from: null, to: { value: ['a1'] } }] };
      const fact = entry({ ...changed, origin: 'FIELD_REQUEST' }, { type: 'CONTACT', id: 'ct2' });
      expect(text(describeFact(fact, files).summary)).toBe('El cliente completó campos desde el enlace del correo: Factura');
      expect(text(describeFact(fact, files).detail)).toBe('El cliente agregó factura.pdf a Factura');
      expect(text(describeFact(entry(changed, { type: 'CONTACT', id: 'ct2' }), files).summary)).toBe('El cliente cambió campos del ticket: Factura');
    });

    // ADR-0163 §8: the link also replaces what it answered and adds files, and the history tells one from the other.
    describe('through the link of an e-mail', () => {
      const labels: ActivityContext = { ...files, customFieldLabel: (id) => ({ f1: 'Factura', f2: 'Planos afectados', f4: 'Monto', f5: 'Módulos' })[id] };
      const completed = { fieldId: 'f4', key: 'amount', from: null, to: { value: 5 } };
      const replaced = { fieldId: 'f4', key: 'amount', from: { value: 5 }, to: { value: 7 } };
      const list = { fieldId: 'f5', key: 'modules', from: { value: ['a'], label: ['A'] }, to: { value: ['a', 'b'], label: ['A', 'B'] } };
      const of = (fieldId: string, from: string[], to: string[]) => ({ fieldId, key: 'plans', from: { value: from }, to: { value: to } });
      const summary = (...changes: unknown[]) => text(describeFact(entry({ type: 'CUSTOM_FIELDS_CHANGED', origin: 'FIELD_REQUEST', changes }, { type: 'CONTACT', id: 'ct2' }), labels).summary);

      it.each<[string, unknown, string]>([
        ['another answer', replaced, 'El cliente reemplazó campos desde el enlace del correo: Monto'],
        ['another list of options, even with the ones it had', list, 'El cliente reemplazó campos desde el enlace del correo: Módulos'],
        ['other files in the place of the ones there', of('f2', ['a2'], ['a3']), 'El cliente reemplazó campos desde el enlace del correo: Planos afectados'],
        ['more files', of('f2', ['a2'], ['a2', 'a3']), 'El cliente agregó archivos desde el enlace del correo: Planos afectados'],
        ['files in a field left without them', of('f1', [], ['a1']), 'El cliente completó campos desde el enlace del correo: Factura'],
      ])('says %s as what it is', (_, changed, said) => {
        expect(summary(changed)).toBe(said);
      });

      it('says each part when one send did several', () => {
        expect(summary(completed, of('f2', ['a2'], ['a2', 'a3']), of('f1', ['a1'], ['a3']), list)).toBe('El cliente respondió desde el enlace del correo. Completó: Monto. Reemplazó: Factura, Módulos. Agregó archivos: Planos afectados.');
        expect(summary(completed, list)).toBe('El cliente respondió desde el enlace del correo. Completó: Monto. Reemplazó: Módulos.');
      });

      it('knows the files of a field the catalog no longer has', () => {
        const [one, two] = ['7c1f3a52-9d4e-4b6a-8e21-5f0a9b3c7d10', '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed'];
        expect(summary({ ...of('fx', [one], [one, two]), key: 'old' })).toBe('El cliente agregó archivos desde el enlace del correo: old');
      });
    });

    it('falls back to how many files when a name is unknown or expired, and never shows an id', () => {
      const unknown = describeFact(change('f2', 'plans', ['zz1'], ['zz1', 'zz2', 'a1']), files);
      expect(text(unknown.detail)).toBe('El cliente agregó 2 archivos a Planos afectados');
      expect(text(describeFact(change('f1', 'invoice', ['a1'], null), { ...files, fileNamesOf: () => () => undefined }).detail)).toBe('El cliente quitó 1 archivo de Factura');
      expect(text(describeFact(change('f1', 'invoice', null, ['zz9']), files).detail)).not.toContain('zz9');
    });

    it('keeps telling the other fields by their values, and a list that only changed order as a count', () => {
      const mixed = entry({ type: 'CUSTOM_FIELDS_CHANGED', changes: [{ fieldId: 'f3', key: 'platform', from: { value: 'web', label: 'Web' }, to: { value: 'app', label: 'App móvil' } }, { fieldId: 'f2', key: 'plans', from: { value: ['a2', 'a3'] }, to: { value: ['a3', 'a2'] } }] });
      expect(text(describeFact(mixed, { ...files, customFieldLabel: (id) => ({ f2: 'Planos afectados', f3: 'Plataforma' })[id] }).detail)).toBe('Plataforma: Web → App móvil; Planos afectados: 2 archivos → 2 archivos');
    });
  });

  describe('a change of a field the catalog does not know (ADR-0143 §4)', () => {
    const uuid = '7c1f3a52-9d4e-4b6a-8e21-5f0a9b3c7d10';
    const unknown = (from: unknown, to: unknown) => entry({ type: 'CUSTOM_FIELDS_CHANGED', changes: [{ fieldId: 'fx', key: 'plans', from, to }] });

    it('tells a list of attachment ids as a count, never the ids', () => {
      const described = text(describeFact(unknown(null, { value: [uuid] }), context).detail);
      expect(described).not.toContain(uuid);
      expect(described).toBe('plans: vacío → 1 archivo');
      expect(text(describeFact(unknown({ value: [uuid] }, { value: [uuid, '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed'] }), context).detail)).toBe('plans: 1 archivo → 2 archivos');
    });

    it('uses the label saved with a value, even when its option values are UUIDs (an archived SELECT is not a FILE)', () => {
      expect(text(describeFact(unknown({ value: [uuid], label: ['Plan Oro'] }, { value: [uuid, '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed'], label: ['Plan Oro', 'Plan Plata'] }), context).detail)).toBe('plans: Plan Oro → Plan Oro, Plan Plata');
    });

    it('keeps the other lists and values as they were', () => {
      expect(text(describeFact(unknown({ value: ['planos'] }, { value: ['costos', 'planos'] }), context).detail)).toBe('plans: planos → costos, planos');
      expect(text(describeFact(unknown({ value: [] }, { value: 'x' }), context).detail)).toBe('plans:  → x');
    });
  });

  it('tells a satisfaction rating by the label of its scale: a thumbs-down is «Mal», never «0» (ADR-0086 §5)', () => {
    const rated = (scale: string, rating: number) =>
      text(describeFact(entry({ type: 'SATISFACTION_RATED', surveyId: 's1', resolutionCycle: 1, rating, scale, reasonTexts: [], comment: null }), context).detail);
    expect(rated('THUMBS', 0)).toContain('Calificación: Mal.');
    expect(rated('THUMBS', 1)).toContain('Calificación: Bien.');
    expect(rated('ONE_TO_FIVE', 2)).toContain('Calificación: 2.');
  });

  it('names who acted: an agent by name, the customer of the ticket by name, anyone else by what they are', () => {
    const opened = { type: 'TICKET_OPENED', source: 'WEB', contactId: 'ct1', originKind: null, originTicketId: null };
    expect(text(describeFact(entry(opened, { type: 'CONTACT', id: 'ct1' }), context).summary)).toBe('Jane Customer abrió el ticket');
    expect(text(describeFact(entry(opened, { type: 'CONTACT', id: 'ct2' }), context).summary)).toBe('El cliente abrió el ticket');
    expect(text(describeFact(entry(opened, { type: 'AGENT', id: 'gone' }), context).summary)).toBe('Un agente abrió el ticket');
    expect(text(describeFact(entry(opened, { type: 'SERVICE', id: 'k1' }), context).summary)).toBe('Una integración abrió el ticket');
    expect(text(describeFact(entry({ type: 'TICKET_RESTORED', statusId: 's-new' }, { type: 'SYSTEM', id: null }), context).summary)).toBe('El sistema restauró el ticket');
  });

  // ADR-0085 §5: «Automatización: <nombre de la regla>». The fact names the rule by id; the name is the panel's to resolve, and a rule it does not know is said by kind.
  // A rule deleted before tombstones existed (ADR-0085 §5) resolves to nothing: the line says «an automation» in each language, never the rule id.
  it('says a rule deleted without a trace is an automation, in Spanish and English, and never shows its id', () => {
    const changed = { type: 'PRIORITY_CHANGED', from: 'NORMAL', to: 'URGENT' };
    const gone = { type: 'AUTOMATION' as const, id: 'rule-hard-deleted' };
    const withRules: ActivityContext = { ...context, automationRuleName: (id) => (id === 'r1' ? 'Subir urgentes' : undefined) };
    const summary = text(describeFact(entry(changed, gone), withRules).summary);
    expect(summary).toBe(`${es.tickets.activity.actor.AUTOMATION} cambió la prioridad a Urgente`);
    expect(summary).not.toContain('rule-hard-deleted');
    setLocale('en');
    expect(text(describeFact(entry(changed, gone), withRules).summary)).toBe(`${en.tickets.activity.actor.AUTOMATION} changed the priority to Urgent`);
    setLocale('es');
  });

  // ADR-0126 §3: a change Linear made (an automation of Linear, or the note of a change Tasuke refused) is said as «Linear», never by the connection id.
  it('names a change of an integration as Linear, in Spanish and English, and never shows the connection id', () => {
    const changed = { type: 'STATUS_CHANGED', fromStatusId: 's-new', toStatusId: 's-prog', fromCategory: 'NEW', toCategory: 'OPEN' };
    const linear = { type: 'INTEGRATION' as const, id: 'connection-1' };
    const summary = text(describeFact(entry(changed, linear), context).summary);
    expect(summary).toBe('Linear cambió el estado a En progreso');
    expect(summary).not.toContain('connection-1');
    setLocale('en');
    expect(text(describeFact(entry(changed, linear), context).summary).startsWith('Linear ')).toBe(true);
    setLocale('es');
  });

  it('names an automation by its rule, and by what it is when the panel does not know the rule', () => {
    const changed = { type: 'PRIORITY_CHANGED', from: 'NORMAL', to: 'URGENT' };
    const automation = { type: 'AUTOMATION' as const, id: 'r1' };
    const withRules: ActivityContext = { ...context, automationRuleName: (id) => (id === 'r1' ? 'Subir urgentes' : undefined) };
    expect(text(describeFact(entry(changed, automation), withRules).summary)).toBe('Automatización: Subir urgentes cambió la prioridad a Urgente');
    expect(text(describeFact(entry(changed, { type: 'AUTOMATION', id: 'r2' }), withRules).summary)).toBe('Una automatización cambió la prioridad a Urgente');
    expect(text(describeFact(entry(changed, automation), context).summary)).toBe('Una automatización cambió la prioridad a Urgente');
    setLocale('en');
    expect(text(describeFact(entry(changed, automation), withRules).summary)).toBe('Automation: Subir urgentes changed the priority to Urgent');
    setLocale('es');
  });

  it.each<[number, string]>([
    [45, 'Reloj: resolución. Meta: 45 min.'],
    [120, 'Reloj: resolución. Meta: 2 h.'],
    [1620, 'Reloj: resolución. Meta: 27 h.'],
    [90, 'Reloj: resolución. Meta: 1 h 30 min.'],
  ])('tells the target of a clock of %i business minutes in hours and minutes', (targetMinutes, detail) => {
    for (const type of ['SLA_AT_RISK', 'SLA_BREACHED']) expect(text(describeFact(entry({ type, clock: 'RESOLUTION', targetMinutes }, { type: 'SYSTEM', id: null }), context).detail)).toBe(detail);
  });

  it('never names a product it does not know by its id when the ticket leaves triage', () => {
    const detail = text(describeFact(entry({ type: 'TICKET_TRIAGED', productId: 'elsewhere', ownerTeamId: 'help', statusId: 's-new' }), context).detail);
    expect(detail).toBe('Quedó en —, en Mesa de ayuda, en el estado Nuevo.');
  });

  it('never names a team it does not know by its id', () => {
    const line = text(describeFact(entry({ type: 'TICKET_LINKED', escalationId: 'x1', teamId: 'elsewhere' }), context).summary);
    expect(line).toBe('Samuel vinculó el ticket a la derivación a otro equipo');
    expect(line).not.toContain('elsewhere');
  });

  it('says what the system sent and what happened to a clock or a reply, never a text or an address', () => {
    const system = { type: 'SYSTEM' as const, id: null };
    expect(text(describeFact(entry({ type: 'ACKNOWLEDGEMENT_SENT' }, system), context).summary)).toBe('Se envió al cliente el acuse de recibo');
    expect(text(describeFact(entry({ type: 'ESCALATION_NOTICE_SENT' }, system), context).summary)).toBe('Se envió al cliente el aviso de derivación');
    // ADR-0085 §3: the notice of a rule, by the rule's name when the panel knows it.
    const withRules: ActivityContext = { ...context, automationRuleName: (id) => (id === 'r1' ? 'Acuse por regla' : undefined) };
    const ruled = describeFact(entry({ type: 'AUTOMATION_NOTICE_SENT', ruleId: 'r1' }, system), withRules);
    expect(text(ruled.summary)).toBe('Se envió al cliente el aviso de una automatización');
    expect(text(ruled.detail)).toBe('Regla: Acuse por regla. El historial no guarda el texto enviado ni la dirección.');
    expect(text(describeFact(entry({ type: 'AUTOMATION_NOTICE_SENT', ruleId: 'r9' }, system), context).detail)).toBe('Regla: Una automatización. El historial no guarda el texto enviado ni la dirección.');
    expect(text(describeFact(entry({ type: 'SLA_AT_RISK', clock: 'FIRST_RESPONSE' }, system), context).summary)).toBe('El SLA de primera respuesta está en riesgo');
    expect(text(describeFact(entry({ type: 'SLA_BREACHED', clock: 'RESOLUTION' }, system), context).summary)).toBe('Venció el SLA de resolución');
    const bounced = describeFact(entry({ type: 'REPLY_BOUNCED', messageId: 'm3', reason: 'UNKNOWN_RECIPIENT' }, system), context);
    expect(text(describeFact(entry({ type: 'SLA_AT_RISK', clock: 'FIRST_RESPONSE', targetMinutes: null }, system), context).detail)).toBe('Reloj: primera respuesta.');
    expect(text(bounced.summary)).toBe('Rebotó una respuesta al cliente');
    expect(text(bounced.detail)).toMatch(/^Motivo: .+\.$/);
  });

  it('tells the «no es soporte» notice and the release of an escalation whose agent was deactivated, by ids only (ADR-0035, ADR-0065)', () => {
    const system = { type: 'SYSTEM' as const, id: null };
    expect(text(describeFact(entry({ type: 'NOT_SUPPORT_NOTICE_SENT' }, system), context).summary)).toBe('Se envió al cliente el aviso «no es soporte»');
    const released = describeFact(entry({ type: 'ESCALATION_RELEASED', escalationId: 'x1', teamId: 'tech', agentId: 'a2' }, system), context);
    expect(text(released.summary)).toBe('La derivación a Tecnología volvió a la cola del equipo (agente desactivado)');
    expect(text(released.detail)).toBe('Equipo: Tecnología. Agente desactivado: Bruno.');
    expect(released.links).toEqual([{ key: 'tickets.activity.link.escalation', to: '/escalations/x1' }]);
  });

  it('links an escalation fact to its escalation, and a split, a born or a related ticket to the other ticket', () => {
    expect(describeFact(entry({ type: 'TICKET_LINKED', escalationId: 'x1', teamId: 'tech' }), context).links).toEqual([{ key: 'tickets.activity.link.escalation', to: '/escalations/x1' }]);
    expect(describeFact(entry({ type: 'TICKET_SPLIT', newTicketId: 'tk9', messageId: 'm1' }), context).links).toEqual([{ key: 'tickets.activity.link.newTicket', to: '/inbox/tk9' }]);
    expect(describeFact(entry({ type: 'TICKET_OPENED', source: 'WEB', contactId: 'ct1', originKind: 'SPLIT', originTicketId: 'tk1' }), context).links).toEqual([{ key: 'tickets.activity.link.SPLIT', to: '/inbox/tk1' }]);
    expect(describeFact(entry({ type: 'TICKET_RELATED', relatedTicketId: 'tk7' }), context).links).toEqual([{ key: 'tickets.activity.link.relatedTicket', to: '/inbox/tk7' }]);
    expect(describeFact(entry({ type: 'TICKET_UNRELATED', relatedTicketId: 'tk7' }), context).links).toEqual([{ key: 'tickets.activity.link.relatedTicket', to: '/inbox/tk7' }]);
    for (const type of ['BULLETIN_LINKED', 'BULLETIN_UNLINKED']) expect(describeFact(entry({ type, bulletinId: 'b1' }), context).links).toEqual([{ key: 'tickets.activity.link.bulletin', to: '/shirase/bulletins/b1' }]);
    expect(describeFact(entry({ type: 'PRIORITY_CHANGED', from: 'LOW', to: 'HIGH' }), context).links).toEqual([]);
  });

  it('tells a fact of a type it does not know yet as a change, instead of failing (the API only grows)', () => {
    const described = describeFact(entry({ type: 'SOMETHING_NEW' }), context);
    expect(text(described.summary)).toBe('Samuel registró un cambio');
    expect(described.links).toEqual([]);
  });

  // ADR-0078 §2: «Importado desde Zendesk #12345», by the system that imported it.
  it('tells an imported ticket by the help desk it came from and its number there', () => {
    const described = describeFact(entry({ type: 'TICKET_IMPORTED', importedFrom: 'ZENDESK', externalNumber: '12345' }, { type: 'SYSTEM', id: null }), context);
    expect(text(described.summary)).toBe('Importado desde Zendesk #12345');
    expect(text(described.detail)).toBe('El ticket se trajo con su historial desde Zendesk, donde era el #12345.');
    expect(described.links).toEqual([]);
    setLocale('en');
    try {
      expect(text(described.summary)).toBe('Imported from Zendesk #12345');
    } finally {
      setLocale('es');
    }
  });

  // ADR-0141 §7: the change of the copy by its counts, never the addresses; one line per count that is not zero, in the singular for one.
  it('tells a change of the copy by how many people were added and removed, in the singular for one', () => {
    const lines = (fact: Record<string, unknown>): string[] => {
      const described = describeFact(entry({ type: 'PARTICIPANTS_CHANGED', ...fact }), context);
      return [text(described.summary), ...(described.lines ?? []).map(text)];
    };
    expect(lines({ addedCount: 2, removedCount: 0 })).toEqual(['Samuel agregó 2 personas a la copia']);
    expect(lines({ addedCount: 1, removedCount: 0 })).toEqual(['Samuel agregó 1 persona a la copia']);
    expect(lines({ addedCount: 0, removedCount: 3 })).toEqual(['Samuel quitó 3 personas de la copia']);
    expect(lines({ addedCount: 0, removedCount: 1 })).toEqual(['Samuel quitó 1 persona de la copia']);
    expect(lines({ addedCount: 2, removedCount: 1 })).toEqual(['Samuel agregó 2 personas a la copia', 'Samuel quitó 1 persona de la copia']);
    setLocale('en');
    try {
      expect(lines({ addedCount: 2, removedCount: 1 })).toEqual(['Samuel added 2 people to the copy', 'Samuel removed 1 person from the copy']);
      expect(lines({ addedCount: 1, removedCount: 0 })).toEqual(['Samuel added 1 person to the copy']);
    } finally {
      setLocale('es');
    }
  });

  // ADR-0157 §6: an MCP client obtained a file; the line names the agent and the file, the «vía {cliente}» mark is the component's (ADR-0156 §11).
  it('tells the file an agent obtained by its name, in the two languages', () => {
    const obtained = entry({ type: 'ATTACHMENT_OBTAINED', attachmentId: 'f1', fileName: 'crash-log.txt' }, { type: 'AGENT', id: 'a1', viaMcpClient: 'claude' });
    expect(text(describeFact(obtained, context).summary)).toBe('Samuel obtuvo el adjunto «crash-log.txt»');
    expect(text(describeFact(obtained, context).detail)).toContain('crash-log.txt');
    setLocale('en');
    try {
      expect(text(describeFact(obtained, context).summary)).toBe('Samuel obtained the attachment "crash-log.txt"');
    } finally {
      setLocale('es');
    }
  });

  // ADR-0072 §9: how many files the retention deleted, by the system; never their names.
  it('tells the files the retention policy deleted by their count, in the singular for one', () => {
    const system = { type: 'SYSTEM' as const, id: null };
    expect(text(describeFact(entry({ type: 'ATTACHMENTS_EXPIRED', count: 3 }, system), context).summary)).toBe('Expiraron 3 adjuntos según la política de retención');
    expect(text(describeFact(entry({ type: 'ATTACHMENTS_EXPIRED', count: 1 }, system), context).summary)).toBe('Expiró 1 adjunto según la política de retención');
    setLocale('en');
    try {
      expect(text(describeFact(entry({ type: 'ATTACHMENTS_EXPIRED', count: 3 }, system), context).summary)).toBe('3 attachments expired under the retention policy');
      expect(text(describeFact(entry({ type: 'ATTACHMENTS_EXPIRED', count: 1 }, system), context).summary)).toBe('1 attachment expired under the retention policy');
    } finally {
      setLocale('es');
    }
  });

  // ADR-0110 §3: «resuelto con solicitudes abiertas», by how many, never by the other tickets' content.
  it('tells a status change that resolved the ticket with open requests, by their count, in the singular for one', () => {
    const solved = { type: 'STATUS_CHANGED', fromStatusId: 's-prog', toStatusId: 's-new', fromCategory: 'OPEN', toCategory: 'SOLVED' };
    const two = describeFact(entry({ ...solved, openDependencyTicketIds: ['tk1', 'tk2'] }), context);
    expect(text(two.summary)).toBe('Samuel cambió el estado a Nuevo con solicitudes abiertas');
    expect(text(two.detail)).toBe('En progreso (Abierto) → Nuevo (Resuelto). Quedaban 2 solicitudes abiertas a otros productos.');
    expect(text(describeFact(entry({ ...solved, openDependencyTicketIds: ['tk1'] }), context).detail)).toBe('En progreso (Abierto) → Nuevo (Resuelto). Quedaba 1 solicitud abierta a otro producto.');
    expect(text(describeFact(entry(solved), context).summary)).toBe('Samuel cambió el estado a Nuevo');
    setLocale('en');
    try {
      expect(text(describeFact(entry({ ...solved, openDependencyTicketIds: ['tk1', 'tk2'] }), context).summary)).toBe('Samuel changed the status to Nuevo with open requests');
      expect(text(describeFact(entry({ ...solved, openDependencyTicketIds: ['tk1'] }), context).detail)).toBe('En progreso (Open) → Nuevo (Solved). 1 request to another product was still open.');
    } finally {
      setLocale('es');
    }
  });

  // ADR-0095 §5, §8: «Movido a XYZ-12» on the origin and «Movido desde ABC-77» on the new ticket, by the number the page names and the product's name when known.
  it('tells a move on each ticket by the number and product of the other ticket, linking to it', () => {
    const withNumbers: ActivityContext = { ...context, ticketNumber: (id) => ({ tk7: 'XYZ-12', tk3: 'ABC-77' })[id] };
    const to = describeFact(entry({ type: 'TICKET_MOVED_TO_PRODUCT', toTicketId: 'tk7', toProductId: 'p' }), withNumbers);
    expect([text(to.summary), text(to.detail)]).toEqual(['Samuel movió el ticket a Portal de obras', 'Movido a XYZ-12. Este ticket quedó descartado y la conversación sigue en el ticket nuevo.']);
    expect(to.links).toEqual([{ key: 'tickets.activity.link.newTicket', to: '/inbox/tk7' }]);
    const from = describeFact(entry({ type: 'TICKET_MOVED_FROM_PRODUCT', fromTicketId: 'tk3', fromProductId: 'other' }), withNumbers);
    expect([text(from.summary), text(from.detail)]).toEqual(['Samuel movió el ticket desde otro producto', 'Movido desde ABC-77.']);
    expect(from.links).toEqual([{ key: 'tickets.activity.link.MOVE', to: '/inbox/tk3' }]);
    // Without the numbers of the page, the other ticket is said as such.
    expect(text(describeFact(entry({ type: 'TICKET_MOVED_FROM_PRODUCT', fromTicketId: 'tk3', fromProductId: 'p' }), context).detail)).toBe('Movido desde otro ticket.');
    setLocale('en');
    try {
      expect(text(describeFact(entry({ type: 'TICKET_MOVED_TO_PRODUCT', toTicketId: 'tk7', toProductId: 'p' }), withNumbers).summary)).toBe('Samuel moved the ticket to Portal de obras');
      expect(text(describeFact(entry({ type: 'TICKET_MOVED_FROM_PRODUCT', fromTicketId: 'tk3', fromProductId: 'p' }), withNumbers).detail)).toBe('Moved from ABC-77.');
    } finally {
      setLocale('es');
    }
  });

  // ADR-0110: the internal requests of the origin ticket, by the product they went to and a link to the request; never its content.
  it('tells an internal request opened, resolved and reopened, by its product, linking to the request', () => {
    const withTi: ActivityContext = { ...context, productName: (id) => (id === 'ti' ? 'TI' : products[id]) };
    const request = { dependentTicketId: 'tk5', dependentProductId: 'ti' };
    const system = { type: 'SYSTEM' as const, id: null };
    const opened = describeFact(entry({ type: 'INTERNAL_REQUEST_OPENED', ...request }), withTi);
    expect(text(opened.summary)).toBe('Samuel abrió una solicitud interna a TI');
    expect(opened.links).toEqual([{ key: 'tickets.activity.link.internalRequest', to: '/inbox/tk5' }]);
    expect(text(describeFact(entry({ type: 'INTERNAL_REQUEST_RESOLVED', ...request }, system), withTi).summary)).toBe('Se resolvió la solicitud interna a TI');
    expect(text(describeFact(entry({ type: 'INTERNAL_REQUEST_REOPENED', ...request }, system), withTi).summary)).toBe('Se reabrió la solicitud interna a TI');
    // A product the agent does not work in has no name in the panel: it is said as another product.
    expect(text(describeFact(entry({ type: 'INTERNAL_REQUEST_OPENED', ...request }), context).summary)).toBe('Samuel abrió una solicitud interna a otro producto');
    setLocale('en');
    try {
      expect(text(describeFact(entry({ type: 'INTERNAL_REQUEST_RESOLVED', ...request }, system), withTi).summary)).toBe('The internal request to TI was resolved');
    } finally {
      setLocale('es');
    }
  });

  // ADR-0154 §2: the dependent ticket tells when its origin ticket ended or came back, by the number the page names; ids only travel.
  it.each([
    ['ORIGIN_TICKET_RESOLVED', 'El ticket de origen IBU-9 se resolvió', 'The origin ticket IBU-9 was resolved'],
    ['ORIGIN_TICKET_CLOSED', 'El ticket de origen IBU-9 se cerró', 'The origin ticket IBU-9 was closed'],
    ['ORIGIN_TICKET_DISCARDED', 'El ticket de origen IBU-9 se descartó', 'The origin ticket IBU-9 was discarded'],
    ['ORIGIN_TICKET_REOPENED', 'El ticket de origen IBU-9 se reabrió', 'The origin ticket IBU-9 was reopened'],
  ])('tells %s by the number of the origin ticket', (type, spanish, english) => {
    const system = { type: 'SYSTEM' as const, id: null };
    const fact = entry({ type, originTicketId: 'tk9', originProductId: 'p' }, system);
    const named: ActivityContext = { ...context, ticketNumber: (id) => (id === 'tk9' ? 'IBU-9' : undefined) };
    expect(text(describeFact(fact, named).summary)).toBe(spanish);
    expect(describeFact(fact, named).links).toEqual([]);
    setLocale('en');
    try {
      expect(text(describeFact(fact, named).summary)).toBe(english);
    } finally {
      setLocale('es');
    }
  });

  it('tells an origin ticket the page does not name without a number', () => {
    const system = { type: 'SYSTEM' as const, id: null };
    expect(text(describeFact(entry({ type: 'ORIGIN_TICKET_RESOLVED', originTicketId: 'tk9', originProductId: 'p' }, system), context).summary)).toBe('El ticket de origen se resolvió');
  });

  it('has the line and the detail of every type of fact in Spanish and in English', () => {
    const catalogs = { es, en } as const;
    for (const [locale, catalog] of Object.entries(catalogs)) {
      const activity = (catalog.tickets as unknown as { activity: Record<string, { summary?: string; detail?: string } | undefined> }).activity;
      for (const type of ACTIVITY_TYPES) {
        expect(activity[type]?.summary, `${locale} ${type}.summary`).toEqual(expect.any(String));
        expect(activity[type]?.detail, `${locale} ${type}.detail`).toEqual(expect.any(String));
      }
    }
  });

  it('reads in English with the English catalog', () => {
    setLocale('en');
    try {
      expect(text(describeFact(entry({ type: 'TICKET_LINKED', escalationId: 'x1', teamId: 'tech' }), context).summary)).toBe('Samuel linked the ticket to the escalation to Tecnología');
      expect(text(describeFact(entry({ type: 'SLA_BREACHED', clock: 'FIRST_RESPONSE', targetMinutes: 90 }), context).detail)).toBe('Clock: first response. Target: 1 h 30 min.');
      expect(text(describeFact(entry({ type: 'TICKET_TRIAGED', productId: 'p', ownerTeamId: 'help', statusId: 's-new' }), context).detail)).toBe('It went to Portal de obras, to Mesa de ayuda, with the status Nuevo.');
    } finally {
      setLocale('es');
    }
  });
});

describe('«Todo»: the messages and the facts by date', () => {
  const message = (id: string, createdAt: string) => ({ id, createdAt });
  const fact = (id: string, occurredAt: string) => entry({ type: 'SUBJECT_CHANGED', id, occurredAt });

  it('keeps the messages in their order and puts each fact where it happened, oldest first, a fact before a message of the same instant', () => {
    const messages = [message('m1', '2026-10-18T10:00:00.000Z'), message('m2', '2026-10-18T12:00:00.000Z')];
    const facts = [fact('f3', '2026-10-18T13:00:00.000Z'), fact('f2', '2026-10-18T12:00:00.000Z'), fact('f1', '2026-10-18T09:00:00.000Z')]; // newest first, as the API pages them
    expect(mergeTimeline(messages, facts).map((item) => (item.kind === 'message' ? item.message.id : item.fact.id))).toEqual(['f1', 'm1', 'f2', 'm2', 'f3']);
  });

  it('puts the facts of the same instant oldest first: the API gives them newest first', () => {
    const messages = [message('m1', '2026-10-18T12:00:00.000Z')];
    const facts = [fact('f3', '2026-10-18T10:00:00.000Z'), fact('f2', '2026-10-18T10:00:00.000Z'), fact('f1', '2026-10-18T10:00:00.000Z')]; // newest first, as the API pages them
    expect(mergeTimeline(messages, facts).map((item) => (item.kind === 'message' ? item.message.id : item.fact.id))).toEqual(['f1', 'f2', 'f3', 'm1']);
  });

  it('is the messages alone when there are no facts', () => {
    const messages = [message('m1', '2026-10-18T10:00:00.000Z')];
    expect(mergeTimeline(messages, [])).toEqual([{ kind: 'message', message: messages[0] }]);
  });
});

describe('the view each agent chose last, in this browser (ADR-0067 §9)', () => {
  const memory = (initial: Record<string, string> = {}) => {
    const items = new Map(Object.entries(initial));
    return { items, getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value) };
  };

  it('opens on «Conversación» for whoever never chose', () => {
    expect(DEFAULT_ACTIVITY_VIEW).toBe('conversation');
    expect(readActivityView('a1', memory())).toBe('conversation');
  });

  it('remembers the choice of each agent apart', () => {
    const storage = memory();
    storeActivityView('a1', 'history', storage);
    storeActivityView('a2', 'all', storage);
    expect(readActivityView('a1', storage)).toBe('history');
    expect(readActivityView('a2', storage)).toBe('all');
    expect(storage.items.get(activityViewKey('a1'))).toBe('history');
  });

  it('falls back to «Conversación» when the storage holds something else, is missing or throws', () => {
    const throwing = { getItem: (): string | null => { throw new Error('blocked'); }, setItem: (): void => { throw new Error('blocked'); } };
    expect(readActivityView('a1', memory({ [activityViewKey('a1')]: 'kanban' }))).toBe('conversation');
    expect(readActivityView('a1', null)).toBe('conversation');
    expect(readActivityView('a1', throwing)).toBe('conversation');
    expect(() => storeActivityView('a1', 'history', throwing)).not.toThrow();
  });
});
