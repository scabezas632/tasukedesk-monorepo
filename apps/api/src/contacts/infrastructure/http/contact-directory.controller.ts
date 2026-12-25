import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { contactListSchema, contactSchema, listContactsQuerySchema, searchContactsRequestSchema } from '@tasuke/contracts';
import type { Contact, ContactList, ListContactsQuery, SearchContactsRequest } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import type { ContactEntry } from '../../application/contact-entries.js';
import { GetContact } from '../../application/get-contact.js';
import { ListContacts } from '../../application/list-contacts.js';
import type { ContactPage, ListContactsQuery as ListContactsUseCaseQuery } from '../../application/list-contacts.js';

/** The id of a contact in a path: any text up to a bound; what is not the id of a contact the agent may read is a 404 CONTACT_NOT_FOUND, never repeated. */
const contactPath = z.object({ contactId: z.string().min(1).max(100) });
type ContactPath = z.infer<typeof contactPath>;

/** The wire shape of a contact: exactly what the policy projected. The address is copied only when the policy put it there; the response schema is an allowlist on top. */
const toWire = (entry: ContactEntry): Contact => ({
  id: entry.id,
  displayName: entry.displayName,
  companyId: entry.companyId,
  companyName: entry.companyName,
  ...(entry.email === undefined ? {} : { email: entry.email }),
});
const pageToWire = (page: ContactPage): ContactList => ({ items: page.items.map(toWire), nextCursor: page.nextCursor });

/** The filters and page both routes share, without `undefined` keys. */
const filtersOf = (query: ListContactsQuery | Omit<SearchContactsRequest, 'q'>): Omit<ListContactsUseCaseQuery, 'actor'> => ({
  ...(query.productId === undefined ? {} : { productId: query.productId }),
  ...(query.companyId === undefined ? {} : { companyId: query.companyId }),
  ...(query.limit === undefined ? {} : { limit: query.limit }),
  ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
});

/**
 * The directory of contacts over HTTP (ADR-0057): an adapter that translates a request into a query with an identified actor (golden rule 3) and an `Err` into a problem
 * (`orProblem`). Agents only (a Tasuke access token): the guard only authenticates, and the use case's policy decides which contacts the agent sees and whether each one carries
 * its address (golden rule 9). Nothing here logs or audits a name, an address or a search text (golden rule 7).
 */
@Controller({ path: 'contacts', version: '1' })
export class ContactDirectoryController {
  constructor(
    private readonly listContacts: ListContacts,
    private readonly getContact: GetContact,
  ) {}

  /**
   * The contacts the products of the agent know (by an identity, a ticket or an article they opened), newest first, a page at a time, without free text: no personal data
   * travels in a query string. `productId` narrows to one product of the agent, `companyId` to one company. The address is in a row only for the help desk of a product that
   * knows the contact; an agent without memberships gets an empty page.
   */
  @Get()
  @UseGuards(AgentAuthGuard)
  @ApiOk(contactListSchema)
  @ApiProblems(401, 422, 500)
  async list(@Query({ schema: listContactsQuerySchema }) query: ListContactsQuery, @CurrentActor() actor: AgentActorRef): Promise<ContactList> {
    return pageToWire(orProblem(await this.listContacts.execute({ actor, ...filtersOf(query) })));
  }

  /**
   * A SEARCH of the directory: a read (it writes nothing, 200) whose text travels in the body so that it never reaches a URL, a proxy or an access log. `q` matches the
   * beginning of the words of the name and of a company's name and, for the help desk of a product only, the beginning of the address; a specialist's text with the shape
   * of an address compares nothing (an empty page, whether the address belongs to a customer or not). Same scope, projection and pages as the listing.
   */
  @Post('search')
  @HttpCode(200)
  @UseGuards(AgentAuthGuard)
  @ApiOk(contactListSchema, { description: 'A page of the contacts that match (a read: nothing is written)' })
  @ApiProblems(401, 422, 500)
  async search(@Body({ schema: searchContactsRequestSchema }) body: SearchContactsRequest, @CurrentActor() actor: AgentActorRef): Promise<ContactList> {
    return pageToWire(orProblem(await this.listContacts.execute({ actor, q: body.q, ...filtersOf(body) })));
  }

  /**
   * One contact, as the list shows it. 404 `CONTACT_NOT_FOUND` for a contact no product of the agent knows, the same as for one that does not exist or a value that is not an id.
   * Its history is `GET /v1/tickets?contactId=`, which shows each agent only the tickets it may read.
   */
  @Get(':contactId')
  @UseGuards(AgentAuthGuard)
  @ApiOk(contactSchema)
  @ApiProblems(401, 404, 500)
  async read(@Param({ schema: contactPath }) path: ContactPath, @CurrentActor() actor: AgentActorRef): Promise<Contact> {
    return toWire(orProblem(await this.getContact.execute({ actor, contactId: path.contactId })));
  }
}
