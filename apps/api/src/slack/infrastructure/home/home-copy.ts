import type { SlackLocale } from '../slack.config.js';

/** What the Home tab says (ADR-0074 §2, §4), in the installation's language (`SLACK_LOCALE`, Spanish by default). */
const ES = {
  updatedAt: 'Actualizado a las',
  refresh: 'Actualizar',
  take: 'Tomar derivación',
  link: 'Vincular a derivación',
  unlink: 'Desvincular',
  sections: {
    slaAtRisk: 'SLA en riesgo o vencido',
    myTickets: 'Mis tickets',
    pendingCommunication: 'Pendientes de comunicar',
    myEscalations: 'Mis derivaciones',
    teamEscalations: 'Derivaciones de mi equipo',
  },
  pendingUnassigned: (count: string, one: boolean) =>
    one ? `${count} ticket de tu mesa de ayuda está pendiente de comunicar sin asignado` : `${count} tickets de tu mesa de ayuda están pendientes de comunicar sin asignado`,
  productTickets: (product: string | null) => (product === null ? 'Tickets del producto' : `Tickets de ${product}`),
  more: 'Hay más: ver todo en el panel',
  failed: 'No se pudo cargar esta sección.',
  empty: 'No tienes trabajo pendiente en Tasuke Desk.',
  openRow: 'Abrir en el panel',
  openPanel: 'Abrir Tasuke Desk',
  noPanel: 'El panel de Tasuke Desk no está configurado en esta instalación.',
  noSubject: '(sin asunto)',
  unknownTeam: 'otro equipo',
  level: (level: number) => `nivel ${level}`,
  linked: (others: number) => `+${others} ${others === 1 ? 'ticket' : 'tickets'}`,
  yours: 'Tuya',
  state: { PENDING: 'Pendiente', IN_PROGRESS: 'En curso', AWAITING_INFORMATION: 'Esperando información', RESOLVED: 'Resuelta', RETURNED: 'Devuelta' } as Readonly<Record<string, string>>,
  sla: { BREACHED: ':red_circle: Vencido', AT_RISK: ':large_orange_circle: En riesgo · vence', ON_TIME: ':large_green_circle: Vence', PAUSED: ':double_vertical_bar: En pausa' },
  unmapped: 'Tu usuario de Slack no corresponde a un agente activo de Tasuke Desk.',
  unmappedHelp: 'El vínculo es tu correo: pide a quien administra Tasuke Desk que cree o active tu agente con el correo de tu cuenta de Slack.',
  signIn: 'Iniciar sesión en Tasuke Desk',
};

const EN: typeof ES = {
  updatedAt: 'Updated at',
  refresh: 'Refresh',
  take: 'Take escalation',
  link: 'Link to an escalation',
  unlink: 'Unlink',
  sections: {
    slaAtRisk: 'SLA at risk or breached',
    myTickets: 'My tickets',
    pendingCommunication: 'Pending communication',
    myEscalations: 'My escalations',
    teamEscalations: "My teams' escalations",
  },
  pendingUnassigned: (count: string, one: boolean) =>
    one ? `${count} ticket of your help desk is pending communication without an assignee` : `${count} tickets of your help desk are pending communication without an assignee`,
  productTickets: (product: string | null) => (product === null ? 'Product tickets' : `${product} tickets`),
  more: 'There is more: see all in the panel',
  failed: 'This section could not be loaded.',
  empty: 'You have no pending work in Tasuke Desk.',
  openRow: 'Open in the panel',
  openPanel: 'Open Tasuke Desk',
  noPanel: 'The Tasuke Desk panel is not configured in this installation.',
  noSubject: '(no subject)',
  unknownTeam: 'another team',
  level: (level: number) => `level ${level}`,
  linked: (others: number) => `+${others} ${others === 1 ? 'ticket' : 'tickets'}`,
  yours: 'Yours',
  state: { PENDING: 'Pending', IN_PROGRESS: 'In progress', AWAITING_INFORMATION: 'Awaiting information', RESOLVED: 'Resolved', RETURNED: 'Returned' },
  sla: { BREACHED: ':red_circle: Breached', AT_RISK: ':large_orange_circle: At risk · due', ON_TIME: ':large_green_circle: Due', PAUSED: ':double_vertical_bar: Paused' },
  unmapped: 'Your Slack user is not an active agent of Tasuke Desk.',
  unmappedHelp: 'The link is your e-mail: ask whoever administers Tasuke Desk to create or activate your agent with the e-mail of your Slack account.',
  signIn: 'Sign in to Tasuke Desk',
};

export type SlackHomeCopy = typeof ES;

export const slackHomeCopyOf = (locale: SlackLocale): SlackHomeCopy => (locale === 'en' ? EN : ES);
