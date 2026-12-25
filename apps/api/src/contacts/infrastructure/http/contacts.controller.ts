import { Body, Controller, Param, Put, UseGuards } from '@nestjs/common';
import { linkContactCompanyRequestSchema } from '@tasuke/contracts';
import type { LinkContactCompanyRequest } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiNoContent } from '../../../shared/infrastructure/http/openapi/api-no-content.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { LinkContactToCompany } from '../../application/link-contact-to-company.js';

/** The ids of a product and of one of its contacts in a path: any text up to a bound; what is not an id of a contact the product knows is a 404 CONTACT_NOT_FOUND, never repeated. */
const contactPath = z.object({ productId: z.string().min(1).max(100), contactId: z.string().min(1).max(100) });
type ContactPath = z.infer<typeof contactPath>;

/**
 * The administration of contacts over HTTP (ADR-0016, ADR-0032): an adapter that translates a request into a command with an identified actor (golden rule 3) and an `Err`
 * into a problem (`orProblem`). Every route is an agent's (a Tasuke access token): the guard only authenticates and the use case decides who may (golden rule 9). A contact is
 * personal data: nothing here reads or answers its address or its name. Reading and listing contacts is the directory's (`ContactDirectoryController`, ADR-0057).
 */
@Controller({ path: 'products', version: '1' })
export class ContactsController {
  constructor(private readonly linkContactToCompany: LinkContactToCompany) {}

  /**
   * ADR-0032, docs/03 step 4: a PRODUCT_ADMIN of a product that KNOWS the contact (its token identified them, or they have a ticket in it) links it to a company, or unlinks it with `null`.
   * The same company is a no-op (204, nothing written). 404 `CONTACT_NOT_FOUND` for a contact the product does not know (another product's included, so nobody learns which
   * contacts exist elsewhere) and `COMPANY_NOT_FOUND` for a company that does not exist. 403 to everybody else, the tenant admin without a membership included.
   */
  @Put(':productId/contacts/:contactId/company')
  @UseGuards(AgentAuthGuard)
  @ApiNoContent({ description: 'The contact belongs to that company (or to none)' })
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async linkCompany(@Param({ schema: contactPath }) path: ContactPath, @Body({ schema: linkContactCompanyRequestSchema }) body: LinkContactCompanyRequest, @CurrentActor() actor: AgentActorRef): Promise<void> {
    orProblem(await this.linkContactToCompany.execute({ actor, productId: path.productId, contactId: path.contactId, companyId: body.companyId }));
  }
}
