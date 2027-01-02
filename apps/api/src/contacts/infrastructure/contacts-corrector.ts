import type { ContactCorrection, ContactCorrector, CorrectedDetails, CorrectionRefusal } from '../../privacy/application/ports/correctors.js';
import { CORRECTED_FIELDS } from '../../privacy/domain/correction.js';
import { InvalidPersonalDataRequestError, PersonalDataAddressTakenError } from '../../privacy/domain/privacy.errors.js';
import type { ProductReader } from '../../products/application/ports/product.reader.js';
import type { ProductGroupRepository } from '../../products/domain/product-group.repository.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ContactRepository } from '../domain/contact.repository.js';

interface SignInNames {
  readonly products: Pick<ProductReader, 'page'>;
  readonly groups: Pick<ProductGroupRepository, 'findAll'>;
}

/** Implements the privacy port `ContactCorrector` (ADR-0191 §5) through the aggregate. Nothing is logged. */
export class ContactsCorrector implements ContactCorrector {
  constructor(
    private readonly contacts: Pick<ContactRepository, 'findById' | 'findByEmail' | 'save'>,
    private readonly signIns: SignInNames,
  ) {}

  async comeFrom(contactIds: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>> {
    const found = (await Promise.all(contactIds.map((id) => this.contacts.findById(id)))).flatMap((contact) => (contact.isSome() ? [contact.unwrap().toSnapshot()] : []));
    const productIds = [...new Set(found.flatMap(({ identities }) => identities.map(({ productId }) => productId)))];
    const products = productIds.length === 0 ? [] : await this.signIns.products.page({ productIds, limit: productIds.length });
    const groups = found.some(({ groupIdentities }) => groupIdentities.length > 0) ? await this.signIns.groups.findAll() : [];
    const names = new Map([...products, ...groups].map(({ id, name }) => [id, name]));
    return new Map(
      found.map(({ id, identities, groupIdentities }) => {
        const from = new Set([...identities.map(({ productId }) => productId), ...groupIdentities.map(({ groupId }) => groupId)]);
        return [id, [...from].flatMap((each) => names.get(each) ?? []).sort((a, b) => a.localeCompare(b, 'es'))];
      }),
    );
  }

  async correct(contactId: string, details: CorrectedDetails, ctx: DomainContext): Promise<Result<ContactCorrection, CorrectionRefusal>> {
    const found = await this.contacts.findById(contactId);
    if (found.isNone()) return Err(new InvalidPersonalDataRequestError('contactId'));
    const contact = found.unwrap();
    const before = contact.toSnapshot();
    const decided = contact.changeDetails(details, ctx);
    if (decided.isErr()) return Err(new InvalidPersonalDataRequestError(decided.unwrapErr().field === 'email' ? 'email' : 'name'));
    const { displayName, email } = contact.toSnapshot();
    const changed = CORRECTED_FIELDS.filter((field) => (field === 'NAME' ? displayName !== before.displayName : email !== before.email));
    if (changed.includes('EMAIL') && (await this.contacts.findByEmail(email)).isSome()) return Err(new PersonalDataAddressTakenError());
    if (decided.unwrap().changed) {
      const saved = await this.contacts.save(contact);
      if (saved.isErr()) return Err(saved.unwrapErr() instanceof ConcurrencyError ? new ConcurrencyError('Contact', contactId) : new PersonalDataAddressTakenError()); // somebody took it meanwhile
    }
    return Ok({ changed, displayName, email, previousEmail: before.email });
  }
}
