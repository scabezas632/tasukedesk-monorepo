/**
 * ADR-0102 §2.6: the tone of an agent's initials, one of eight soft tints of the system palette (`--color-agent-<hue>-fill|ink|edge` in `assets/css/tokens.css`, light and dark).
 * The tone is derived from the agent's id alone, so an agent wears the same one in every list, on every device and in both themes, and a rename never recolours them.
 * It is for agents only: a customer, a contact or nobody keeps the neutral mark. The order is part of the contract: a hue added, removed or moved recolours almost everyone.
 */
export const AGENT_HUES = ['rose', 'clay', 'sand', 'olive', 'sage', 'teal', 'sky', 'plum'] as const;
export type AgentHue = (typeof AGENT_HUES)[number];

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** FNV-1a, 32 bits, over the UTF-16 code units of the text: small, stable and spread well enough for eight buckets. Never random and never time-based. */
function fnv1a32(text: string): number {
  let hash = FNV_OFFSET_BASIS;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, FNV_PRIME);
  }
  return hash >>> 0;
}

/** The hue of an agent, from their id. Changing the hash, or the list above, recolours every agent: `agent-hue.spec.ts` pins a few ids to their hue. */
export const agentHueOf = (agentId: string): AgentHue => AGENT_HUES[fnv1a32(agentId) % AGENT_HUES.length] as AgentHue;
