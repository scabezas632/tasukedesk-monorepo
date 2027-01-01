/** Injection tokens of the eventing infrastructure (wiring only). */
export const OUTBOX_MODEL = Symbol('OutboxModel');
/** The events delivered long ago, for the daily task of the periods (ADR-0191 §6). */
export const DELIVERED_EVENTS = Symbol('DeliveredEvents');
export const INBOX_MODEL = Symbol('InboxModel');
export const EVENT_SCHEMA_REGISTRY = Symbol('EventSchemaRegistry');
export const EVENT_HANDLER_REGISTRY = Symbol('EventHandlerRegistry');
export const AGGREGATE_WRITER = Symbol('AggregateWriter');
/** `EventRecorder`: events that changed no aggregate (a person let in by the token exchange). The same writer, seen through the port of the application layer. */
export const EVENT_RECORDER = Symbol('EventRecorder');
export const INBOX = Symbol('Inbox');
export const EVENT_DISPATCHER = Symbol('EventDispatcher');
/** `DispatcherConfig` of the in-process dispatcher: a provider of its own so that a test can slow the idle poll down. */
export const DISPATCHER_CONFIG = Symbol('DispatcherConfig');
/** `MongoOutboxGauges`, registered as the outbox gauges of the operational metrics (SP-14). */
export const OUTBOX_GAUGES = Symbol('OutboxGauges');
