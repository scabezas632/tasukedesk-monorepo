import type { TicketArticleReading } from '@tasuke/sdk';

/**
 * ADR-0170 §4: what a customer answered about an article they opened (in the widget, whether it solved their request; in the academy, where nobody is asked that, whether it helped), said
 * the same next to a ticket and on the page of the contact.
 */
export const answerOf = ({ place, resolved, published }: Pick<TicketArticleReading, 'place' | 'resolved' | 'published'>, t: (key: string, values?: Record<string, unknown>) => string): string => {
  const words = t(`tickets.detail.articleReadings.${place === 'ACADEMY' ? 'academy' : 'answer'}.${resolved === null ? 'none' : resolved ? 'yes' : 'no'}`);
  return published ? words : t('tickets.detail.articleReadings.unpublished', { answer: words });
};

/** Each answer has a shape of its own, so it is never told by colour alone. */
export const markOf = (resolved: boolean | null) =>
  resolved === null ? ({ icon: 'minus', tone: 'none' } as const) : resolved ? ({ icon: 'check', tone: 'success' } as const) : ({ icon: 'triangle-alert', tone: 'warning' } as const);
