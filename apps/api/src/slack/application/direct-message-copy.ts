/** The language of a direct message: the agent's panel language (ADR-0102 §5.2), or the installation's Slack language while they never chose one. */
export type DirectMessageLocale = 'es' | 'en';

/** `n` is the ticket's number, `name` what a subscription follows. */
type KindText = (n: string) => string;

interface DirectMessageCopy {
  /** The text of each kind of notice: the same as the panel's bell (ADR-0140 §4). A kind without text uses `other`. */
  readonly kinds: Readonly<Record<string, KindText>>;
  readonly subscription: { readonly OPENED: (name: string) => string; readonly LINKED: (name: string) => string };
  /** ADR-0173 §2: what a maintenance waits for. Never its title, which the bell does say (golden rule 7). */
  readonly maintenance: { readonly START: string; readonly END: string };
  readonly other: KindText;
  readonly open: string;
  readonly noSubject: string;
  /** The clock an SLA notice is about. */
  readonly clocks: Readonly<Record<string, string>>;
  readonly clock: string;
  readonly due: string;
}

const ES: DirectMessageCopy = {
  kinds: {
    TICKET_ASSIGNED: (n) => `Te asignaron ${n}`,
    CUSTOMER_MESSAGE: (n) => `El cliente escribió en ${n}`,
    ESCALATION_OPENED: (n) => `Derivaron ${n} a tu equipo`,
    ESCALATION_INFORMATION_REQUESTED: (n) => `El especialista pidió información en la derivación de ${n}`,
    ESCALATION_RESOLVED: (n) => `Se resolvió la derivación de ${n}`,
    ESCALATION_RETURNED: (n) => `Devolvieron la derivación de ${n}`,
    ESCALATION_ASSIGNED: (n) => `Te asignaron la derivación de ${n}`,
    ESCALATION_UNASSIGNED: (n) => `Ya no tienes la derivación de ${n}`,
    ESCALATION_RELEASED: (n) => `Soltaron la derivación de ${n}: espera que alguien del equipo la tome`,
    SLA_AT_RISK: (n) => `El ticket ${n} está en riesgo de vencer su SLA`,
    SLA_BREACHED: (n) => `El ticket ${n} venció su SLA`,
    ESCALATION_SLA_AT_RISK: (n) => `La derivación del ticket ${n} está en riesgo de vencer su plazo`,
    ESCALATION_SLA_BREACHED: (n) => `La derivación del ticket ${n} venció su plazo`,
    REPLY_BOUNCED: (n) => `Una respuesta de ${n} no se entregó`,
    AUTOMATION_NOTICE: (n) => `Automatización en ${n}`,
    SATISFACTION_LOW_RATING: (n) => `Calificación baja de satisfacción en ${n}`,
    INTERNAL_REQUEST_RESOLVED: (n) => `Se resolvió una solicitud interna de ${n}`,
    INTERNAL_REQUEST_REPLIED: (n) => `Respondieron una solicitud interna de ${n}`,
    INTERNAL_REQUEST_ORIGIN_ENDED: (n) => `Terminó el ticket de origen de la solicitud ${n}`,
    CUSTOMER_FIELDS_CHANGED: (n) => `El cliente cambió los campos de ${n}`,
    SUBSCRIPTION_TICKET: (n) => `Ticket ${n} de lo que sigues`,
    AGENT_RENAMED: () => 'Tu nombre visible cambió',
    AGENT_AVATAR_REMOVED: () => 'Un administrador quitó tu imagen de perfil',
    MAINTENANCE_DUE: () => 'Llegó la hora de una mantención',
    INCIDENT_DRAFTED: () => 'Llegó una alerta de monitoreo: revisa el borrador del comunicado', // never what fails (golden rule 7)
    PERSONAL_DATA_REQUEST_DUE: () => 'Una solicitud sobre datos personales está por vencer',
    PERSONAL_DATA_ERASURE: () => 'Hay novedades del borrado de una solicitud sobre datos personales',
  },
  subscription: { OPENED: (name) => `Nuevo ticket de ${name}`, LINKED: (name) => `Ticket vinculado a ${name}` },
  maintenance: { START: 'Llegó la hora de una mantención: pásala a «En curso» cuando empiece', END: 'Llegó la hora de terminar una mantención: pásala a «Terminada» o cambia su horario' },
  other: (n) => `Novedad en ${n}`,
  open: 'Abrir en el panel',
  noSubject: '(sin asunto)',
  clocks: { FIRST_RESPONSE: 'Primera respuesta', RESOLUTION: 'Resolución', TAKE: 'Toma de la derivación', RESOLVE: 'Resolución de la derivación' },
  clock: 'Reloj',
  due: 'Vence',
};

const EN: DirectMessageCopy = {
  kinds: {
    TICKET_ASSIGNED: (n) => `${n} was assigned to you`,
    CUSTOMER_MESSAGE: (n) => `The customer wrote on ${n}`,
    ESCALATION_OPENED: (n) => `${n} was escalated to your team`,
    ESCALATION_INFORMATION_REQUESTED: (n) => `The specialist asked for information on the escalation of ${n}`,
    ESCALATION_RESOLVED: (n) => `The escalation of ${n} was resolved`,
    ESCALATION_RETURNED: (n) => `The escalation of ${n} was returned`,
    ESCALATION_ASSIGNED: (n) => `You were assigned the escalation of ${n}`,
    ESCALATION_UNASSIGNED: (n) => `You no longer have the escalation of ${n}`,
    ESCALATION_RELEASED: (n) => `The escalation of ${n} was released and waits for someone on the team to take it`,
    SLA_AT_RISK: (n) => `Ticket ${n} is at risk of breaching its SLA`,
    SLA_BREACHED: (n) => `Ticket ${n} breached its SLA`,
    ESCALATION_SLA_AT_RISK: (n) => `The escalation of ticket ${n} is at risk of breaching its target`,
    ESCALATION_SLA_BREACHED: (n) => `The escalation of ticket ${n} breached its target`,
    REPLY_BOUNCED: (n) => `A reply on ${n} was not delivered`,
    AUTOMATION_NOTICE: (n) => `Automation on ${n}`,
    SATISFACTION_LOW_RATING: (n) => `Low satisfaction rating on ${n}`,
    INTERNAL_REQUEST_RESOLVED: (n) => `An internal request of ${n} was resolved`,
    INTERNAL_REQUEST_REPLIED: (n) => `An internal request of ${n} got a reply`,
    INTERNAL_REQUEST_ORIGIN_ENDED: (n) => `The origin ticket of request ${n} ended`,
    CUSTOMER_FIELDS_CHANGED: (n) => `The customer changed the fields of ${n}`,
    SUBSCRIPTION_TICKET: (n) => `Ticket ${n} from what you follow`,
    AGENT_RENAMED: () => 'Your display name changed',
    AGENT_AVATAR_REMOVED: () => 'An administrator removed your profile image',
    MAINTENANCE_DUE: () => 'It is time for a maintenance',
    INCIDENT_DRAFTED: () => 'A monitoring alert arrived: review the draft bulletin',
    PERSONAL_DATA_REQUEST_DUE: () => 'A request about personal data is about to be due',
    PERSONAL_DATA_ERASURE: () => 'There is news about the erasure of a request about personal data',
  },
  subscription: { OPENED: (name) => `New ticket from ${name}`, LINKED: (name) => `Ticket linked to ${name}` },
  maintenance: { START: 'It is time for a maintenance: move it to “In progress” when it starts', END: 'It is time to finish a maintenance: move it to “Finished” or change its schedule' },
  other: (n) => `News on ${n}`,
  open: 'Open in the panel',
  noSubject: '(no subject)',
  clocks: { FIRST_RESPONSE: 'First response', RESOLUTION: 'Resolution', TAKE: 'Escalation take', RESOLVE: 'Escalation resolution' },
  clock: 'Clock',
  due: 'Due',
};

export const directMessageCopyOf = (locale: DirectMessageLocale): DirectMessageCopy => (locale === 'en' ? EN : ES);
export type { DirectMessageCopy };
