import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { CustomerCompanyLinkNotAllowedError, InvalidTicketDataError, LinkedCompanyNotFoundError, TicketNotModifiableError } from '../../../ticketing/domain/ticketing.errors.js';
import type { LinkContactToCompany, LinkContactToCompanyCommand, LinkContactToCompanyError } from '../../application/link-contact-to-company.js';
import { CompanyNotFoundError } from '../../domain/company.errors.js';
import { ContactAdministrationNotAllowedError, ContactAlreadyExistsError, ContactFrozenError, ContactNotFoundError, InvalidContactDataError } from '../../domain/contact.errors.js';
import { ContactsCompanyLinker } from '../contacts-company-linker.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const COMPANY = '00000000-0000-7000-8000-0000000000d1';
const ADMIN: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] };

/** The use case of the contacts context, answering what the test says; remembers what it was asked. */
const useCase = (answer: Result<void, LinkContactToCompanyError>): { linker: ContactsCompanyLinker; asked: LinkContactToCompanyCommand[] } => {
  const asked: LinkContactToCompanyCommand[] = [];
  const stub = { execute: (command: LinkContactToCompanyCommand) => (asked.push(command), Promise.resolve(answer)) } as unknown as LinkContactToCompany;
  return { linker: new ContactsCompanyLinker(stub), asked };
};
const link = { actor: ADMIN, productId: PRODUCT, contactId: CONTACT, companyId: COMPANY, correlationId: 'corr-1' };

describe('ContactsCompanyLinker (what the contacts context offers ticketing: link the contact of a ticket to a company, ADR-0041)', () => {
  it('asks the LinkContactToCompany use case with the same actor, product, contact, company and correlation, as a link made from a ticket', async () => {
    const { linker, asked } = useCase(Ok(undefined));
    expectOk(await linker.link(link));
    expect(asked).toEqual([{ ...link, reason: 'TICKET_LINK' }]); // ADR-0092 §1: the reason of the route
  });

  it.each<[string, LinkContactToCompanyError, new (...args: never[]) => Error]>([
    ['a contact the actor may not administer', new ContactAdministrationNotAllowedError('PRODUCT_ADMIN'), CustomerCompanyLinkNotAllowedError],
    ['a company that does not exist', new CompanyNotFoundError(COMPANY), LinkedCompanyNotFoundError],
    ['a contact whose data are frozen', new ContactFrozenError(), TicketNotModifiableError],
    ['a company id the contact refuses', new InvalidContactDataError('companyId'), InvalidTicketDataError],
  ])('translates %s, so that ticketing never sees the contacts domain', async (_, error, expected) => {
    const { linker } = useCase(Err(error));
    expectErr(await linker.link(link), expected as never);
  });

  it('names the field of an invalid company id and nothing else', async () => {
    const { linker } = useCase(Err(new InvalidContactDataError('companyId')));
    expect(expectErr(await linker.link(link), InvalidTicketDataError).field).toBe('companyId');
  });

  it.each<[string, LinkContactToCompanyError]>([
    ['a stale write', new ConcurrencyError('Contact', CONTACT)],
    ['a duplicate that persisted', new ContactAlreadyExistsError('EMAIL')],
  ])('answers %s as a concurrent modification the caller may retry', async (_, error) => {
    const { linker } = useCase(Err(error));
    expectErr(await linker.link(link), ConcurrencyError);
  });

  it('does not pass off a contact that disappeared as something a retry may fix: the ticket proves it exists, so it is a fault', async () => {
    const { linker } = useCase(Err(new ContactNotFoundError(CONTACT)));
    await expect(linker.link(link)).rejects.toThrow(/does not map|ContactNotFoundError/);
  });
});
