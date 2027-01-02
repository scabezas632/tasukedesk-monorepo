/**
 * ADR-0191 §5: what the API says of a ticket, or of a person, whose data are frozen: since when and, to whoever may not read them (everybody but the privacy officer), that the
 * content is withheld. What stands in its place in the answer is of nobody, so a screen says these words and never what came.
 */
export interface FrozenMark {
  readonly frozenAt?: string | undefined;
  readonly contentWithheld?: true | undefined;
}

type Translate = (key: string) => string;

/** Nobody changes what is frozen, whoever may read it included. */
export const isFrozen = ({ frozenAt }: FrozenMark): boolean => frozenAt !== undefined;

/** The name of a contact in a list. */
export const contactName = (name: string, { contentWithheld }: FrozenMark, t: Translate): string => (contentWithheld === true ? t('tickets.frozen.title') : name);
