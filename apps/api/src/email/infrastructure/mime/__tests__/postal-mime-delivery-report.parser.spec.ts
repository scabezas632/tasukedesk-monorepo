import { describe, expect, it } from 'vitest';
import { PostalMimeDeliveryReportParser, recipientBlocksOf } from '../postal-mime-delivery-report.parser.js';

const bytes = (lines: readonly string[]): Uint8Array => new TextEncoder().encode(lines.join('\r\n'));

/** A Gmail-style DSN (RFC 3464 inside RFC 6522): the readable part, the delivery status and the headers of the original message. */
const gmailFailure = (original: readonly string[]): string[] => [
  'From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>',
  'To: soporte@ibu.example.com',
  'Subject: Delivery Status Notification (Failure)',
  'Auto-Submitted: auto-replied',
  'Message-ID: <dsn-1@mx.google.com>',
  'Content-Type: multipart/report; boundary="b1"; report-type=delivery-status',
  '',
  '--b1',
  'Content-Type: text/plain; charset=UTF-8',
  '',
  "Address not found: Your message wasn't delivered to jane@example.org",
  '--b1',
  'Content-Type: message/delivery-status',
  '',
  'Reporting-MTA: dns; googlemail.com',
  'Arrival-Date: Fri, 16 Oct 2026 10:00:00 -0700',
  '',
  'Final-Recipient: rfc822; jane@example.org',
  'Action: failed',
  'Status: 5.1.1',
  'Remote-MTA: dns; mx.example.org. (192.0.2.1, the server for the domain example.org.)',
  'Diagnostic-Code: smtp; 550-5.1.1 The email account that you tried to reach does',
  ' not exist. jane@example.org',
  'Last-Attempt-Date: Fri, 16 Oct 2026 10:00:01 -0700',
  '',
  ...original,
  '--b1--',
  '',
];

describe('recipientBlocksOf (RFC 3464 §2.3: the per-recipient fields of a message/delivery-status part)', () => {
  it('reads a Gmail-style failed 5.1.1, without the per-message fields', () => {
    const text = 'Reporting-MTA: dns; googlemail.com\r\n\r\nFinal-Recipient: rfc822; jane@example.org\r\nAction: failed\r\nStatus: 5.1.1\r\nDiagnostic-Code: smtp; 550 5.1.1\r\n jane@example.org\r\n';
    expect(recipientBlocksOf(text)).toEqual([{ finalRecipient: 'jane@example.org', originalRecipient: null, action: 'failed', status: '5.1.1' }]);
  });

  it('reads a delayed 4.4.1 with its original recipient, in any field case', () => {
    const text = 'reporting-mta: dns; googlemail.com\n\noriginal-recipient: rfc822;<Jane@Example.org>\nFINAL-RECIPIENT: RFC822; jane@mail.example.org\naction: Delayed\nstatus: 4.4.1 (Persistent transient failure)\nWill-Retry-Until: Sat, 17 Oct 2026 10:00:00 -0700\n';
    expect(recipientBlocksOf(text)).toEqual([{ finalRecipient: 'jane@mail.example.org', originalRecipient: 'Jane@Example.org', action: 'delayed', status: '4.4.1' }]);
  });

  it('reads a block with no Status, and several recipients', () => {
    const text = 'Reporting-MTA: dns; googlemail.com\n\nFinal-Recipient: rfc822; jane@example.org\nAction: delivered\nStatus: 2.0.0\n\nFinal-Recipient: rfc822; cy@example.org\nAction: failed\n';
    expect(recipientBlocksOf(text)).toEqual([
      { finalRecipient: 'jane@example.org', originalRecipient: null, action: 'delivered', status: '2.0.0' },
      { finalRecipient: 'cy@example.org', originalRecipient: null, action: 'failed', status: null },
    ]);
  });

  it('reads nothing from a part without recipient blocks', () => {
    expect(recipientBlocksOf('Reporting-MTA: dns; googlemail.com\n')).toEqual([]);
    expect(recipientBlocksOf('')).toEqual([]);
  });
});

describe('PostalMimeDeliveryReportParser (ADR-0061 §2: the report and the original message it carries)', () => {
  const parser = new PostalMimeDeliveryReportParser();

  it('reads the recipients and the Message-ID and To of a text/rfc822-headers part', async () => {
    const report = await parser.parse(bytes(gmailFailure(['--b1', 'Content-Type: text/rfc822-headers', '', 'Message-ID: <IBU-7.abc@ibu.example.com>', 'To: "Jane" <jane@example.org>', 'Cc: cy@example.org', 'Subject: Re: Mi pedido', ''])));
    expect(report).toEqual({
      recipients: [{ finalRecipient: 'jane@example.org', originalRecipient: null, action: 'failed', status: '5.1.1' }],
      original: { messageId: 'IBU-7.abc@ibu.example.com', to: ['jane@example.org'] },
    });
  });

  it('reads them from a whole message/rfc822 part, multiple recipients included', async () => {
    const report = await parser.parse(
      bytes(gmailFailure(['--b1', 'Content-Type: message/rfc822', '', 'Message-ID: <IBU-7.abc-2@ibu.example.com>', 'To: jane@example.org', 'Cc: cy@example.org', 'Subject: x', 'Content-Type: text/plain', '', 'Hola', ''])),
    );
    expect(report.original).toEqual({ messageId: 'IBU-7.abc-2@ibu.example.com', to: ['jane@example.org'] });
  });

  it('says there is no original message when the report does not carry one (RFC 6522 leaves it optional)', async () => {
    const report = await parser.parse(bytes(gmailFailure([])));
    expect(report.original).toBeNull();
    expect(report.recipients).toHaveLength(1);
  });
});
