import { problemDetailsSchema, validationProblemDetailsSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { ConcurrencyError, DomainError, InvalidListQueryError, ValidationFailedError } from '../../../kernel/domain-error.js';
import { InvalidCompanyDataError } from '../../../../contacts/domain/company.errors.js';
import { InvalidContactDataError } from '../../../../contacts/domain/contact.errors.js';
import { InvalidEscalationDataError } from '../../../../escalations/domain/escalation.errors.js';
import { InvalidMailboxDataError } from '../../../../email/domain/email.errors.js';
import { InvalidGmailClientDataError } from '../../../../installation/application/installation.errors.js';
import { InvalidApiKeyDataError } from '../../../../identity/domain/api-key.errors.js';
import { InvalidIdentityProviderDataError } from '../../../../identity/domain/identity-provider.errors.js';
import { InvalidAgentDataError } from '../../../../identity/domain/identity.errors.js';
import {
  InvalidAcknowledgementSettingsError,
  InvalidCustomerIdentityError,
  InvalidEscalationNoticeSettingsError,
  InvalidProductDataError,
  InvalidReplySettingsError,
  InvalidSlaSettingsError,
  InvalidWidgetAppearanceError,
} from '../../../../products/domain/product.errors.js';
import { InvalidStatusDataError } from '../../../../products/domain/status.errors.js';
import { InvalidTeamDataError } from '../../../../products/domain/team.errors.js';
import { InvalidTopicDataError } from '../../../../products/domain/topic.errors.js';
import { InvalidWorkflowDataError } from '../../../../products/domain/workflow.errors.js';
import { InvalidSlackTokensError, SlackTokensRejectedError } from '../../../../slack/domain/slack.errors.js';
import { InvalidTenantDataError } from '../../../../tenancy/domain/tenant.errors.js';
import { ConversationClosedError, InvalidMessageDataError, InvalidTicketDataError, InvalidTicketQueryError, TicketAlreadyExistsError, TicketNotDiscardableError, TicketNotMovableError, TicketNotRestorableError, TransitionValidationFailedError } from '../../../../ticketing/domain/ticketing.errors.js';
import { buildProblem, RESERVED_PROBLEM_MEMBERS } from '../build-problem.js';
import type { ProblemContext } from '../build-problem.js';

const ctx: ProblemContext = { baseUri: 'https://desk.example.com/problems', instance: '/v1/tickets/t-1' };

describe('buildProblem', () => {
  describe('domain errors', () => {
    it('maps a mapped domain error to its status, title and kebab-case type', () => {
      const { problem, level, logCode } = buildProblem(
        { kind: 'domain', error: new ConcurrencyError('Ticket', 't-1') },
        ctx,
      );
      expect(problem).toEqual({
        type: 'https://desk.example.com/problems/concurrent-modification',
        title: 'Concurrent modification',
        status: 409,
        detail: 'Ticket t-1 was modified concurrently',
        instance: '/v1/tickets/t-1',
        code: 'CONCURRENT_MODIFICATION',
      });
      expect(level).toBe('warn');
      expect(logCode).toBe('CONCURRENT_MODIFICATION');
    });

    it('answers a generic 500 for a domain error missing from the table', () => {
      class UnmappedError extends DomainError {
        readonly code = 'UNMAPPED_FOR_TEST';
      }
      const { problem, level } = buildProblem({ kind: 'domain', error: new UnmappedError('secret') }, ctx);
      expect(problem).toEqual({
        type: 'about:blank',
        title: 'Internal Server Error',
        status: 500,
        detail: 'An unexpected error occurred',
        instance: '/v1/tickets/t-1',
      });
      expect(level).toBe('error');
    });
  });

  describe('field-scoped domain errors', () => {
    // Every domain error that names the input it refused carries it as the `field` member (and its fixed `reason` code, when it has one), so clients never
    // parse `detail`. Only the name of the field and a fixed code: never a value (golden rule 7).
    const INVENTORY = [
      [new InvalidListQueryError('cursor'), { field: 'cursor' }],
      [new InvalidProductDataError('timeZone'), { field: 'timeZone' }],
      [new InvalidCustomerIdentityError('jwksUri'), { field: 'jwksUri' }],
      [new InvalidAcknowledgementSettingsError('template', 'UNKNOWN_FIELD'), { field: 'template', reason: 'UNKNOWN_FIELD' }],
      [new InvalidEscalationNoticeSettingsError('template', 'TOO_LONG'), { field: 'template', reason: 'TOO_LONG' }],
      [new InvalidReplySettingsError('signature', 'MALFORMED'), { field: 'signature', reason: 'MALFORMED' }],
      [new InvalidReplySettingsError('undoWindowSeconds'), { field: 'undoWindowSeconds' }],
      [new InvalidSlaSettingsError('calendar', 'INVALID_HOLIDAY'), { field: 'calendar', reason: 'INVALID_HOLIDAY' }],
      [new InvalidStatusDataError('name'), { field: 'name' }],
      [new InvalidTeamDataError('level'), { field: 'level' }],
      [new InvalidTopicDataError('name'), { field: 'name' }],
      [new InvalidWorkflowDataError('transitions'), { field: 'transitions' }],
      [new InvalidEscalationDataError('summary'), { field: 'summary' }],
      [new InvalidContactDataError('email'), { field: 'email' }],
      [new InvalidCompanyDataError('domain'), { field: 'domain' }],
      [new InvalidTenantDataError('slug'), { field: 'slug' }],
      [new InvalidMailboxDataError('aliases'), { field: 'aliases' }],
      [new InvalidTicketDataError('subject'), { field: 'subject' }],
      [new InvalidMessageDataError('body'), { field: 'body' }],
      [new InvalidTicketQueryError('sort'), { field: 'sort' }],
      // The refused target status and the validator that refused it: the panel picks its message by the reason (ADR-0064 section 4).
      [new TransitionValidationFailedError('NO_OPEN_ESCALATIONS'), { field: 'statusId', reason: 'NO_OPEN_ESCALATIONS' }],
      [new InvalidSlackTokensError('botToken'), { field: 'botToken' }],
      [new SlackTokensRejectedError('appToken'), { field: 'appToken' }],
      [new InvalidAgentDataError('displayName'), { field: 'displayName' }],
      [new InvalidIdentityProviderDataError('issuer', 'Use the issuer of the provider.'), { field: 'issuer' }],
      [new InvalidApiKeyDataError('scopes'), { field: 'scopes' }],
      [new InvalidGmailClientDataError('clientSecret'), { field: 'clientSecret' }],
      [new InvalidWidgetAppearanceError({ field: 'colors.light.accent', reason: 'INVALID_COLOR' }), { field: 'colors.light.accent', reason: 'INVALID_COLOR' }],
    ] as const;

    it.each(INVENTORY)('%s names its field as a structured member', (error, members) => {
      const { problem } = buildProblem({ kind: 'domain', error }, ctx);
      expect(problem.status).toBeLessThan(500);
      expect(problem.code).toBe(error.code);
      expect({ field: problem.field, reason: problem.reason }).toEqual({ field: members.field, reason: 'reason' in members ? members.reason : undefined });
      expect('reason' in problem).toBe('reason' in members); // no `reason: undefined` member on the wire
    });

    it.each(INVENTORY)('%s answers a problem that conforms to the ProblemDetails contract', (error) => {
      const { problem } = buildProblem({ kind: 'domain', error }, ctx);
      expect(problemDetailsSchema.strict().parse(problem)).toEqual(problem);
    });

    it.each([
      ['a field with a space', { field: 'time zone' }],
      ['a field that is a value', { field: 'ana@example.com' }],
      ['an empty field', { field: '' }],
      ['a field with an empty segment', { field: 'colors..accent' }],
      ['a reason that is not a code', { field: 'calendar', reason: 'Invalid holiday' }],
    ])('drops members that break the contract (%s) and says so for the log, never the value', (_, problemField) => {
      // A mapped 422 (INVALID_PRODUCT_DATA) whose opted-in member a future change got wrong.
      class NonConformingError extends InvalidProductDataError {
        constructor() {
          super('name');
          Object.defineProperty(this, 'problemField', { value: problemField });
        }
      }
      const outcome = buildProblem({ kind: 'domain', error: new NonConformingError() }, ctx);
      expect(outcome.problem.status).toBe(422);
      expect(outcome.problem).not.toHaveProperty('field');
      expect(outcome.problem).not.toHaveProperty('reason');
      expect(outcome.droppedProblemField).toBe(true);
      expect(problemDetailsSchema.strict().safeParse(outcome.problem).success).toBe(true);
    });

    // ADR-0095 §9: a refusal of the whole ticket names no field, only its fixed reason, which the panel picks its message by.
    it.each([
      [new TicketNotMovableError('SAME_PRODUCT'), 'SAME_PRODUCT'],
      [new TicketNotMovableError('DESTINATION_HAS_NO_MAILBOX'), 'DESTINATION_HAS_NO_MAILBOX'],
      [new TicketNotRestorableError('MOVED'), 'MOVED'],
      [new TicketNotDiscardableError('HAS_PUBLIC_REPLY'), 'HAS_PUBLIC_REPLY'],
      [new ConversationClosedError('MOVED'), 'MOVED'], // ADR-0095 section 7: the widget explains a move by it
    ] as const)('%s names its reason as a structured member, and no field', (error, reason) => {
      const outcome = buildProblem({ kind: 'domain', error }, ctx);
      expect(outcome.problem).toMatchObject({ status: 409, code: error.code, reason });
      expect(outcome.problem).not.toHaveProperty('field');
      expect(outcome).not.toHaveProperty('droppedProblemField');
      expect(problemDetailsSchema.strict().parse(outcome.problem)).toEqual(outcome.problem);
    });

    it('drops a reason that is not a code even without a field, and says so for the log', () => {
      class NonConformingReasonError extends TicketNotMovableError {
        constructor() {
          super('SAME_PRODUCT');
          Object.defineProperty(this, 'problemField', { value: { reason: 'the product ana@example.com' } });
        }
      }
      const outcome = buildProblem({ kind: 'domain', error: new NonConformingReasonError() }, ctx);
      expect(outcome.problem).not.toHaveProperty('reason');
      expect(outcome.droppedProblemField).toBe(true);
    });

    it('reports nothing dropped for a conforming or absent member', () => {
      expect(buildProblem({ kind: 'domain', error: new InvalidProductDataError('name') }, ctx)).not.toHaveProperty('droppedProblemField');
      expect(buildProblem({ kind: 'domain', error: new ConcurrencyError('Ticket', 't-1') }, ctx)).not.toHaveProperty('droppedProblemField');
    });

    it('adds no member for a domain error that names no field, even one with a reason of its own', () => {
      const { problem } = buildProblem({ kind: 'domain', error: new TicketAlreadyExistsError('EXTERNAL_ID') }, ctx);
      expect(problem).not.toHaveProperty('field');
      expect(problem).not.toHaveProperty('reason');
    });

    it('drops the members from a 5xx, which stays generic', () => {
      class BrokenFieldError extends DomainError {
        readonly code = 'BROKEN_FIELD_FOR_TEST';
        constructor() {
          super('Broken field', { problemField: { field: 'name' } });
        }
      }
      const { problem } = buildProblem({ kind: 'domain', error: new BrokenFieldError() }, ctx);
      expect(problem).not.toHaveProperty('field');
    });
  });

  describe('validation failures', () => {
    it('answers 422 VALIDATION_FAILED with pointers and no echoed input', () => {
      const { problem, level } = buildProblem(
        {
          kind: 'validation',
          issues: [
            { message: 'validation.required', path: ['profile', 'color'], code: 'invalid_type' },
            { message: 'validation.root' },
          ],
        },
        ctx,
      );
      expect(problem).toEqual({
        type: 'https://desk.example.com/problems/validation-failed',
        title: 'Validation failed',
        status: 422,
        detail: 'The request is not valid',
        instance: '/v1/tickets/t-1',
        code: 'VALIDATION_FAILED',
        errors: [
          { pointer: '#/profile/color', detail: 'validation.required', code: 'invalid_type' },
          { pointer: '#', detail: 'validation.root' },
        ],
      });
      expect(level).toBe('warn');
    });

    it('answers a field a use case refused (ValidationFailedError) as the same 422 VALIDATION_FAILED, one pointer and no field member (ADR-0095 §4)', () => {
      const { problem, level, logCode } = buildProblem({ kind: 'domain', error: new ValidationFailedError('noteIds') }, ctx);
      expect(problem).toEqual({
        type: 'https://desk.example.com/problems/validation-failed',
        title: 'Validation failed',
        status: 422,
        detail: 'The request is not valid',
        instance: '/v1/tickets/t-1',
        code: 'VALIDATION_FAILED',
        errors: [{ pointer: '#/noteIds', detail: 'validation.invalid' }],
      });
      expect(validationProblemDetailsSchema.parse(problem)).toEqual(problem);
      expect([level, logCode]).toEqual(['warn', 'VALIDATION_FAILED']);
    });
  });

  describe('HTTP errors', () => {
    it('uses about:blank and the reason phrase when there is no code', () => {
      const { problem, level } = buildProblem({ kind: 'http', status: 404 }, ctx);
      expect(problem).toEqual({
        type: 'about:blank',
        title: 'Not Found',
        status: 404,
        detail: 'Not Found.',
        instance: '/v1/tickets/t-1',
      });
      expect(level).toBe('warn');
    });

    it('uses the errorCode as code and builds a typed URI', () => {
      const { problem, logCode } = buildProblem(
        { kind: 'http', status: 401, errorCode: 'AUTHENTICATION_REQUIRED' },
        ctx,
      );
      expect(problem).toMatchObject({
        type: 'https://desk.example.com/problems/authentication-required',
        title: 'Unauthorized',
        status: 401,
        code: 'AUTHENTICATION_REQUIRED',
      });
      expect(logCode).toBe('AUTHENTICATION_REQUIRED');
    });

    it('never exposes details of a 5xx HTTP exception', () => {
      const { problem, level } = buildProblem({ kind: 'http', status: 503, errorCode: 'DB_DOWN' }, ctx);
      expect(problem.detail).toBe('An unexpected error occurred');
      expect(problem.status).toBe(503);
      expect(problem).not.toHaveProperty('code');
      expect(level).toBe('error');
    });
  });

  it('answers a generic 500 for anything unknown', () => {
    const { problem, level } = buildProblem({ kind: 'unknown' }, ctx);
    expect(problem).toMatchObject({ type: 'about:blank', title: 'Internal Server Error', status: 500 });
    expect(problem.detail).toBe('An unexpected error occurred');
    expect(level).toBe('error');
  });

  describe('trace id', () => {
    it('is included only when available', () => {
      expect(buildProblem({ kind: 'unknown' }, ctx).problem).not.toHaveProperty('traceId');
      const withTrace = buildProblem({ kind: 'unknown' }, { ...ctx, traceId: '4bf92f3577b34da6a3ce929d0e0e4736' });
      expect(withTrace.problem.traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
    });
  });

  describe('problem members of a domain error', () => {
    // An error that refuses a whole value (ADR-0107: the contrast of a widget appearance) opts into extension members that say why: ids, fixed codes and numbers.
    class MembersError extends InvalidProductDataError {
      constructor(members: Record<string, unknown>) {
        super('name');
        Object.defineProperty(this, 'problemMembers', { value: members });
      }
    }
    class ServerMembersError extends DomainError {
      readonly code = 'BROKEN_MEMBERS_FOR_TEST';
      constructor() {
        super('Broken members', { problemMembers: { violations: [{ ratio: 1.2 }] } });
      }
    }

    it('writes the members an error opted into on a 4xx problem, after the standard ones', () => {
      const violations = [{ theme: 'light', pair: 'ink/surface', ratio: 2.1, required: 4.5 }];
      const { problem } = buildProblem({ kind: 'domain', error: new MembersError({ violations }) }, ctx);
      expect(problem).toMatchObject({ status: 422, code: 'INVALID_PRODUCT_DATA', field: 'name', violations });
      expect(problemDetailsSchema.parse(problem)).toMatchObject({ code: 'INVALID_PRODUCT_DATA' });
    });

    it('never lets a member override a standard member', () => {
      const overrides = Object.fromEntries(RESERVED_PROBLEM_MEMBERS.map((name) => [name, 'forged']));
      const { problem } = buildProblem({ kind: 'domain', error: new MembersError({ ...overrides, products: [] }) }, { ...ctx, traceId: 'trace-1' });
      expect(problem).toMatchObject({ type: 'https://desk.example.com/problems/invalid-product-data', title: 'Invalid product data', status: 422, code: 'INVALID_PRODUCT_DATA', field: 'name', instance: '/v1/tickets/t-1', traceId: 'trace-1', products: [] });
      expect(problem).not.toHaveProperty('errors');
      expect(problem).not.toHaveProperty('reason');
    });

    it('refuses, as a programming error, an error that names a member like a standard one', () => {
      class ShadowingError extends DomainError {
        readonly code = 'SHADOWING_FOR_TEST';
        constructor() {
          super('Shadowing', { problemMembers: { detail: 'forged' } });
        }
      }
      expect(() => new ShadowingError()).toThrow('A problem member cannot be named detail');
    });

    it('leaves the members out of a 5xx, which stays generic', () => {
      const { problem } = buildProblem({ kind: 'domain', error: new ServerMembersError() }, ctx);
      expect(problem).not.toHaveProperty('violations');
    });

    it('adds nothing for an error without members', () => {
      expect(Object.keys(buildProblem({ kind: 'domain', error: new ConcurrencyError('Ticket', 't-1') }, ctx).problem).sort()).toEqual(['code', 'detail', 'instance', 'status', 'title', 'type']);
    });
  });
});
