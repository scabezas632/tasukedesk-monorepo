import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { None, Some } from '../../../shared/kernel/result.js';
import { ContactReadPolicy } from '../../application/contact-read.policy.js';
import { ContactsBulletinHelpDesk } from '../bulletin-help-desk.js';

const agent = (over: Partial<Extract<ActorRef, { type: 'AGENT' }>>): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'ada', tenantAdmin: false, memberships: [], teamIds: [], ...over });
const inDesk = (role: ProductRole, teamIds: string[]) => agent({ memberships: [{ productId: 'desk', role }, { productId: 'tech', role: 'AGENT' }], teamIds });

/** ADR-0173 §10: who somebody is says it their membership of the help desk team, as for the address of a contact (ADR-0057). */
describe('ContactsBulletinHelpDesk', () => {
  const teams = new Map([['desk', 'desk-team'], ['tech', 'tech-team']]);
  const helpDesk = new ContactsBulletinHelpDesk({ helpDeskTeamOf: (productId) => Promise.resolve(teams.has(productId) ? Some(teams.get(productId) as string) : None) }, new ContactReadPolicy());

  it.each<[string, ActorRef, string[]]>([
    ['somebody of its team', inDesk('AGENT', ['desk-team']), ['desk']],
    ['somebody of both teams', inDesk('AGENT', ['desk-team', 'tech-team']), ['desk', 'tech']],
    ['its administrator outside the team', inDesk('PRODUCT_ADMIN', []), []],
    ['a Lector left in the team', inDesk('VIEWER', ['desk-team']), []],
    ['a Publicador with no product', agent({ bulletinPublisher: true, tenantAdmin: true }), []],
    ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'ana', productId: 'desk', companyScope: true }, []],
  ])('says where %s is help desk', async (_, actor, products) => {
    expect(await helpDesk.productsOf(actor)).toEqual(products);
  });
});
