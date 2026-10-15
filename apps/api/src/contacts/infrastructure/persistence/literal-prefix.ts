/** An anchored regular expression that matches the strings that BEGIN with `text`, every character of it taken literally: what a user types never becomes a pattern. */
export const literalPrefix = (text: string): string => `^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`;
