/**
 * The address of the automations of a product: `/product/automations` is the list, `?rule=<id>` the rule being edited and `?rule=new` the form of a new one, so a rule can be
 * linked and the browser's back returns to the list. A new rule names what it starts from (`?rule=new-<start>`), once that is chosen. `?rule=history-<id>` is the history of a rule.
 */
export const RULE_PARAMETER = 'rule';
export const NEW_RULE = 'new';
export const newRuleFrom = (start: string): string => `${NEW_RULE}-${start}`;
const HISTORY = 'history-';
export const historyOfRule = (ruleId: string): string => `${HISTORY}${ruleId}`;
/** The id of the rule whose history is open; `undefined` for anything else. */
export const ruleOfHistory = (opened: string | undefined): string | undefined => (opened?.startsWith(HISTORY) === true ? opened.slice(HISTORY.length) : undefined);
export const isNewRule = (rule: string | undefined): boolean => rule === NEW_RULE || startOfRule(rule) !== undefined;
/** What a new rule starts from; `undefined` while it is not chosen, and for any other rule. */
export const startOfRule = (rule: string | undefined): string | undefined => (rule?.startsWith(newRuleFrom('')) === true ? rule.slice(newRuleFrom('').length) : undefined);

/** What the address opens: the id of a rule, its history (`ruleOfHistory`), a new one (`isNewRule`), or nothing for the list. */
export function ruleInAddress(query: Readonly<Record<string, unknown>>): string | undefined {
  const value = query[RULE_PARAMETER];
  const first: unknown = Array.isArray(value) ? (value as readonly unknown[])[0] : value;
  return typeof first === 'string' && first !== '' ? first : undefined;
}

/** The same parameters with this rule open, or with none for the list. */
export function withRule<T>(query: Readonly<Record<string, T>>, rule: string | undefined): Record<string, T | string> {
  const others = Object.fromEntries(Object.entries(query).filter(([key]) => key !== RULE_PARAMETER));
  return rule === undefined ? others : { ...others, [RULE_PARAMETER]: rule };
}
