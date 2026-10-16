import type { ReceiveEmail } from '../../ticketing/application/receive-email.js';
import type { RecordReplyDeliveryReport } from '../../ticketing/application/record-reply-delivery-report.js';
import type { RecordReplyDeliveryReportCommand, ReplyDeliveryReportAnswer, ReplyDeliveryReports } from '../application/ports/reply-delivery-reports.js';
import type { ReceiveEmailCommand, TicketIntake, TicketIntakeAnswer } from '../application/ports/ticket-intake.js';

/** `TicketIntake` over ticketing's `ReceiveEmail`: its refusals become their code (a log line of the adapter), never their text. */
export class ReceiveEmailIntake implements TicketIntake {
  constructor(private readonly receiveEmail: Pick<ReceiveEmail, 'execute'>) {}

  async receive(command: ReceiveEmailCommand): Promise<TicketIntakeAnswer> {
    const result = await this.receiveEmail.execute(command);
    return result.isOk() ? { kind: 'RECEIVED', outcome: result.unwrap() } : { kind: 'REFUSED', code: result.unwrapErr().code };
  }
}

/** `ReplyDeliveryReports` over ticketing's `RecordReplyDeliveryReport` (ADR-0061 §4): its refusals become their code, never their text. */
export class RecordReplyDeliveryReportAdapter implements ReplyDeliveryReports {
  constructor(private readonly recordReport: Pick<RecordReplyDeliveryReport, 'execute'>) {}

  async record(command: RecordReplyDeliveryReportCommand): Promise<ReplyDeliveryReportAnswer> {
    const result = await this.recordReport.execute(command);
    return result.isOk() ? { kind: 'RECORDED', outcome: result.unwrap() } : { kind: 'REFUSED', code: result.unwrapErr().code };
  }
}
