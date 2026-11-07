/** ADR-0070 §6: what stands for the customer's e-mail in a text an assistant reads (the MCP tools). A constant: they answer an assistant, not a person's locale. */
export const CUSTOMER_EMAIL_MARK = "[customer's e-mail]";

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * ADR-0070 §6, golden rule 7: the EXACT addresses given (any letter case: an address is the same in every case) replaced by `mark`, in any text that leaves the
 * panel for an integration (a subject, a message, a note, and the contact's or company's name, which a sender may set to the address itself). The longest
 * first, so that an address inside another one never leaves a piece of the longer one behind. No generic pattern: another address a person wrote (a product's
 * support address, say) is legitimate data and stays. Each surface chooses its own mark (Slack writes it in the installation language).
 */
export function withoutAddresses(text: string, addresses: readonly string[], mark: string): string {
  const wanted = addresses.filter((address) => address.trim() !== '');
  if (wanted.length === 0) return text;
  const pattern = new RegExp([...wanted].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|'), 'giu');
  return text.replace(pattern, () => mark);
}
