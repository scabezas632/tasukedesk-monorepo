import type { ContactCompanyLinker, LinkCustomerCompanyCommand, LinkCustomerCompanyError } from '../../src/ticketing/application/ports/contact-company.linker.js';
import { Err, Ok } from '../../src/shared/kernel/result.js';
import type { Result } from '../../src/shared/kernel/result.js';

/** Records the links a use case asks the contacts context for, and can be told to refuse them. */
export class FakeContactCompanyLinker implements ContactCompanyLinker {
  readonly calls: LinkCustomerCompanyCommand[] = [];
  private failure: LinkCustomerCompanyError | undefined;

  failWith(error: LinkCustomerCompanyError | undefined): void {
    this.failure = error;
  }

  link(command: LinkCustomerCompanyCommand): Promise<Result<void, LinkCustomerCompanyError>> {
    this.calls.push(command);
    return Promise.resolve(this.failure === undefined ? Ok(undefined) : Err(this.failure));
  }
}
