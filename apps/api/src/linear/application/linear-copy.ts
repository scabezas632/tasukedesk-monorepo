/**
 * The fixed words Tasuke writes into Linear (ADR-0124 §2, §4): user-facing copy in neutral Spanish, the language of the panel. The API has no i18n of its own
 * for what it composes for an integration: each one keeps its words beside its composer (the Slack adapter keeps a map per locale it supports). Linear has
 * one locale, so this is the single map of the Linear context; a second language would make it a map per locale, as Slack's.
 */
export const LINEAR_COPY = {
  internalNote: 'Nota interna',
  customerMessage: 'Mensaje del cliente',
  agentReply: 'Respuesta al cliente',
  attachments: 'Adjuntos',
  openTicket: 'Abrir el ticket en Tasuke Desk',
  /** Who a comment is credited to when its author has no name to show. */
  customer: 'Cliente',
  agent: 'Agente',
  /** ADR-0087 §9: an inline image of a panel message reads as its label, never the image (the words the Slack mirror uses). */
  image: (alt: string): string => `[imagen: ${alt}]`,
} as const;
