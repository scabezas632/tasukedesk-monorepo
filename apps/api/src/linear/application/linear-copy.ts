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
  /** ADR-0124 §3: what a comment of Linear says in the ticket where it had an image or a file uploaded to Linear, which is never brought in (golden rule 7). */
  droppedImage: (name: string): string => `[imagen de Linear no importada: ${name}]`,
  droppedFile: (name: string): string => `[archivo de Linear no importado: ${name}]`,
  /** In place of an address of a file Linear hosts, written as text (no name to keep). */
  droppedLinearFile: '[archivo de Linear no importado]',
  truncatedComment: '[comentario recortado]',
  emptyComment: '[comentario de Linear sin texto]',
  /** ADR-0124 §3: the notice Tasuke leaves on the issue, by the app, for a comment that did not enter the ticket. */
  refusedUnmapped: 'Este comentario no llegó a Tasuke Desk: su autor no tiene una cuenta de agente activa con este correo.',
  refusedNotAllowed: 'Este comentario no llegó a Tasuke Desk: su autor no puede escribir en este ticket, o el ticket ya no admite mensajes.',
  /** ADR-0124 §6: the comment Tasuke leaves on the issue, by the app, when a person with no agent account moved it: the ticket did not change. */
  stateChangeUnmapped: 'Este cambio de estado no llegó a Tasuke Desk: quien lo hizo no tiene una cuenta de agente activa con este correo.',
  /** ADR-0126 §2: the internal note, by «Linear», of a change Tasuke's rules refused: fixed words, never a third party's content nor a state's name. */
  stateChangeRefusedOpenEscalations: 'Linear cambió el estado del issue, pero el ticket no cambió: tiene derivaciones abiertas.',
  /**
   * ADR-0124 §8: the last comment Tasuke leaves, by the app, on the issue of a ticket moved to another product. It never names that product (it is another
   * team's, perhaps another Linear team's), and the issue's state is left as it is.
   */
  ticketMovedAway: 'Este ticket pasó a otro producto en Tasuke Desk: este issue ya no se sincroniza con él.',
  /** ADR-0191 §7: what is left of a comment of Tasuke that people answered, since deleting it would delete their answers. */
  removedComment: 'Comentario eliminado por Tasuke Desk.',
  /** ADR-0191 §7: the title of an emptied issue whose ticket number is not known. */
  removedTitle: 'Ticket de Tasuke Desk',
  stateChangeRefusedNotAllowed: 'Linear cambió el estado del issue, pero el ticket no cambió: el flujo del ticket no permite ese cambio o quien lo hizo no puede mover este ticket.',
} as const;
