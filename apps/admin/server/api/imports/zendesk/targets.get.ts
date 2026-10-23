import type { ZendeskImportTargets } from '@tasuke/sdk';

/**
 * ADR-0079 §3: what the mapping editor maps to, in one read the organization administrator may make without a role in any product (the API decides who): the products
 * that take tickets with their connected mailbox addresses, teams and active statuses. Built field by field, so nothing the editor does not name reaches the browser.
 */
export default defineEventHandler(async (event) => {
  noStore(event);
  const targets = await callApi(event, (client, options) => client.zendeskImportTargets(options));
  return {
    products: targets.products.map((product) => ({
      id: product.id,
      name: product.name,
      prefix: product.prefix,
      mailboxes: product.mailboxes.map(({ address }) => ({ address })),
      teams: product.teams.map(({ id, name }) => ({ id, name })),
      statuses: product.statuses.map(({ id, name, category }) => ({ id, name, category })),
    })),
  } satisfies ZendeskImportTargets;
});
