import type { ReceiveEmail } from '../../ticketing/application/receive-email.js';
import type { ReceiveEmailCommand, TicketIntake, TicketIntakeAnswer } from '../application/ports/ticket-intake.js';

/** `TicketIntake` over ticketing's `ReceiveEmail`: its refusals become their code (a log line of the adapter), never their text. */
export class ReceiveEmailIntake implements TicketIntake {
  constructor(private readonly receiveEmail: Pick<ReceiveEmail, 'execute'>) {}

  async receive(command: ReceiveEmailCommand): Promise<TicketIntakeAnswer> {
    const result = await this.receiveEmail.execute(command);
    return result.isOk() ? { kind: 'RECEIVED', outcome: result.unwrap() } : { kind: 'REFUSED', code: result.unwrapErr().code };
  }
}
